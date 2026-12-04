/**
 * Automatic orientation (v1.8): a deterministic search over candidate "down" directions, scored
 * by measurable geometry — overhang area and estimated support volume, bed contact, height,
 * stability and whether it fits the printer. A geometric recommendation, not a guarantee.
 *
 * Candidates: the 26 cube directions (faces, edges, corners: covers designed-for-print parts),
 * the 24 largest area-weighted face-normal clusters (flat faces to lay down), and the current
 * orientation. Each candidate is then turned about Z to the smallest footprint that fits.
 */
import { Euler, Quaternion, Vector3 } from "three";
import { apply3, linearOf, orientationStats, type Mat3, type OrientationStats } from "./overhang";
import type { Vec3 } from "./types";

export type OrientObjective = "balanced" | "supports" | "contact" | "height";
export const OBJECTIVES: { id: OrientObjective; label: string }[] = [
  { id: "balanced", label: "Balanced" },
  { id: "supports", label: "Fewer supports" },
  { id: "contact", label: "More bed contact" },
  { id: "height", label: "Lower height" },
];

/** Weights per objective: support volume, (lack of) bed contact, height, instability. */
const WEIGHTS: Record<OrientObjective, [number, number, number, number]> = {
  balanced: [0.4, 0.2, 0.15, 0.25],
  supports: [0.7, 0.1, 0.05, 0.15],
  contact: [0.15, 0.6, 0.05, 0.2],
  height: [0.15, 0.05, 0.6, 0.2],
};

export interface OrientCandidate {
  rotationDeg: Vec3;
  stats: OrientationStats;
  fits: boolean;
}

export interface OrientResult {
  current: OrientCandidate;
  /** Best candidate per objective (may be the current orientation). */
  best: Record<OrientObjective, OrientCandidate>;
  evaluated: number;
}

const D2R = Math.PI / 180;
const toDeg = (q: Quaternion): Vec3 => {
  const e = new Euler().setFromQuaternion(q, "XYZ");
  return [e.x, e.y, e.z].map((v) => {
    const d = Math.round((v / D2R) * 1000) / 1000;
    return Object.is(d, -0) ? 0 : d;
  }) as Vec3;
};
const qOf = (r: Vec3) => new Quaternion().setFromEuler(new Euler(r[0] * D2R, r[1] * D2R, r[2] * D2R, "XYZ"));

/** Area-weighted normal clusters of the scaled mesh (directions to put face-down). */
function normalClusters(p: Float32Array, scale: Vec3, n: number, stride: number): Vector3[] {
  const B = 24; // latitude bands; longitude bins scale with the band
  const bins = new Map<number, { x: number; y: number; z: number; a: number }>();
  const tris = p.length / 9;
  for (let t = 0; t < tris; t += stride) {
    const o = t * 9;
    const ax = p[o] * scale[0], ay = p[o + 1] * scale[1], az = p[o + 2] * scale[2];
    const ux = p[o + 3] * scale[0] - ax, uy = p[o + 4] * scale[1] - ay, uz = p[o + 5] * scale[2] - az;
    const vx = p[o + 6] * scale[0] - ax, vy = p[o + 7] * scale[1] - ay, vz = p[o + 8] * scale[2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) continue;
    const z = nz / len;
    const lat = Math.min(B - 1, Math.floor(((Math.asin(Math.max(-1, Math.min(1, z))) / Math.PI) + 0.5) * B));
    const lons = Math.max(1, Math.round(2 * B * Math.cos(((lat + 0.5) / B - 0.5) * Math.PI)));
    const lon = Math.min(lons - 1, Math.floor(((Math.atan2(ny, nx) / (2 * Math.PI)) + 0.5) * lons));
    const key = lat * 1000 + lon;
    const b = bins.get(key) ?? { x: 0, y: 0, z: 0, a: 0 };
    b.x += nx / 2; b.y += ny / 2; b.z += nz / 2; b.a += len / 2;
    bins.set(key, b);
  }
  return [...bins.values()].sort((a, b) => b.a - a.a).slice(0, n).map((b) => new Vector3(b.x, b.y, b.z).normalize()).filter((v) => Number.isFinite(v.x));
}

const CUBE: Vector3[] = (() => {
  const out: Vector3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) out.push(new Vector3(x, y, z).normalize());
  return out;
})();

/** Footprint-minimising turn about Z (0–175° in 5° steps), preferring one that fits the bed. */
function bestYaw(hull: Float32Array, m: Mat3, bed: [number, number]): { yaw: number; fits: boolean } {
  const step = Math.max(1, Math.floor(hull.length / 3 / 4000));
  const pts: [number, number][] = [];
  for (let i = 0; i < hull.length; i += 3 * step) {
    const v = apply3(m, hull[i], hull[i + 1], hull[i + 2]);
    pts.push([v[0], v[1]]);
  }
  let best = { yaw: 0, area: Infinity, fits: false };
  for (let deg = 0; deg < 180; deg += 5) {
    const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      const X = c * x - s * y, Y = s * x + c * y;
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }
    const w = x1 - x0, d = y1 - y0;
    const fits = w <= bed[0] && d <= bed[1];
    const area = w * d;
    if ((fits && !best.fits) || (fits === best.fits && area < best.area - 1e-6)) best = { yaw: deg, area, fits };
  }
  return best;
}

/**
 * Evaluates candidate orientations of an object (its scaled geometry) for a build volume
 * `[w, d, h]` and returns the best one per objective. `onProgress` reports 0–1.
 */
export function autoOrient(positions: Float32Array, hull: Float32Array, current: { rotationDeg: Vec3; scale: Vec3 }, volume: [number, number, number], thresholdDeg: number, onProgress?: (f: number) => void): OrientResult {
  const tris = positions.length / 9;
  // Large meshes are sampled for the area terms (deterministic stride); bounds use every vertex.
  const stride = Math.max(1, Math.ceil(tris / 150_000));
  const scale = current.scale;
  const S: Mat3 = [scale[0], 0, 0, 0, scale[1], 0, 0, 0, scale[2]];
  const downs = [...CUBE, ...normalClusters(positions, scale, 24, stride)];
  // Current "down" in scaled space, so the current orientation is always a candidate.
  const q0 = qOf(current.rotationDeg);
  downs.push(new Vector3(0, 0, -1).applyQuaternion(q0.clone().invert()));
  const uniq: Vector3[] = [];
  for (const d of downs) if (!uniq.some((u) => u.dot(d) > Math.cos(3 * D2R))) uniq.push(d);

  const evaluate = (q: Quaternion): OrientCandidate => {
    const r = toDeg(q);
    const m = linearOf(r, scale);
    const stats = orientationStats(positions, hull, m, thresholdDeg, stride);
    return { rotationDeg: r, stats, fits: stats.size[0] <= volume[0] && stats.size[1] <= volume[1] && stats.height <= volume[2] };
  };
  const cur = evaluate(q0);
  const cands: OrientCandidate[] = [cur];
  uniq.forEach((d, i) => {
    const align = new Quaternion().setFromUnitVectors(d, new Vector3(0, 0, -1));
    const m0 = linearOf(toDeg(align), [1, 1, 1]);
    const mm: Mat3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) mm[r * 3 + c] = m0[r * 3] * S[c] + m0[r * 3 + 1] * S[3 + c] + m0[r * 3 + 2] * S[6 + c];
    const { yaw } = bestYaw(hull, mm, [volume[0], volume[1]]);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), yaw * D2R).multiply(align);
    cands.push(evaluate(q));
    onProgress?.((i + 1) / uniq.length);
  });

  const max = (f: (c: OrientCandidate) => number) => Math.max(1e-9, ...cands.map(f));
  const mSup = max((c) => c.stats.supportVolume), mCon = max((c) => c.stats.contactArea), mH = max((c) => c.stats.height);
  const score = (c: OrientCandidate, w: [number, number, number, number]) => {
    const s = c.stats;
    const unstable = s.stable ? Math.min(1, s.com[2] / Math.max(1e-6, s.height)) * 0.3 : 1;
    return w[0] * (s.supportVolume / mSup) + w[1] * (1 - s.contactArea / mCon) + w[2] * (s.height / mH) + w[3] * unstable + (c.fits ? 0 : 10);
  };
  const best = {} as Record<OrientObjective, OrientCandidate>;
  for (const o of OBJECTIVES) {
    const w = WEIGHTS[o.id];
    let b = cur, bs = score(cur, w);
    for (const c of cands) {
      const s = score(c, w);
      // Prefer the current orientation unless another is clearly better (no change for noise).
      if (s < bs - 0.02) { b = c; bs = s; }
    }
    best[o.id] = b;
  }
  return { current: cur, best, evaluated: cands.length };
}

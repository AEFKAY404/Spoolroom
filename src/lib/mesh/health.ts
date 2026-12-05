/**
 * Mesh health beyond the import analysis (v1.8): duplicate faces, self-intersections (where
 * practical), zero volume, and a sampled wall-thickness estimate. Deterministic geometry;
 * results describe this tessellation. Runs in a worker (src/workers/geometry.worker.ts).
 */
import { weld } from "./analysis";
import { boundsOf, type MeshAnalysis } from "./types";

export interface MeshHealth {
  duplicateFaces: number;
  /** Intersecting triangle pairs found (capped), or null when the model is too detailed to check here. */
  selfIntersections: number | null;
  selfIntersectionsCapped: boolean;
  zeroVolume: boolean;
  /** Sampled inward ray distances (mm, mesh units) with the surface area each sample stands for, and where each sample starts (x, y, z). Null when the mesh isn't closed. */
  thickness: { t: Float32Array; w: Float32Array; p: Float32Array } | null;
  /** v2.4 Preflight: where the problems are (mesh coordinates, capped). Open edges as segment pairs (6 floats each). */
  openEdgeSegments: Float32Array;
  /** One point per intersecting triangle pair found (3 floats each). */
  intersectionPoints: Float32Array;
}

/** Most open-edge segments kept for display. */
export const MAX_LOCATED_EDGES = 4000;

/** Above this, the self-intersection check is skipped (said so in the UI). */
export const SELF_INTERSECTION_LIMIT = 400_000;
const MAX_REPORTED = 500;

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const corner = (p: Float32Array, t: number, k: number): V => [p[t * 9 + k * 3], p[t * 9 + k * 3 + 1], p[t * 9 + k * 3 + 2]];

/** Uniform grid of triangle ids by bounding box (shared by intersection and ray queries). */
class Grid {
  readonly n: [number, number, number];
  readonly cell: number;
  readonly min: V;
  readonly start: Int32Array;
  readonly items: Int32Array;
  constructor(p: Float32Array, target = 2) {
    const tris = p.length / 9;
    const b = boundsOf(p);
    this.min = [b.min[0] - 1e-4, b.min[1] - 1e-4, b.min[2] - 1e-4];
    const ext = [b.max[0] - b.min[0] + 2e-4, b.max[1] - b.min[1] + 2e-4, b.max[2] - b.min[2] + 2e-4];
    const vol = Math.max(1e-9, ext[0] * ext[1] * ext[2]);
    this.cell = Math.max(Math.cbrt((vol * target) / Math.max(1, tris)), Math.max(...ext) / 256, 1e-6);
    this.n = ext.map((e) => Math.max(1, Math.min(256, Math.ceil(e / this.cell)))) as [number, number, number];
    const cells = this.n[0] * this.n[1] * this.n[2];
    const count = new Int32Array(cells + 1);
    const each = (t: number, f: (c: number) => void) => {
      const lo = [0, 1, 2].map((k) => Math.min(p[t * 9 + k], p[t * 9 + 3 + k], p[t * 9 + 6 + k]));
      const hi = [0, 1, 2].map((k) => Math.max(p[t * 9 + k], p[t * 9 + 3 + k], p[t * 9 + 6 + k]));
      const i0 = lo.map((v, k) => this.idx(v, k)), i1 = hi.map((v, k) => this.idx(v, k));
      for (let x = i0[0]; x <= i1[0]; x++) for (let y = i0[1]; y <= i1[1]; y++) for (let z = i0[2]; z <= i1[2]; z++) f((x * this.n[1] + y) * this.n[2] + z);
    };
    for (let t = 0; t < tris; t++) each(t, (c) => count[c + 1]++);
    for (let c = 0; c < cells; c++) count[c + 1] += count[c];
    this.start = count;
    this.items = new Int32Array(count[cells]);
    const fill = count.slice(0, cells);
    for (let t = 0; t < tris; t++) each(t, (c) => (this.items[fill[c]++] = t));
  }
  idx(v: number, k: number) {
    return Math.max(0, Math.min(this.n[k] - 1, Math.floor((v - this.min[k]) / this.cell)));
  }
}

/** Möller's interval test for two triangles in general position (coplanar pairs count as not intersecting). */
function triTri(a0: V, a1: V, a2: V, b0: V, b1: V, b2: V): boolean {
  const eps = 1e-9;
  const n2 = cross(sub(b1, b0), sub(b2, b0));
  const d2 = -dot(n2, b0);
  let da = [dot(n2, a0) + d2, dot(n2, a1) + d2, dot(n2, a2) + d2];
  const s2 = Math.max(1e-30, Math.hypot(...n2));
  da = da.map((d) => (Math.abs(d) / s2 < eps ? 0 : d));
  if ((da[0] > 0 && da[1] > 0 && da[2] > 0) || (da[0] < 0 && da[1] < 0 && da[2] < 0)) return false;
  const n1 = cross(sub(a1, a0), sub(a2, a0));
  const d1 = -dot(n1, a0);
  let db = [dot(n1, b0) + d1, dot(n1, b1) + d1, dot(n1, b2) + d1];
  const s1 = Math.max(1e-30, Math.hypot(...n1));
  db = db.map((d) => (Math.abs(d) / s1 < eps ? 0 : d));
  if ((db[0] > 0 && db[1] > 0 && db[2] > 0) || (db[0] < 0 && db[1] < 0 && db[2] < 0)) return false;
  if (da.every((d) => d === 0)) return false; // coplanar: not checked
  const D = cross(n1, n2);
  const ax = Math.abs(D[0]) > Math.abs(D[1]) ? (Math.abs(D[0]) > Math.abs(D[2]) ? 0 : 2) : Math.abs(D[1]) > Math.abs(D[2]) ? 1 : 2;
  const interval = (v: V[], d: number[]): [number, number] | null => {
    const p = v.map((x) => x[ax]);
    // The vertex alone on one side of the plane.
    let lone = -1;
    if (d[0] * d[1] > 0) lone = 2; else if (d[0] * d[2] > 0) lone = 1; else if (d[1] * d[2] > 0 || d[0] !== 0) lone = 0; else if (d[1] !== 0) lone = 1; else lone = 2;
    const o = [0, 1, 2].filter((i) => i !== lone);
    const t = o.map((i) => (d[lone] - d[i] === 0 ? p[i] : p[lone] + (p[i] - p[lone]) * (d[lone] / (d[lone] - d[i]))));
    return [Math.min(t[0], t[1]), Math.max(t[0], t[1])];
  };
  const ia = interval([a0, a1, a2], da), ib = interval([b0, b1, b2], db);
  if (!ia || !ib) return false;
  return ia[0] < ib[1] - eps && ib[0] < ia[1] - eps;
}

/** Ray–triangle (Möller–Trumbore); distance or −1. */
function rayTri(o: V, d: V, a: V, b: V, c: V): number {
  const e1 = sub(b, a), e2 = sub(c, a);
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-14) return -1;
  const f = 1 / det;
  const s = sub(o, a);
  const u = f * dot(s, h);
  if (u < 0 || u > 1) return -1;
  const q = cross(s, e1);
  const v = f * dot(d, q);
  if (v < 0 || u + v > 1) return -1;
  const t = f * dot(e2, q);
  return t > 1e-6 ? t : -1;
}

export function meshHealth(p: Float32Array, a: MeshAnalysis, onProgress?: (f: number) => void): MeshHealth {
  const tris = p.length / 9;
  const { index } = weld(p);
  // Duplicate faces: the same three welded vertices (either winding), via open addressing.
  let cap = 1;
  while (cap < tris * 2) cap <<= 1;
  const slot = new Int32Array(cap).fill(-1);
  const sorted = new Uint32Array(tris * 3);
  let duplicateFaces = 0;
  for (let t = 0; t < tris; t++) {
    let a = index[t * 3], b = index[t * 3 + 1], c = index[t * 3 + 2];
    if (a > b) [a, b] = [b, a];
    if (b > c) [b, c] = [c, b];
    if (a > b) [a, b] = [b, a];
    sorted[t * 3] = a; sorted[t * 3 + 1] = b; sorted[t * 3 + 2] = c;
    if (a === b || b === c) continue;
    let h = ((Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0) & (cap - 1);
    for (;;) {
      const o = slot[h];
      if (o < 0) { slot[h] = t; break; }
      if (sorted[o * 3] === a && sorted[o * 3 + 1] === b && sorted[o * 3 + 2] === c) { duplicateFaces++; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  // Open edges (used by one face): located for Preflight, with the same welded vertices as the count.
  const openEdgeSegments = (() => {
    let ecap = 1;
    while (ecap < tris * 4) ecap <<= 1;
    const ka = new Int32Array(ecap).fill(-1), kb = new Int32Array(ecap), uses = new Uint8Array(ecap), at = new Int32Array(ecap);
    for (let t = 0; t < tris; t++) {
      const i = [index[t * 3], index[t * 3 + 1], index[t * 3 + 2]];
      if (i[0] === i[1] || i[1] === i[2] || i[0] === i[2]) continue;
      for (let k = 0; k < 3; k++) {
        const u = i[k], v = i[(k + 1) % 3];
        const a = u < v ? u : v, b = u < v ? v : u;
        let h = ((Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) >>> 0) & (ecap - 1);
        while (ka[h] >= 0 && (ka[h] !== a || kb[h] !== b)) h = (h + 1) & (ecap - 1);
        if (ka[h] < 0) { ka[h] = a; kb[h] = b; at[h] = t * 3 + k; }
        if (uses[h] < 255) uses[h]++;
      }
    }
    const out: number[] = [];
    for (let h = 0; h < ecap && out.length < MAX_LOCATED_EDGES * 6; h++) {
      if (ka[h] < 0 || uses[h] !== 1) continue;
      const t = Math.floor(at[h] / 3), k = at[h] % 3;
      out.push(...corner(p, t, k), ...corner(p, t, (k + 1) % 3));
    }
    return new Float32Array(out);
  })();
  onProgress?.(0.1);
  const minExtent = Math.min(...a.size);
  const zeroVolume = tris > 0 && (minExtent < 1e-4 || (a.closed && a.volumeMm3 < 1e-3));

  let selfIntersections: number | null = null;
  let capped = false;
  const hits: number[] = [];
  let grid: Grid | null = null;
  if (tris <= SELF_INTERSECTION_LIMIT && tris > 1) {
    grid = new Grid(p);
    let found = 0;
    const cells = grid.n[0] * grid.n[1] * grid.n[2];
    const shares = (s: number, t: number) => {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (index[s * 3 + i] === index[t * 3 + j]) return true;
      return false;
    };
    // Per-triangle bounds: a pair is tested only in the cell holding the low corner of the
    // overlap of their boxes, so each pair is tested once without a visited set.
    const lo = new Float32Array(tris * 3), hi = new Float32Array(tris * 3);
    for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) {
      const a = p[t * 9 + k], b = p[t * 9 + 3 + k], c = p[t * 9 + 6 + k];
      lo[t * 3 + k] = Math.min(a, b, c);
      hi[t * 3 + k] = Math.max(a, b, c);
    }
    const g = grid;
    outer: for (let c = 0; c < cells; c++) {
      const s0 = g.start[c], s1 = g.start[c + 1];
      if (s1 - s0 < 2) continue;
      for (let i = s0; i < s1; i++) {
        const s = g.items[i];
        for (let j = i + 1; j < s1; j++) {
          const t = g.items[j];
          let ok = true;
          const corner3: number[] = [0, 0, 0];
          for (let k = 0; k < 3; k++) {
            const l = Math.max(lo[s * 3 + k], lo[t * 3 + k]), h = Math.min(hi[s * 3 + k], hi[t * 3 + k]);
            if (l > h) { ok = false; break; }
            corner3[k] = g.idx(l, k);
          }
          if (!ok || (corner3[0] * g.n[1] + corner3[1]) * g.n[2] + corner3[2] !== c) continue;
          if (shares(s, t)) continue;
          if (triTri(corner(p, s, 0), corner(p, s, 1), corner(p, s, 2), corner(p, t, 0), corner(p, t, 1), corner(p, t, 2))) {
            for (let k = 0; k < 3; k++) hits.push((p[s * 9 + k] + p[s * 9 + 3 + k] + p[s * 9 + 6 + k]) / 3);
            if (++found >= MAX_REPORTED) { capped = true; break outer; }
          }
        }
      }
      if ((c & 4095) === 0) onProgress?.(0.1 + 0.6 * (c / cells));
    }
    selfIntersections = found;
  }
  onProgress?.(0.7);

  // Wall thickness: inward rays from sampled faces (only meaningful on a closed, outward mesh).
  let thickness: MeshHealth["thickness"] = null;
  if (a.closed && !a.inverted && tris > 3) {
    grid ??= new Grid(p);
    const samples = Math.min(tris, 4000);
    const step = tris / samples;
    const tv = new Float32Array(samples), wv = new Float32Array(samples), pv = new Float32Array(samples * 3);
    let n = 0;
    for (let s = 0; s < samples; s++) {
      const t = Math.floor(s * step);
      const A = corner(p, t, 0), B = corner(p, t, 1), C = corner(p, t, 2);
      const nn = cross(sub(B, A), sub(C, A));
      const len = Math.hypot(...nn);
      if (!(len > 1e-12)) continue;
      const d: V = [-nn[0] / len, -nn[1] / len, -nn[2] / len];
      const o: V = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3];
      const hit = castRay(grid, p, o, d, t);
      if (hit > 0) {
        tv[n] = hit;
        pv.set(o, n * 3);
        // Each sample stands for the faces between samples: weight by its own area × stride.
        wv[n] = (len / 2) * step;
        n++;
      }
      if ((s & 255) === 0) onProgress?.(0.7 + 0.3 * (s / samples));
    }
    thickness = { t: tv.slice(0, n), w: wv.slice(0, n), p: pv.slice(0, n * 3) };
  }
  onProgress?.(1);
  return { duplicateFaces, selfIntersections, selfIntersectionsCapped: capped, zeroVolume, thickness, openEdgeSegments, intersectionPoints: new Float32Array(hits) };
}

/** First hit along a ray through the grid (3D DDA), skipping the source triangle. */
function castRay(g: Grid, p: Float32Array, o: V, d: V, skip: number): number {
  const cell: V = [g.idx(o[0], 0), g.idx(o[1], 1), g.idx(o[2], 2)];
  const stepK = d.map((v) => (v > 0 ? 1 : v < 0 ? -1 : 0));
  const tMax = [0, 1, 2].map((k) => {
    if (!stepK[k]) return Infinity;
    const edge = g.min[k] + (cell[k] + (stepK[k] > 0 ? 1 : 0)) * g.cell;
    return (edge - o[k]) / d[k];
  });
  const tDelta = [0, 1, 2].map((k) => (stepK[k] ? g.cell / Math.abs(d[k]) : Infinity));
  let best = Infinity;
  for (let guard = 0; guard < 2048; guard++) {
    const c = (cell[0] * g.n[1] + cell[1]) * g.n[2] + cell[2];
    for (let i = g.start[c]; i < g.start[c + 1]; i++) {
      const t = g.items[i];
      if (t === skip) continue;
      const h = rayTri(o, d, corner(p, t, 0), corner(p, t, 1), corner(p, t, 2));
      if (h > 0 && h < best) best = h;
    }
    const next = Math.min(tMax[0], tMax[1], tMax[2]);
    if (best <= next) return best;
    const k = tMax[0] === next ? 0 : tMax[1] === next ? 1 : 2;
    cell[k] += stepK[k];
    if (cell[k] < 0 || cell[k] >= g.n[k]) break;
    tMax[k] += tDelta[k];
  }
  return Number.isFinite(best) ? best : -1;
}

/** Share of the sampled surface thinner than `limit` (mm, after scaling by `scale`), and the thinnest. */
export function thinWalls(th: NonNullable<MeshHealth["thickness"]>, limit: number, scale: number) {
  let thin = 0, total = 0, min = Infinity;
  for (let i = 0; i < th.t.length; i++) {
    const t = th.t[i] * scale;
    total += th.w[i];
    if (t < limit) thin += th.w[i];
    if (t < min) min = t;
  }
  return { fraction: total > 0 ? thin / total : 0, min: Number.isFinite(min) ? min : null };
}

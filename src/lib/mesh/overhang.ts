/**
 * Orientation metrics of a mesh as it would sit on the plate (v1.8, docs/PREPARE_ARCHITECTURE.md):
 * overhang area, a support-volume estimate, bed contact, height and stability. Deterministic,
 * geometry only — estimates of what a slicer would need, never the slicer's own supports.
 *
 * Overhang convention (the print settings' "Overhang threshold", from vertical): a downward-
 * facing surface is an overhang when it leans more than `thresholdDeg` away from vertical,
 * i.e. −n.z > sin(threshold). Faces resting on the plate are bed contact, not overhang.
 */
import type { Vec3 } from "./types";

/** Row-major 3×3 linear part (rotation × scale) applied to mesh coordinates. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export interface OrientationStats {
  height: number;
  size: Vec3;
  /** Downward surfaces steeper than the threshold, above the first layer (mm²). */
  overhangArea: number;
  /** Σ projected overhang area × its height above the plate (mm³): an upper-bound estimate of support volume, ignoring shadowing. */
  supportVolume: number;
  /** Area of faces lying on the plate (mm²). */
  contactArea: number;
  surfaceArea: number;
  /** Centre of mass (volume centroid when the mesh encloses volume, else the surface centroid), mm relative to the bottom. */
  com: Vec3;
  /** Distance from the centre of mass's projection to the edge of the contact footprint (mm, negative when outside). */
  stabilityMargin: number;
  stable: boolean;
}

/** Faces this close to the lowest point count as touching the plate (mm). */
export const CONTACT_TOL = 0.05;
/** Overhangs lower than this sit on the first layer and don't need support (mm). */
const FIRST_LAYER = 0.2;

export const apply3 = (m: Mat3, x: number, y: number, z: number): Vec3 => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

/** 2D convex hull (Andrew's monotone chain), counter-clockwise. */
export function hull2d(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts.slice();
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** Signed distance from a point to a convex polygon's boundary (positive inside). */
export function insideMargin(poly: [number, number][], x: number, y: number): number {
  if (poly.length < 3) return poly.length ? -Math.min(...poly.map((q) => Math.hypot(q[0] - x, q[1] - y))) : -Infinity;
  let m = Infinity;
  let inside = true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    const d = (ex * (y - a[1]) - ey * (x - a[0])) / len; // > 0 left of a→b (inside for CCW)
    if (d < 0) inside = false;
    // Distance to the segment.
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (len * len)));
    m = Math.min(m, Math.hypot(a[0] + t * ex - x, a[1] + t * ey - y));
  }
  return inside ? m : -m;
}

/**
 * Metrics of `positions` under the linear map `m` (rotation × scale), resting on the plate.
 * `stride` > 1 samples every n-th triangle for area terms (large meshes during orientation
 * search); the lowest point and size always come from every vertex of `hull`.
 */
export function orientationStats(positions: Float32Array, hull: Float32Array, m: Mat3, thresholdDeg: number, stride = 1): OrientationStats {
  let zMin = Infinity, zMax = -Infinity;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < hull.length; i += 3) {
    const v = apply3(m, hull[i], hull[i + 1], hull[i + 2]);
    for (let k = 0; k < 3; k++) {
      if (v[k] < lo[k]) lo[k] = v[k];
      if (v[k] > hi[k]) hi[k] = v[k];
    }
  }
  zMin = lo[2];
  zMax = hi[2];
  const sinT = Math.sin((Math.max(0, Math.min(89.9, thresholdDeg)) * Math.PI) / 180);
  let over = 0, support = 0, contact = 0, surface = 0;
  let vol6 = 0, cx = 0, cy = 0, cz = 0, ax = 0, ay = 0, az = 0;
  const contactPts: [number, number][] = [];
  const tris = positions.length / 9;
  const step = Math.max(1, Math.floor(stride));
  for (let t = 0; t < tris; t += step) {
    const o = t * 9;
    const a = apply3(m, positions[o], positions[o + 1], positions[o + 2]);
    const b = apply3(m, positions[o + 3], positions[o + 4], positions[o + 5]);
    const c = apply3(m, positions[o + 6], positions[o + 7], positions[o + 8]);
    a[2] -= zMin; b[2] -= zMin; c[2] -= zMin;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) continue;
    const area = (len / 2) * step;
    surface += area;
    const gx = (a[0] + b[0] + c[0]) / 3, gy = (a[1] + b[1] + c[1]) / 3, gz = (a[2] + b[2] + c[2]) / 3;
    ax += gx * area; ay += gy * area; az += gz * area;
    // Signed tetrahedron with the origin: volume centroid.
    const v6 = (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) * step;
    vol6 += v6;
    cx += v6 * (a[0] + b[0] + c[0]) / 4; cy += v6 * (a[1] + b[1] + c[1]) / 4; cz += v6 * (a[2] + b[2] + c[2]) / 4;
    const down = -nz / len;
    if (down > 0.985 && a[2] < CONTACT_TOL && b[2] < CONTACT_TOL && c[2] < CONTACT_TOL) {
      contact += area;
      if (contactPts.length < 60000) contactPts.push([a[0], a[1]], [b[0], b[1]], [c[0], c[1]]);
    } else if (down > sinT && gz > FIRST_LAYER) {
      over += area;
      support += (Math.abs(nz) / 2) * step * gz;
    }
  }
  const solid = Math.abs(vol6) > 1e-9 * Math.max(1, surface ** 1.5);
  const com: Vec3 = solid ? [cx / vol6, cy / vol6, cz / vol6] : surface > 0 ? [ax / surface, ay / surface, az / surface] : [0, 0, 0];
  // Stability: is the centre of mass over the footprint? Without flat contact, the lowest
  // vertices are the footprint (a point or edge contact is not stable).
  let pts = contactPts;
  if (pts.length < 3) {
    pts = [];
    for (let i = 0; i < hull.length && pts.length < 60000; i += 3) {
      const v = apply3(m, hull[i], hull[i + 1], hull[i + 2]);
      if (v[2] - zMin < CONTACT_TOL) pts.push([v[0], v[1]]);
    }
  }
  const poly = hull2d(pts);
  const margin = insideMargin(poly, com[0], com[1]);
  return {
    height: zMax - zMin, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
    overhangArea: over, supportVolume: support, contactArea: contact, surfaceArea: surface,
    com, stabilityMargin: margin, stable: poly.length >= 3 && margin > 0,
  };
}

/** The 3×3 of a transform (scale, then XYZ Euler rotation), row-major. */
export function linearOf(rotationDeg: Vec3, scale: Vec3): Mat3 {
  const [x, y, z] = rotationDeg.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // Three.js intrinsic XYZ: R = Rx · Ry · Rz.
  const r: Mat3 = [
    cy * cz, -cy * sz, sy,
    cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy,
    sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy,
  ];
  return [r[0] * scale[0], r[1] * scale[1], r[2] * scale[2], r[3] * scale[0], r[4] * scale[1], r[5] * scale[2], r[6] * scale[0], r[7] * scale[1], r[8] * scale[2]];
}

/**
 * Surface painting (v2.6): which triangles a brush stroke covers.
 *
 * Works on the full-resolution triangles (never a display preview), in printer coordinates, so
 * painting is per triangle of the geometry the engine slices. A stroke starts at the nearest
 * camera-facing triangle under the pointer and grows only across connected triangles that also
 * face the camera and lie within the brush radius — so it never reaches a surface behind the one
 * under the pointer, or a separate piece nearby.
 *
 * Values: 0 none, 1 enforce / prefer, 2 block / avoid (engine model contract 1).
 */
import type { Vec3 } from "./types";

export class PaintSurface {
  readonly count: number;
  private readonly c: Float32Array; // centroids
  private readonly n: Float32Array; // unit normals
  private adj: Int32Array[] | null = null;

  /** `world`: 9 floats per triangle, already transformed to printer coordinates. */
  constructor(private readonly world: Float32Array) {
    this.count = world.length / 9;
    this.c = new Float32Array(this.count * 3);
    this.n = new Float32Array(this.count * 3);
    for (let t = 0; t < this.count; t++) {
      const o = t * 9;
      const ax = world[o + 3] - world[o], ay = world[o + 4] - world[o + 1], az = world[o + 5] - world[o + 2];
      const bx = world[o + 6] - world[o], by = world[o + 7] - world[o + 1], bz = world[o + 8] - world[o + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      this.n.set([nx, ny, nz], t * 3);
      this.c.set([(world[o] + world[o + 3] + world[o + 6]) / 3, (world[o + 1] + world[o + 4] + world[o + 7]) / 3, (world[o + 2] + world[o + 5] + world[o + 8]) / 3], t * 3);
    }
  }

  /** Nearest camera-facing triangle hit by the ray, or -1 (Möller–Trumbore). */
  hit(origin: Vec3, dir: Vec3): number {
    const w = this.world;
    let best = -1, bestT = Infinity;
    for (let t = 0; t < this.count; t++) {
      const k = t * 3;
      if (this.n[k] * dir[0] + this.n[k + 1] * dir[1] + this.n[k + 2] * dir[2] >= 0) continue;
      const o = t * 9;
      const e1x = w[o + 3] - w[o], e1y = w[o + 4] - w[o + 1], e1z = w[o + 5] - w[o + 2];
      const e2x = w[o + 6] - w[o], e2y = w[o + 7] - w[o + 1], e2z = w[o + 8] - w[o + 2];
      const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = origin[0] - w[o], sy = origin[1] - w[o + 1], sz = origin[2] - w[o + 2];
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (d > 0 && d < bestT) { bestT = d; best = t; }
    }
    return best;
  }

  /** The point where the ray meets triangle `t`'s plane. */
  pointOn(t: number, origin: Vec3, dir: Vec3): Vec3 {
    const k = t * 3;
    const n: Vec3 = [this.n[k], this.n[k + 1], this.n[k + 2]];
    const c: Vec3 = [this.c[k], this.c[k + 1], this.c[k + 2]];
    const denom = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] || 1e-12;
    const d = ((c[0] - origin[0]) * n[0] + (c[1] - origin[1]) * n[1] + (c[2] - origin[2]) * n[2]) / denom;
    return [origin[0] + dir[0] * d, origin[1] + dir[1] * d, origin[2] + dir[2] * d];
  }

  /**
   * Triangles a brush of `radius` mm at `center` covers, starting from triangle `start`: connected
   * (sharing a corner), facing against `view` (the camera direction), centroid or a corner inside
   * the sphere. The start triangle is always included.
   */
  brush(start: number, center: Vec3, radius: number, view: Vec3): number[] {
    const adj = this.adjacency();
    const r2 = radius * radius;
    const seen = new Uint8Array(this.count);
    const out: number[] = [];
    const stack = [start];
    seen[start] = 1;
    const inside = (t: number) => {
      const w = this.world, o = t * 9, k = t * 3;
      const d = (x: number, y: number, z: number) => (x - center[0]) ** 2 + (y - center[1]) ** 2 + (z - center[2]) ** 2 <= r2;
      return d(this.c[k], this.c[k + 1], this.c[k + 2]) || d(w[o], w[o + 1], w[o + 2]) || d(w[o + 3], w[o + 4], w[o + 5]) || d(w[o + 6], w[o + 7], w[o + 8]);
    };
    while (stack.length) {
      const t = stack.pop()!;
      out.push(t);
      for (const u of adj[t]) {
        if (seen[u]) continue;
        seen[u] = 1;
        const k = u * 3;
        if (this.n[k] * view[0] + this.n[k + 1] * view[1] + this.n[k + 2] * view[2] >= 0) continue;
        if (inside(u)) stack.push(u);
      }
    }
    return out;
  }

  /** Triangles sharing a corner (exact coordinates), built once on first use. */
  adjacency(): Int32Array[] {
    if (this.adj) return this.adj;
    const key = new Map<string, number>();
    const corner = new Int32Array(this.count * 3);
    const w = this.world;
    for (let i = 0; i < this.count * 3; i++) {
      const k = `${w[i * 3]},${w[i * 3 + 1]},${w[i * 3 + 2]}`;
      let id = key.get(k);
      if (id === undefined) key.set(k, (id = key.size));
      corner[i] = id;
    }
    const byVertex: number[][] = Array.from({ length: key.size }, () => []);
    for (let i = 0; i < corner.length; i++) byVertex[corner[i]].push((i / 3) | 0);
    this.adj = Array.from({ length: this.count }, (_, t) => {
      const s = new Set<number>();
      for (let j = 0; j < 3; j++) for (const u of byVertex[corner[t * 3 + j]]) if (u !== t) s.add(u);
      return Int32Array.from(s);
    });
    return this.adj;
  }
}

/** Positions (mesh coordinates) → printer coordinates under a column-major 4×4 matrix. */
export function toWorld(local: Float32Array, m: ArrayLike<number>): Float32Array {
  const out = new Float32Array(local.length);
  for (let i = 0; i < local.length; i += 3) {
    const x = local[i], y = local[i + 1], z = local[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

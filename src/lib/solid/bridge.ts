/**
 * Between Studio's meshes (triangle soups: 9 floats per triangle) and Manifold solids.
 *
 * A soup is welded (positions equal to 1 µm become one vertex), degenerate triangles are dropped,
 * and the result must be a closed, consistently oriented surface: Manifold refuses anything else
 * rather than guessing, and so do we — the caller explains what to repair.
 */
import type { Kernel, Manifold } from "./kernel";

export type SolidFailure = "open" | "empty" | "invalid";
export class SolidError extends Error {
  constructor(readonly kind: SolidFailure | "failed", message: string) { super(message); }
}

export const FAILURE_TEXT: Record<SolidFailure, string> = {
  open: "This model isn't a closed solid (it has holes, loose faces or self-intersections). Repair it first (Mesh health → Repair), then try again.",
  empty: "There is no solid geometry to work with.",
  invalid: "The model contains invalid numbers (NaN or infinite coordinates).",
};

/** A soup → Manifold. Throws SolidError when the mesh isn't a closed solid. */
export function toSolid(k: Kernel, soup: Float32Array, weld = 1e-3): Manifold {
  const n = soup.length / 9;
  if (!n) throw new SolidError("empty", FAILURE_TEXT.empty);
  const index = new Map<string, number>();
  const verts: number[] = [];
  const tris: number[] = [];
  const q = 1 / weld;
  const vid = (i: number) => {
    const x = soup[i], y = soup[i + 1], z = soup[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new SolidError("invalid", FAILURE_TEXT.invalid);
    const key = `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
    let v = index.get(key);
    if (v === undefined) { v = verts.length / 3; verts.push(x, y, z); index.set(key, v); }
    return v;
  };
  for (let t = 0; t < n; t++) {
    const a = vid(t * 9), b = vid(t * 9 + 3), c = vid(t * 9 + 6);
    if (a === b || b === c || a === c) continue;
    tris.push(a, b, c);
  }
  if (!tris.length) throw new SolidError("empty", FAILURE_TEXT.empty);
  const mesh = new k.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) });
  mesh.merge();
  let m: Manifold;
  try {
    m = new k.Manifold(mesh);
  } catch {
    throw new SolidError("open", FAILURE_TEXT.open);
  }
  if (m.status() !== "NoError") { m.delete(); throw new SolidError("open", FAILURE_TEXT.open); }
  if (m.isEmpty()) { m.delete(); throw new SolidError("empty", FAILURE_TEXT.empty); }
  return m;
}

/** Manifold → soup (fresh array). */
export function toSoup(m: Manifold): Float32Array {
  const mesh = m.getMesh();
  const { vertProperties: v, triVerts: t, numProp: np } = mesh;
  const out = new Float32Array(t.length * 3);
  for (let i = 0; i < t.length; i++) {
    const o = t[i] * np;
    out[i * 3] = v[o];
    out[i * 3 + 1] = v[o + 1];
    out[i * 3 + 2] = v[o + 2];
  }
  return out;
}

/** Row-major 3×3 (Studio's convention) + translation → Manifold's column-major 4×4. */
export function mat4(lin: ArrayLike<number>, t: [number, number, number] = [0, 0, 0]) {
  return [lin[0], lin[3], lin[6], 0, lin[1], lin[4], lin[7], 0, lin[2], lin[5], lin[8], 0, t[0], t[1], t[2], 1] as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
}

/** Inverse of a row-major 3×3. */
export function inv3(m: ArrayLike<number>): number[] {
  const [a, b, c, d, e, f, g, h, i] = Array.from(m);
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new SolidError("failed", "The object's scale is zero along an axis.");
  const r = 1 / det;
  return [A * r, -(b * i - c * h) * r, (b * f - c * e) * r, B * r, (a * i - c * g) * r, -(a * f - c * d) * r, C * r, -(a * h - b * g) * r, (a * e - b * d) * r];
}

/** Applies a row-major 3×3 (+ translation) to a soup, into a new array. */
export function mapSoup(p: Float32Array, lin: ArrayLike<number>, t: [number, number, number] = [0, 0, 0]): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = lin[0] * x + lin[1] * y + lin[2] * z + t[0];
    out[i + 1] = lin[3] * x + lin[4] * y + lin[5] * z + t[1];
    out[i + 2] = lin[6] * x + lin[7] * y + lin[8] * z + t[2];
  }
  return out;
}

/** Number of separate solids (pieces) in a manifold. */
export function countParts(m: Manifold): number {
  const parts = m.decompose();
  for (const p of parts) p.delete();
  return parts.length;
}

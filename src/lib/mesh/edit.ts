/**
 * Geometry edits for Prepare (v2.0): plane cut with capped faces, split into connected pieces,
 * mirror, and re-centring helpers. Pure functions on triangle soups (mm, mesh coordinates);
 * they return new arrays and never modify their input. A result that isn't a valid closed mesh
 * where the input was one is reported, never returned silently.
 */
import { ShapeUtils, Vector2 } from "three";
import { analyzeMesh, weld } from "./analysis";
import { apply3, type Mat3 } from "./overhang";
import { boundsOf, type MeshAnalysis, type Vec3 } from "./types";

export interface Piece {
  positions: Float32Array;
  hull: Float32Array;
  analysis: MeshAnalysis;
  /** The piece's bounding-box centre in the source mesh's coordinates (it is re-centred on it). */
  offset: Vec3;
}

/** Moves a soup so its bounding-box centre is the origin; returns the new array and the centre. */
export function centred(p: Float32Array): { positions: Float32Array; offset: Vec3 } {
  const b = boundsOf(p);
  const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    out[i] = p[i] - c[0];
    out[i + 1] = p[i + 1] - c[1];
    out[i + 2] = p[i + 2] - c[2];
  }
  return { positions: out, offset: c };
}

export function piece(p: Float32Array, invalid = 0): Piece {
  const { positions, offset } = centred(p);
  const { analysis, hull } = analyzeMesh(positions, invalid);
  return { positions, hull, analysis, offset };
}

// ---- plane cut ------------------------------------------------------------------------------

export interface CutResult {
  /** The side the normal points away from (n·p < d), then the side it points to. Null when empty. */
  below: Piece | null;
  above: Piece | null;
  /** Cap loops triangulated (0 when the plane misses the mesh). */
  capLoops: number;
  problems: string[];
}

/**
 * Cuts a mesh with the plane n·p = d (mesh coordinates; n need not be unit). Faces crossing the
 * plane are split; the cut surface is closed with caps built from the intersection loops (outer
 * loops with their holes, ear-clipped in the plane), oriented outward on both pieces.
 */
export function cutMesh(p: Float32Array, normal: Vec3, d: number): CutResult {
  const nl = Math.hypot(...normal);
  if (!(nl > 0)) throw new Error("cut plane normal is zero");
  const n: Vec3 = [normal[0] / nl, normal[1] / nl, normal[2] / nl];
  let dd = d / nl;
  // Keep every vertex strictly on one side: a plane through vertices creates degenerate splits.
  const dist = (i: number) => n[0] * p[i] + n[1] * p[i + 1] + n[2] * p[i + 2] - dd;
  const b = boundsOf(p);
  // Far enough that float32 intersection points stay distinct from the vertices (≈ 0.001 mm
  // on a 100 mm part: no visible change), close enough not to matter dimensionally.
  const eps = Math.max(1e-5, 1e-5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));
  for (let tries = 0; tries < 16; tries++) {
    let near = false;
    for (let i = 0; i < p.length && !near; i += 3) if (Math.abs(dist(i)) < eps) near = true;
    if (!near) break;
    dd += eps * (tries % 2 ? -2.37 * (tries + 1) : 1.61 * (tries + 1));
  }
  const lo: number[] = [], hi: number[] = [];
  // Directed cap segments for the lower piece (its cap faces +n).
  const segs: [number, number, number, number, number, number][] = [];
  const P = (i: number): Vec3 => [p[i], p[i + 1], p[i + 2]];
  // Intersection point on an edge, computed from the edge's endpoints in a canonical order so
  // that both triangles sharing the edge get bit-identical points (watertight caps).
  const cross = (a: number, c: number): Vec3 => {
    const [i, j] = (p[a] < p[c] || (p[a] === p[c] && (p[a + 1] < p[c + 1] || (p[a + 1] === p[c + 1] && p[a + 2] <= p[c + 2])))) ? [a, c] : [c, a];
    const di = dist(i), dj = dist(j);
    const t = di / (di - dj);
    return [Math.fround(p[i] + (p[j] - p[i]) * t), Math.fround(p[i + 1] + (p[j + 1] - p[i + 1]) * t), Math.fround(p[i + 2] + (p[j + 2] - p[i + 2]) * t)];
  };
  const push = (out: number[], ...vs: Vec3[]) => { for (const v of vs) out.push(v[0], v[1], v[2]); };
  for (let t = 0; t < p.length; t += 9) {
    const idx = [t, t + 3, t + 6];
    const s = idx.map((i) => dist(i) < 0);
    const nb = s.filter(Boolean).length;
    if (nb === 3) { push(lo, P(t), P(t + 3), P(t + 6)); continue; }
    if (nb === 0) { push(hi, P(t), P(t + 3), P(t + 6)); continue; }
    // Rotate so the lone vertex comes first, keeping the winding.
    const lone = nb === 1 ? s.indexOf(true) : s.indexOf(false);
    const a = idx[lone], b1 = idx[(lone + 1) % 3], c1 = idx[(lone + 2) % 3];
    const pab = cross(a, b1), pca = cross(c1, a);
    const loneSide = nb === 1 ? lo : hi, other = nb === 1 ? hi : lo;
    push(loneSide, P(a), pab, pca);
    push(other, pab, P(b1), P(c1));
    push(other, pab, P(c1), pca);
    // The lone-side polygon a → pab → pca traverses pab→pca; its cap traverses pca→pab.
    if (pab[0] === pca[0] && pab[1] === pca[1] && pab[2] === pca[2]) continue;
    if (nb === 1) segs.push([...pca, ...pab]);
    else segs.push([...pab, ...pca]);
  }
  const problems: string[] = [];
  let capLoops = 0;
  if (segs.length) {
    const caps = capTriangles(segs, n, problems);
    capLoops = caps.loops;
    for (let i = 0; i < caps.tris.length; i += 9) {
      lo.push(...caps.tris.slice(i, i + 9));
      // The upper piece's cap faces −n: reverse the winding.
      hi.push(...caps.tris.slice(i, i + 3), ...caps.tris.slice(i + 6, i + 9), ...caps.tris.slice(i + 3, i + 6));
    }
  }
  const below = lo.length ? piece(new Float32Array(lo)) : null;
  const above = hi.length ? piece(new Float32Array(hi)) : null;
  return { below, above, capLoops, problems };
}

/** Chains directed segments into loops and triangulates them in the plane (normal n). */
function capTriangles(segs: number[][], n: Vec3, problems: string[]): { tris: number[]; loops: number } {
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const next = new Map<string, number>();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const k = key(s[0], s[1], s[2]);
    if (next.has(k)) { problems.push("The cut passes through a non-manifold part of the model, so part of the cut surface may stay open."); continue; }
    next.set(k, i);
  }
  // Plane basis with u × v = n.
  const ax: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u: Vec3 = [ax[1] * n[2] - ax[2] * n[1], ax[2] * n[0] - ax[0] * n[2], ax[0] * n[1] - ax[1] * n[0]];
  const ul = Math.hypot(...u);
  u[0] /= ul; u[1] /= ul; u[2] /= ul;
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const used = new Uint8Array(segs.length);
  const loops: { pts3: Vec3[]; pts2: Vector2[]; area: number }[] = [];
  let open = 0;
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    const pts3: Vec3[] = [];
    let i = s0, closed = false;
    for (let guard = 0; guard <= segs.length; guard++) {
      if (used[i]) { closed = i === s0; break; }
      used[i] = 1;
      const s = segs[i];
      pts3.push([s[0], s[1], s[2]]);
      const j = next.get(key(s[3], s[4], s[5]));
      if (j === undefined) break;
      i = j;
    }
    if (!closed || pts3.length < 3) { open++; continue; }
    const pts2 = pts3.map((q) => new Vector2(q[0] * u[0] + q[1] * u[1] + q[2] * u[2], q[0] * v[0] + q[1] * v[1] + q[2] * v[2]));
    let area = 0;
    for (let k = 0; k < pts2.length; k++) { const a = pts2[k], c = pts2[(k + 1) % pts2.length]; area += a.x * c.y - c.x * a.y; }
    if (Math.abs(area) < 1e-12) continue;
    loops.push({ pts3, pts2, area: area / 2 });
  }
  if (open) problems.push(`${open} cut outline${open === 1 ? "" : "s"} couldn't be closed (the model has holes there), so the cut surface is left open in those places.`);
  // Outer loops run counter-clockwise about n (positive area); holes clockwise.
  const outers = loops.filter((l) => l.area > 0).sort((a, b) => a.area - b.area);
  const holes = loops.filter((l) => l.area < 0);
  const inside = (pt: Vector2, poly: Vector2[]) => {
    let c = false;
    for (let k = 0, m = poly.length - 1; k < poly.length; m = k++) {
      const a = poly[k], b = poly[m];
      if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const owned = new Map<(typeof outers)[number], (typeof holes)[number][]>(outers.map((o) => [o, []]));
  for (const h of holes) {
    const o = outers.find((x) => x.area >= -h.area && inside(h.pts2[0], x.pts2));
    if (o) owned.get(o)!.push(h);
    else problems.push("Part of the cut surface couldn't be matched to its outline and was left open.");
  }
  const tris: number[] = [];
  for (const o of outers) {
    const hs = owned.get(o)!;
    const faces = ShapeUtils.triangulateShape(o.pts2, hs.map((h) => h.pts2));
    const all = [...o.pts3, ...hs.flatMap((h) => h.pts3)];
    const all2 = [...o.pts2, ...hs.flatMap((h) => h.pts2)];
    for (const [a, b, c] of faces) {
      // Keep each cap triangle facing +n.
      const s = (all2[b].x - all2[a].x) * (all2[c].y - all2[a].y) - (all2[c].x - all2[a].x) * (all2[b].y - all2[a].y);
      const [x, y] = s >= 0 ? [b, c] : [c, b];
      tris.push(...all[a], ...all[x], ...all[y]);
    }
  }
  return { tris, loops: outers.length + holes.length };
}

// ---- split, mirror ------------------------------------------------------------------------------

/** Splits a soup into its connected pieces (sharing vertices). One piece → the input unchanged. */
export function splitComponents(p: Float32Array, maxPieces = 500): Piece[] {
  const { index, count } = weld(p);
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < index.length; t += 3) {
    const r = find(index[t]);
    parent[find(index[t + 1])] = r;
    parent[find(index[t + 2])] = r;
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < index.length / 3; t++) {
    const r = find(index[t * 3]);
    const g = groups.get(r);
    if (g) g.push(t); else groups.set(r, [t]);
  }
  if (groups.size > maxPieces) throw new Error(`This model has ${groups.size} separate pieces — more than ${maxPieces} objects is too many to split into.`);
  return [...groups.values()].sort((a, b) => b.length - a.length).map((ts) => {
    const out = new Float32Array(ts.length * 9);
    ts.forEach((t, k) => out.set(p.subarray(t * 9, t * 9 + 9), k * 9));
    return piece(out);
  });
}

/**
 * Mirrors geometry through the linear map `lin` (the object's rotation × scale) across a world
 * axis: p' = lin⁻¹ · R · lin · p, so the object keeps its transform and looks mirrored on the
 * plate. Winding is reversed so faces stay outward.
 */
export function mirrorMesh(p: Float32Array, lin: Mat3, axis: 0 | 1 | 2): Float32Array {
  const inv = invert3(lin);
  const R: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  R[axis * 4] = -1;
  const m = mul3(inv, mul3(R, lin));
  const out = new Float32Array(p.length);
  for (let t = 0; t < p.length; t += 9) {
    const a = apply3(m, p[t], p[t + 1], p[t + 2]), b = apply3(m, p[t + 3], p[t + 4], p[t + 5]), c = apply3(m, p[t + 6], p[t + 7], p[t + 8]);
    out.set(a, t); out.set(c, t + 3); out.set(b, t + 6);
  }
  return out;
}

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Mat3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-18)) throw new Error("singular transform");
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

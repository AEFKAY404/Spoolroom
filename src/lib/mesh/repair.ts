/**
 * Local mesh repair (v1.8): conservative operations with a predictable result, applied to a copy
 * (the original asset stays for Undo). Each step reports what it changed; anything it can't do
 * reliably is reported as not repaired.
 *
 * 1. Weld vertices closer than a small tolerance (≤ 0.01 mm): never a visible size change.
 * 2. Remove degenerate triangles (collapsed by welding or of zero area).
 * 3. Remove duplicate faces (the same three vertices).
 * 4. Make normals consistent: flood each connected piece across its manifold edges, then turn a
 *    closed piece outward (positive volume). Open pieces keep the majority orientation.
 * 5. Fill simple holes: a boundary loop of ≤ 64 edges that is close to planar and whose
 *    projection is a simple polygon is triangulated by ear clipping. Others are left open.
 *
 * Non-manifold edges and self-intersections are not repaired: no local operation fixes them
 * reliably.
 */
import { analyzeMesh, decimateForDisplay, weld } from "./analysis";
import { boundsOf, type MeshAnalysis } from "./types";

export type RepairCapability = "close_holes" | "fix_normals" | "remove_degenerate" | "merge_close_vertices" | "remove_duplicates";

export interface RepairReport {
  /** What changed, in plain language, for the user to review before accepting. */
  changes: string[];
  /** Problems left as they were, and why. */
  notRepaired: string[];
  before: MeshAnalysis;
  after: MeshAnalysis;
  counts: { welded: number; degenerate: number; duplicates: number; flipped: number; holesFilled: number; holesLeft: number; maxMoveMm: number; toleranceMm: number };
}

export interface RepairResult {
  positions: Float32Array;
  hull: Float32Array;
  /** Display copy when the repaired mesh exceeds the display budget it was given. */
  preview: Float32Array | null;
  report: RepairReport;
}

const MAX_HOLE_EDGES = 64;

/** Welds within `tol`: exact weld first, then a spatial hash over the distinct positions. */
function weldTolerance(p: Float32Array, tol: number) {
  const { index: exact, count, hull } = weld(p);
  const inv = 1 / tol;
  let cap = 1;
  while (cap < count * 2) cap <<= 1;
  const head = new Int32Array(cap).fill(-1);
  const next = new Int32Array(count);
  const verts = new Float64Array(count * 3);
  const rep = new Uint32Array(count);
  const bucket = (cx: number, cy: number, cz: number) => ((Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) >>> 0) & (cap - 1);
  let nv = 0, merged = 0, maxMove = 0;
  for (let v = 0; v < count; v++) {
    const x = hull[v * 3], y = hull[v * 3 + 1], z = hull[v * 3 + 2];
    const cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv);
    let hit = -1, hd = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (let u = head[bucket(cx + dx, cy + dy, cz + dz)]; u >= 0; u = next[u]) {
        const d = Math.hypot(verts[u * 3] - x, verts[u * 3 + 1] - y, verts[u * 3 + 2] - z);
        if (d <= tol && d < hd) { hd = d; hit = u; }
      }
    }
    if (hit < 0) {
      hit = nv++;
      verts[hit * 3] = x; verts[hit * 3 + 1] = y; verts[hit * 3 + 2] = z;
      const h = bucket(cx, cy, cz);
      next[hit] = head[h];
      head[h] = hit;
    } else {
      merged++;
      if (hd > maxMove) maxMove = hd;
    }
    rep[v] = hit;
  }
  const index = new Uint32Array(exact.length);
  for (let i = 0; i < exact.length; i++) index[i] = rep[exact[i]];
  return { index, verts, merged, maxMove };
}

/** Undirected edge table (open addressing): uses and up to two faces per edge. */
class Edges {
  readonly ka: Uint32Array; readonly kb: Uint32Array; readonly uses: Uint8Array; readonly f0: Int32Array; readonly f1: Int32Array;
  private readonly mask: number;
  constructor(n: number) {
    let cap = 1;
    while (cap < n * 2) cap <<= 1;
    this.mask = cap - 1;
    this.ka = new Uint32Array(cap); this.kb = new Uint32Array(cap); this.uses = new Uint8Array(cap);
    this.f0 = new Int32Array(cap).fill(-1); this.f1 = new Int32Array(cap).fill(-1);
  }
  slot(u: number, v: number, insert: boolean): number {
    const a = u < v ? u : v, b = u < v ? v : u;
    let h = ((Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) >>> 0) & this.mask;
    while (this.uses[h] && (this.ka[h] !== a || this.kb[h] !== b)) h = (h + 1) & this.mask;
    if (!this.uses[h] && insert) { this.ka[h] = a; this.kb[h] = b; }
    return h;
  }
  add(u: number, v: number, face: number) {
    const h = this.slot(u, v, true);
    if (this.uses[h] === 0) this.f0[h] = face; else if (this.uses[h] === 1) this.f1[h] = face;
    if (this.uses[h] < 255) this.uses[h]++;
  }
}

export function repairMesh(src: Float32Array, before: MeshAnalysis, onProgress?: (f: number) => void, displayTriangles = Infinity): RepairResult {
  const bb = boundsOf(src);
  const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
  const tol = Math.min(0.01, Math.max(1e-4, diag * 1e-6));
  const { index, verts, merged, maxMove } = weldTolerance(src, tol);
  onProgress?.(0.25);
  const V = (i: number): [number, number, number] => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]];
  const tris = index.length / 3;

  // 2–3. Degenerate and duplicate faces.
  const F = new Uint32Array(tris * 3);
  let nf = 0, degenerate = 0, duplicates = 0;
  let cap = 1;
  while (cap < tris * 2) cap <<= 1;
  const slot = new Int32Array(cap).fill(-1);
  const key = new Uint32Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const f0 = index[t * 3], f1 = index[t * 3 + 1], f2 = index[t * 3 + 2];
    if (f0 === f1 || f1 === f2 || f0 === f2) { degenerate++; continue; }
    const ax = verts[f0 * 3], ay = verts[f0 * 3 + 1], az = verts[f0 * 3 + 2];
    const ux = verts[f1 * 3] - ax, uy = verts[f1 * 3 + 1] - ay, uz = verts[f1 * 3 + 2] - az;
    const vx = verts[f2 * 3] - ax, vy = verts[f2 * 3 + 1] - ay, vz = verts[f2 * 3 + 2] - az;
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-12) { degenerate++; continue; }
    let a = f0, b = f1, c = f2;
    if (a > b) [a, b] = [b, a];
    if (b > c) [b, c] = [c, b];
    if (a > b) [a, b] = [b, a];
    let h = ((Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0) & (cap - 1);
    let dup = false;
    for (;;) {
      const o = slot[h];
      if (o < 0) { slot[h] = nf; break; }
      if (key[o * 3] === a && key[o * 3 + 1] === b && key[o * 3 + 2] === c) { dup = true; break; }
      h = (h + 1) & (cap - 1);
    }
    if (dup) { duplicates++; continue; }
    key[nf * 3] = a; key[nf * 3 + 1] = b; key[nf * 3 + 2] = c;
    F[nf * 3] = f0; F[nf * 3 + 1] = f1; F[nf * 3 + 2] = f2;
    nf++;
  }
  onProgress?.(0.45);

  // 4. Consistent orientation across manifold edges.
  const E = new Edges(nf * 3);
  for (let i = 0; i < nf; i++) for (let k = 0; k < 3; k++) E.add(F[i * 3 + k], F[i * 3 + (k + 1) % 3], i);
  const dirOf = (i: number, a: number, c: number) => {
    for (let k = 0; k < 3; k++) if (F[i * 3 + k] === a && F[i * 3 + (k + 1) % 3] === c) return 1;
    return -1;
  };
  const comp = new Int32Array(nf).fill(-1);
  const flip = new Uint8Array(nf);
  let flipped = 0;
  const stack: number[] = [];
  const members: number[] = [];
  for (let s0 = 0; s0 < nf; s0++) {
    if (comp[s0] >= 0) continue;
    comp[s0] = s0;
    stack.push(s0);
    members.length = 0;
    let open = false;
    while (stack.length) {
      const i = stack.pop()!;
      members.push(i);
      for (let k = 0; k < 3; k++) {
        const a = F[i * 3 + k], c = F[i * 3 + (k + 1) % 3];
        const h = E.slot(a, c, false);
        const uses = E.uses[h];
        if (uses === 1) open = true;
        if (uses !== 2) continue; // non-manifold: don't propagate through it
        const j = E.f0[h] === i ? E.f1[h] : E.f0[h];
        if (comp[j] >= 0) continue;
        comp[j] = s0;
        // Neighbours must traverse the shared edge in opposite directions.
        const di = dirOf(i, a, c) * (flip[i] ? -1 : 1);
        flip[j] = dirOf(j, a, c) === di ? 1 : 0;
        stack.push(j);
      }
    }
    let vol6 = 0, fl = 0;
    for (const i of members) {
      const p0 = V(F[i * 3]), p1 = flip[i] ? V(F[i * 3 + 2]) : V(F[i * 3 + 1]), p2 = flip[i] ? V(F[i * 3 + 1]) : V(F[i * 3 + 2]);
      vol6 += p0[0] * (p1[1] * p2[2] - p1[2] * p2[1]) - p0[1] * (p1[0] * p2[2] - p1[2] * p2[0]) + p0[2] * (p1[0] * p2[1] - p1[1] * p2[0]);
      fl += flip[i];
    }
    // Closed: outward (positive volume). Open: the orientation most faces already had.
    const invert = open ? fl > members.length / 2 : vol6 < 0;
    for (const i of members) {
      if (invert ? !flip[i] : flip[i]) {
        const t = F[i * 3 + 1];
        F[i * 3 + 1] = F[i * 3 + 2];
        F[i * 3 + 2] = t;
        flipped++;
      }
    }
  }
  onProgress?.(0.65);

  // 5. Simple holes: follow boundary edges (used once) backwards to get fill loops.
  const boundary = new Map<number, number[]>();
  let boundaryEdges = 0;
  for (let i = 0; i < nf; i++) for (let k = 0; k < 3; k++) {
    const a = F[i * 3 + k], c = F[i * 3 + (k + 1) % 3];
    if (E.uses[E.slot(a, c, false)] !== 1) continue;
    boundaryEdges++;
    const l = boundary.get(c);
    if (l) l.push(a); else boundary.set(c, [a]);
  }
  let filled = 0, left = 0;
  const visited = new Set<number>();
  const added: number[] = [];
  for (const startV of boundary.keys()) {
    if (visited.has(startV)) continue;
    const loop: number[] = [];
    let v = startV, ok = false;
    for (;;) {
      const nexts = boundary.get(v);
      if (!nexts || nexts.length !== 1 || visited.has(v) || loop.length > 4096) break;
      visited.add(v);
      loop.push(v);
      v = nexts[0];
      if (v === startV) { ok = true; break; }
    }
    if (!ok || loop.length < 3 || loop.length > MAX_HOLE_EDGES) { left++; continue; }
    const tri = earClip(loop.map(V));
    if (!tri) { left++; continue; }
    for (const [i, j, k] of tri) added.push(loop[i], loop[j], loop[k]);
    filled++;
  }
  onProgress?.(0.85);

  const total = nf + added.length / 3;
  const out = new Float32Array(total * 9);
  const put = (f: number, vi: number, k: number) => {
    out[f * 9 + k * 3] = verts[vi * 3];
    out[f * 9 + k * 3 + 1] = verts[vi * 3 + 1];
    out[f * 9 + k * 3 + 2] = verts[vi * 3 + 2];
  };
  for (let i = 0; i < nf; i++) for (let k = 0; k < 3; k++) put(i, F[i * 3 + k], k);
  for (let i = 0; i < added.length / 3; i++) for (let k = 0; k < 3; k++) put(nf + i, added[i * 3 + k], k);
  const { analysis: after, hull } = analyzeMesh(out, before.invalidTriangles);
  const changes: string[] = [];
  if (merged) changes.push(`Join ${merged.toLocaleString("en")} vertex position${merged === 1 ? "" : "s"} closer than ${tol.toFixed(4)} mm (moves points by at most ${maxMove.toFixed(4)} mm).`);
  if (degenerate) changes.push(`Remove ${degenerate.toLocaleString("en")} degenerate triangle${degenerate === 1 ? "" : "s"} (no area).`);
  if (duplicates) changes.push(`Remove ${duplicates.toLocaleString("en")} duplicate face${duplicates === 1 ? "" : "s"}.`);
  if (flipped) changes.push(`Flip ${flipped.toLocaleString("en")} face${flipped === 1 ? "" : "s"} so the normals point consistently outward.`);
  if (filled) changes.push(`Fill ${filled} small hole${filled === 1 ? "" : "s"} with new triangles.`);
  const notRepaired: string[] = [];
  if (left) notRepaired.push(`${left} hole${left === 1 ? "" : "s"} too large, uneven or irregular to fill reliably (${boundaryEdges.toLocaleString("en")} open edges in total).`);
  if (after.nonManifoldEdges) notRepaired.push(`${after.nonManifoldEdges.toLocaleString("en")} non-manifold edge${after.nonManifoldEdges === 1 ? "" : "s"} (more than two faces meet): needs editing in a modelling program.`);
  const preview = out.length / 9 > displayTriangles ? decimateForDisplay(out, displayTriangles) : null;
  return {
    positions: out, hull, preview,
    report: { changes, notRepaired, before, after, counts: { welded: merged, degenerate, duplicates, flipped, holesFilled: filled, holesLeft: left, maxMoveMm: maxMove, toleranceMm: tol } },
  };
}

/**
 * Ear clipping of a 3D loop projected onto its best-fit plane (Newell normal). Null when the
 * loop is far from planar or its projection isn't a simple polygon.
 */
export function earClip(pts: [number, number, number][]): [number, number, number][] | null {
  const n = pts.length;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-12)) return null;
  nx /= len; ny /= len; nz /= len;
  const c = pts.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]);
  const radius = Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])));
  const dev = Math.max(...pts.map((p) => Math.abs((p[0] - c[0]) * nx + (p[1] - c[1]) * ny + (p[2] - c[2]) * nz)));
  if (dev > 0.15 * radius) return null;
  // Basis of the plane.
  const ux = Math.abs(nx) < 0.9 ? [0, -nz, ny] : [nz, 0, -nx];
  const ul = Math.hypot(ux[0], ux[1], ux[2]);
  const u = [ux[0] / ul, ux[1] / ul, ux[2] / ul];
  const v = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]];
  const p2 = pts.map((p) => [(p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1] + (p[2] - c[2]) * u[2], (p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1] + (p[2] - c[2]) * v[2]] as [number, number]);
  // Simple polygon: no two non-adjacent edges cross.
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = p2[i], b = p2[(i + 1) % n], d = p2[j], e = p2[(j + 1) % n];
    if (cr(a, b, d) * cr(a, b, e) < 0 && cr(d, e, a) * cr(d, e, b) < 0) return null;
  }
  let area = 0;
  for (let i = 0; i < n; i++) area += p2[i][0] * p2[(i + 1) % n][1] - p2[(i + 1) % n][0] * p2[i][1];
  const sign = area > 0 ? 1 : -1;
  const idx = [...Array(n).keys()];
  const out: [number, number, number][] = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = p2[i0], b = p2[i1], d = p2[i2];
      if (cr(a, b, d) * sign <= 1e-12) continue; // reflex
      let inside = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const q = p2[j];
        if (cr(a, b, q) * sign >= 0 && cr(b, d, q) * sign >= 0 && cr(d, a, q) * sign >= 0) { inside = true; break; }
      }
      if (inside) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) return null;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** Whether a repair could change anything (shown only then). */
export function repairApplicable(a: MeshAnalysis, duplicateFaces: number): boolean {
  return a.degenerateTriangles > 0 || duplicateFaces > 0 || a.flippedEdges > 0 || a.openEdges > 0 || a.inverted;
}

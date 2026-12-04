import { type Bounds, type MeshAnalysis, type Vec3, boundsOf } from "./types";

/**
 * Mesh analysis on a triangle soup. Vertices are welded by exact float equality (STL and
 * most exporters repeat identical corner coordinates); edges are then counted to find
 * holes (edges used once), non-manifold edges (used more than twice) and inconsistently
 * oriented neighbours. These are standard checks, but they are checks of *this* tessellation:
 * a mesh with nearly-coincident (not identical) corners reports open edges even if it looks
 * closed, so the UI calls them "possible" problems.
 */

/** Open-addressing hash of float32 triplets → vertex id (exact float equality). */
export function weld(p: Float32Array) {
  const n = p.length / 3;
  const bits = new Uint32Array(p.buffer, p.byteOffset, p.length);
  let cap = 1;
  while (cap < n * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const index = new Uint32Array(n);
  const unique: number[] = [];
  let count = 0;
  const firstSeen = new Uint32Array(n); // corner index of each unique vertex
  for (let i = 0; i < n; i++) {
    const a = bits[i * 3], b = bits[i * 3 + 1], c = bits[i * 3 + 2];
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;
    h &= cap - 1;
    for (;;) {
      const s = table[h];
      if (s < 0) {
        table[h] = count;
        firstSeen[count] = i;
        index[i] = count++;
        break;
      }
      const j = firstSeen[s];
      if (bits[j * 3] === a && bits[j * 3 + 1] === b && bits[j * 3 + 2] === c) {
        index[i] = s;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  const hull = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) {
    const j = firstSeen[v];
    hull[v * 3] = p[j * 3];
    hull[v * 3 + 1] = p[j * 3 + 1];
    hull[v * 3 + 2] = p[j * 3 + 2];
  }
  void unique;
  return { index, count, hull };
}

/** Removes triangles with non-finite coordinates (returns the cleaned soup and how many went). */
export function dropInvalid(p: Float32Array): { positions: Float32Array; invalid: number } {
  let invalid = 0;
  for (let t = 0; t < p.length; t += 9) {
    for (let k = 0; k < 9; k++) if (!Number.isFinite(p[t + k])) {
      invalid++;
      break;
    }
  }
  if (!invalid) return { positions: p, invalid: 0 };
  const out = new Float32Array(p.length - invalid * 9);
  let o = 0;
  for (let t = 0; t < p.length; t += 9) {
    let ok = true;
    for (let k = 0; k < 9; k++) if (!Number.isFinite(p[t + k])) ok = false;
    if (ok) {
      out.set(p.subarray(t, t + 9), o);
      o += 9;
    }
  }
  return { positions: out, invalid };
}

export function analyzeMesh(p: Float32Array, invalidTriangles = 0): { analysis: MeshAnalysis; hull: Float32Array } {
  const tris = p.length / 9;
  const { index, count, hull } = weld(p);
  const bounds: Bounds = boundsOf(p);
  let area = 0;
  let vol6 = 0;
  let degenerate = 0;
  // Edge table: key = (min << 32 | max) packed in two Uint32 arrays; value: uses and direction balance.
  let cap = 1;
  while (cap < tris * 3 * 2) cap <<= 1;
  const ka = new Uint32Array(cap);
  const kb = new Uint32Array(cap);
  const uses = new Uint8Array(cap); // saturates at 255
  const dir = new Int32Array(cap); // +1 for min→max, −1 for max→min
  const filled = new Uint8Array(cap);
  // Union-find for components.
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (x: number) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const addEdge = (u: number, v: number) => {
    const a = u < v ? u : v, b = u < v ? v : u;
    let h = ((Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) >>> 0) & (cap - 1);
    while (filled[h] && (ka[h] !== a || kb[h] !== b)) h = (h + 1) & (cap - 1);
    if (!filled[h]) {
      filled[h] = 1;
      ka[h] = a;
      kb[h] = b;
    }
    if (uses[h] < 255) uses[h]++;
    dir[h] += u < v ? 1 : -1;
  };
  for (let t = 0; t < tris; t++) {
    const o = t * 9;
    const ax = p[o], ay = p[o + 1], az = p[o + 2];
    const bx = p[o + 3], by = p[o + 4], bz = p[o + 5];
    const cx = p[o + 6], cy = p[o + 7], cz = p[o + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const a2 = Math.hypot(nx, ny, nz);
    area += a2 / 2;
    // Signed volume of the tetrahedron with the origin (centred mesh keeps this well-conditioned).
    vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const i0 = index[t * 3], i1 = index[t * 3 + 1], i2 = index[t * 3 + 2];
    if (i0 === i1 || i1 === i2 || i0 === i2 || a2 < 1e-12) {
      degenerate++;
      continue;
    }
    addEdge(i0, i1);
    addEdge(i1, i2);
    addEdge(i2, i0);
    const r0 = find(i0);
    parent[find(i1)] = r0;
    parent[find(i2)] = r0;
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (let h = 0; h < cap; h++) {
    if (!filled[h]) continue;
    if (uses[h] === 1) open++;
    else if (uses[h] > 2) nonManifold++;
    else if (dir[h] !== 0) flipped++;
  }
  const used = new Uint8Array(count);
  for (let i = 0; i < index.length; i++) used[index[i]] = 1;
  let components = 0;
  for (let i = 0; i < count; i++) if (used[i] && find(i) === i) components++;
  const closed = open === 0 && nonManifold === 0 && flipped === 0 && tris > 0;
  const volume = vol6 / 6;
  const size: Vec3 = [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]];
  return {
    hull,
    analysis: {
      triangles: tris, vertices: count, bounds, size, surfaceAreaMm2: area,
      volumeMm3: Math.abs(volume), closed, inverted: closed && volume < 0,
      degenerateTriangles: degenerate, invalidTriangles, openEdges: open, nonManifoldEdges: nonManifold,
      flippedEdges: flipped, components,
    },
  };
}

/** Moves the soup so its bounding-box centre is the origin; returns the offset removed. */
export function recentre(p: Float32Array): Vec3 {
  const b = boundsOf(p);
  const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  for (let i = 0; i < p.length; i += 3) {
    p[i] -= c[0];
    p[i + 1] -= c[1];
    p[i + 2] -= c[2];
  }
  return c;
}

/**
 * Display-only simplification by vertex clustering (grid snapping, then dropping collapsed
 * triangles). Fast and predictable; it loses fine detail, which is why it is only ever used
 * for drawing — analysis, export and slicing always use the full mesh.
 */
export function decimateForDisplay(p: Float32Array, targetTriangles: number): Float32Array {
  const tris = p.length / 9;
  if (tris <= targetTriangles) return p;
  const b = boundsOf(p);
  const ext = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2], 1e-6);
  // Surfaces dominate: triangles scale ~ cells², so pick the grid from the target count.
  let cells = Math.max(8, Math.floor(Math.sqrt(targetTriangles / 2)));
  for (let attempt = 0; attempt < 6; attempt++) {
    const step = ext / cells;
    const n = cells + 1;
    const cell = (x: number, i: number) => Math.min(cells, Math.floor((x - b.min[i]) / step));
    const out = new Float32Array(p.length);
    let o2 = 0;
    for (let t = 0; t < tris; t++) {
      const o = t * 9;
      const k0 = (cell(p[o], 0) * n + cell(p[o + 1], 1)) * n + cell(p[o + 2], 2);
      const k1 = (cell(p[o + 3], 0) * n + cell(p[o + 4], 1)) * n + cell(p[o + 5], 2);
      const k2 = (cell(p[o + 6], 0) * n + cell(p[o + 7], 1)) * n + cell(p[o + 8], 2);
      if (k0 === k1 || k1 === k2 || k0 === k2) continue;
      for (let k = 0; k < 9; k++) out[o2++] = cell(p[o + k], k % 3) * step + step / 2 + b.min[k % 3];
    }
    if (o2 / 9 <= targetTriangles || attempt === 5) return out.slice(0, o2);
    cells = Math.floor(cells * 0.7);
  }
  return p;
}

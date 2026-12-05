/**
 * Footprint arrangement (v2.0): packs objects by their real projected footprints on a raster of
 * row intervals, so round parts and concave shapes nest closer than bounding boxes. Spacing is a
 * square dilation of each footprint; the printable area, excluded regions and locked objects are
 * obstacles. Optional rotation tries 45° steps. Deterministic: largest first, then front-left.
 * Anything that doesn't fit is reported — never overlapped, shrunk or placed off the bed.
 */
import { apply3, type Mat3 } from "./overhang";

/** Per-row occupied intervals [x0, x1) in cells, rows indexed from the grid's origin. */
type Rows = Map<number, [number, number][]>;

export interface PackItem {
  id: string;
  /** Triangle soup in mesh coordinates and its linear map (rotation × scale) to the plate. */
  positions: Float32Array;
  lin: Mat3;
  /** Locked objects stay where they are (their footprint is an obstacle). */
  locked: boolean;
  /** The object's origin on the plate (mm XY): where locked objects stay. */
  at: [number, number];
}

export interface PackOptions {
  area: { x0: number; y0: number; x1: number; y1: number };
  excluded: [number, number][][];
  spacing: number;
  allowRotation: boolean;
  /** Raster cell size (mm); chosen from the bed size when omitted. */
  cell?: number;
}

export interface PackResult {
  /** New XY of the object's origin (mm) and the rotation about Z (degrees) to add, per placed object. */
  placed: Map<string, { x: number; y: number; rotZ: number }>;
  unplaced: string[];
}

const D2R = Math.PI / 180;

/** Raster of a soup's projection (triangle scan conversion into row intervals), relative to its own min corner. */
function footprint(p: Float32Array, m: Mat3, rotZ: number, cell: number) {
  const c = Math.cos(rotZ * D2R), s = Math.sin(rotZ * D2R);
  const n = p.length / 3;
  const xs = new Float64Array(n), ys = new Float64Array(n);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const stride = Math.max(1, Math.floor(p.length / 9 / 200_000));
  for (let i = 0; i < n; i++) {
    const v = apply3(m, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    const X = c * v[0] - s * v[1], Y = s * v[0] + c * v[1];
    xs[i] = X; ys[i] = Y;
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
  }
  const rows: Rows = new Map();
  const add = (r: number, a: number, b: number) => {
    const l = rows.get(r);
    if (l) l.push([a, b]); else rows.set(r, [[a, b]]);
  };
  for (let t = 0; t < n / 3; t += stride) {
    const i = t * 3;
    const tx = [xs[i] - x0, xs[i + 1] - x0, xs[i + 2] - x0], ty = [ys[i] - y0, ys[i + 1] - y0, ys[i + 2] - y0];
    const r0 = Math.floor(Math.min(...ty) / cell), r1 = Math.floor(Math.max(...ty) / cell);
    for (let r = r0; r <= r1; r++) {
      // The triangle's x extent within this row band (conservative: edges clipped to the band).
      const yb0 = r * cell, yb1 = (r + 1) * cell;
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < 3; k++) {
        const ax = tx[k], ay = ty[k], bx = tx[(k + 1) % 3], by = ty[(k + 1) % 3];
        if (ay >= yb0 && ay <= yb1) { lo = Math.min(lo, ax); hi = Math.max(hi, ax); }
        for (const yy of [yb0, yb1]) {
          if ((ay - yy) * (by - yy) < 0) { const x = ax + ((bx - ax) * (yy - ay)) / (by - ay); lo = Math.min(lo, x); hi = Math.max(hi, x); }
        }
      }
      if (lo <= hi) add(r, Math.floor(lo / cell), Math.floor(hi / cell) + 1);
    }
  }
  return { rows: merge(rows), w: x1 - x0, d: y1 - y0, minX: x0, minY: y0 };
}

function merge(rows: Rows): Rows {
  const out: Rows = new Map();
  for (const [r, l] of rows) {
    l.sort((a, b) => a[0] - b[0]);
    const m: [number, number][] = [];
    for (const iv of l) {
      const last = m[m.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else m.push([iv[0], iv[1]]);
    }
    out.set(r, m);
  }
  return out;
}

/** Square dilation by k cells (spacing). */
function dilate(rows: Rows, k: number): Rows {
  if (k <= 0) return rows;
  const out: Rows = new Map();
  for (const [r, l] of rows) for (let dr = -k; dr <= k; dr++) {
    const t = out.get(r + dr) ?? [];
    for (const [a, b] of l) t.push([a - k, b + k]);
    out.set(r + dr, t);
  }
  return merge(out);
}

const overlaps = (occ: Rows, fp: Rows, ox: number, oy: number) => {
  for (const [r, l] of fp) {
    const o = occ.get(r + oy);
    if (!o) continue;
    for (const [a, b] of l) for (const [c, d] of o) if (a + ox < d && c < b + ox) return true;
  }
  return false;
};
const stamp = (occ: Rows, fp: Rows, ox: number, oy: number) => {
  for (const [r, l] of fp) {
    const t = occ.get(r + oy) ?? [];
    for (const [a, b] of l) t.push([a + ox, b + ox]);
    occ.set(r + oy, merge(new Map([[0, t]])).get(0)!);
  }
};

export function packFootprints(items: PackItem[], o: PackOptions): PackResult {
  const W = o.area.x1 - o.area.x0, D = o.area.y1 - o.area.y0;
  const cell = o.cell ?? Math.max(0.5, Math.min(2, Math.max(W, D) / 300));
  const cols = Math.ceil(W / cell), rowsN = Math.ceil(D / cell);
  const occ: Rows = new Map();
  // Excluded regions (bounding boxes of their polygons, conservative).
  for (const poly of o.excluded) {
    const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
    const c0 = Math.floor((Math.min(...xs) - o.area.x0) / cell), c1 = Math.ceil((Math.max(...xs) - o.area.x0) / cell);
    for (let r = Math.floor((Math.min(...ys) - o.area.y0) / cell); r < Math.ceil((Math.max(...ys) - o.area.y0) / cell); r++) {
      const t = occ.get(r) ?? [];
      t.push([c0, c1]);
      occ.set(r, t);
    }
  }
  const half = Math.ceil(o.spacing / 2 / cell);
  // Locked objects are obstacles where they are.
  for (const it of items.filter((x) => x.locked)) {
    const f = footprint(it.positions, it.lin, 0, cell);
    // `at` is the object's origin on the plate; its footprint starts at origin + min.
    const ox = Math.floor((it.at[0] + f.minX - o.area.x0) / cell), oy = Math.floor((it.at[1] + f.minY - o.area.y0) / cell);
    stamp(occ, dilate(f.rows, half), ox, oy);
  }
  for (const [r, l] of occ) occ.set(r, merge(new Map([[0, l]])).get(0)!);
  const free = items.filter((x) => !x.locked);
  const rots = o.allowRotation ? [0, 90, 45, 135, 180, 270, 225, 315] : [0];
  // Largest footprint first.
  const prepared = free.map((it) => ({ it, fps: rots.map((rz) => { const f = footprint(it.positions, it.lin, rz, cell); return { rz, f, rows: dilate(f.rows, half) }; }) }))
    .sort((a, b) => b.fps[0].f.w * b.fps[0].f.d - a.fps[0].f.w * a.fps[0].f.d || a.it.id.localeCompare(b.it.id));
  const placed: PackResult["placed"] = new Map();
  const unplaced: string[] = [];
  for (const { it, fps } of prepared) {
    let best: { score: number; rz: number; ox: number; oy: number; f: (typeof fps)[number] } | null = null;
    for (const fp of fps) {
      const wc = Math.ceil(fp.f.w / cell) + 1, dc = Math.ceil(fp.f.d / cell) + 1;
      if (wc > cols || dc > rowsN) continue;
      // Front-left first: scan rows, then candidate x positions at interval ends.
      for (let oy = 0; oy + dc <= rowsN; oy++) {
        let hit: number | null = null;
        const cand = new Set<number>([0]);
        for (const [r] of fp.rows) for (const [, b] of occ.get(r + oy) ?? []) cand.add(b - (fp.rows.get(r)![0][0]));
        for (const ox of [...cand].sort((a, b) => a - b)) {
          if (ox < 0 || ox + wc > cols) continue;
          if (!overlaps(occ, fp.rows, ox, oy)) { hit = ox; break; }
        }
        if (hit !== null) {
          const score = oy * cols + hit + (fp.rz ? 0.5 : 0);
          if (!best || score < best.score) best = { score, rz: fp.rz, ox: hit, oy, f: fp };
          break;
        }
      }
    }
    if (!best) { unplaced.push(it.id); continue; }
    stamp(occ, best.f.rows, best.ox, best.oy);
    // Footprint centre on the plate, and the object's own footprint centre after rotation.
    const cx = o.area.x0 + best.ox * cell + best.f.f.w / 2 + 0.5 * cell, cy = o.area.y0 + best.oy * cell + best.f.f.d / 2 + 0.5 * cell;
    const ownCx = best.f.f.minX + best.f.f.w / 2, ownCy = best.f.f.minY + best.f.f.d / 2;
    placed.set(it.id, { x: cx - ownCx, y: cy - ownCy, rotZ: best.rz });
  }
  return { placed, unplaced };
}

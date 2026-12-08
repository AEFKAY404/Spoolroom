/**
 * Practice models (Spoolroom Learn): small, procedurally generated meshes, so lessons ship no
 * third-party files. Each is a closed triangle mesh in millimetres, base at z = 0 (except where a
 * lesson needs a defect to repair).
 */
import { box, cylinder } from "@/lib/mesh/primitives";

const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const moved = (p: Float32Array, dx: number, dy: number, dz: number) => {
  const q = p.slice();
  for (let i = 0; i < q.length; i += 3) { q[i] += dx; q[i + 1] += dy; q[i + 2] += dz; }
  return q;
};
const zMin = (p: Float32Array) => { let m = Infinity; for (let i = 2; i < p.length; i += 3) m = Math.min(m, p[i]); return m; };
const onPlate = (p: Float32Array) => moved(p, 0, 0, -zMin(p));
export const PRACTICE = {
  /** A 20 mm cube. */
  cube: () => onPlate(box(20, 20, 20)),
  /** An upside-down cone: wide top, point down — a classic overhang that needs support. */
  overhang: () => onPlate(cylinder(3, 24, 48, 14)),
  /** A stepped tower: three stacked blocks (good for layers and height ranges). */
  tower: () => onPlate(join(box(30, 30, 10), moved(box(20, 20, 10), 0, 0, 10), moved(box(10, 10, 10), 0, 0, 20))),
  /** A thin disc lying flat — fine for orientation and first layers. */
  disc: () => onPlate(cylinder(18, 3, 48)),
  /** A long bar that prints better turned on its side. */
  bar: () => onPlate(box(8, 8, 60)),
  /** A 20 mm cube with one triangle missing (an open mesh to repair). */
  broken: () => { const b = onPlate(box(20, 20, 20)); return b.slice(0, b.length - 9); },
};
export type PracticeModel = keyof typeof PRACTICE;

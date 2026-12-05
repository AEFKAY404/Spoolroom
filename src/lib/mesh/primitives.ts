/**
 * Primitive shapes for Prepare (v2.0): closed, outward-facing triangle soups centred on their
 * bounding box, in millimetres.
 */
export type ShapeKind = "cube" | "cylinder" | "sphere" | "cone";
export const SHAPES: { id: ShapeKind; label: string }[] = [
  { id: "cube", label: "Cube" }, { id: "cylinder", label: "Cylinder" }, { id: "sphere", label: "Sphere" }, { id: "cone", label: "Cone" },
];

type V = [number, number, number];
const tri = (out: number[], a: V, b: V, c: V) => out.push(...a, ...b, ...c);

export function box(w: number, d: number, h: number): Float32Array {
  const [x, y, z] = [w / 2, d / 2, h / 2];
  const v = (i: number): V => [i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z];
  const out: number[] = [];
  for (const [a, b, c, e] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) {
    tri(out, v(a), v(b), v(c));
    tri(out, v(a), v(c), v(e));
  }
  return new Float32Array(out);
}

/** Cylinder or cone (top radius 0) around Z. */
export function cylinder(r: number, h: number, segments = 64, rTop = r): Float32Array {
  const out: number[] = [];
  const z0 = -h / 2, z1 = h / 2;
  for (let i = 0; i < segments; i++) {
    // Index modulo the segment count: the seam must reuse bit-identical coordinates.
    const a0 = (i / segments) * 2 * Math.PI, a1 = (((i + 1) % segments) / segments) * 2 * Math.PI;
    const p = (rr: number, a: number, z: number): V => [rr * Math.cos(a), rr * Math.sin(a), z];
    tri(out, [0, 0, z0], p(r, a1, z0), p(r, a0, z0));
    if (rTop > 0) {
      tri(out, [0, 0, z1], p(rTop, a0, z1), p(rTop, a1, z1));
      tri(out, p(r, a0, z0), p(r, a1, z0), p(rTop, a1, z1));
      tri(out, p(r, a0, z0), p(rTop, a1, z1), p(rTop, a0, z1));
    } else tri(out, p(r, a0, z0), p(r, a1, z0), [0, 0, z1]);
  }
  return new Float32Array(out);
}

/** UV sphere. */
export function sphere(r: number, rings = 32, segments = 64): Float32Array {
  const out: number[] = [];
  const p = (i: number, j: number): V => {
    if (i === 0) return [0, 0, r];
    if (i === rings) return [0, 0, -r];
    const th = (i / rings) * Math.PI, ph = ((j % segments) / segments) * 2 * Math.PI;
    return [r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)];
  };
  for (let i = 0; i < rings; i++) for (let j = 0; j < segments; j++) {
    const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1);
    if (i > 0) tri(out, a, b, d);
    if (i < rings - 1) tri(out, b, c, d);
  }
  return new Float32Array(out);
}

export function shape(kind: ShapeKind, size = 20): Float32Array {
  if (kind === "cube") return box(size, size, size);
  if (kind === "cylinder") return cylinder(size / 2, size);
  if (kind === "cone") return cylinder(size / 2, size, 64, 0);
  return sphere(size / 2);
}

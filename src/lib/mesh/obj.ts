import { MeshParseError } from "./stl";
import type { ParseResult } from "./types";

/**
 * Wavefront OBJ: geometry only (`v` and `f`; polygons fan-triangulated; negative indices).
 * Materials, textures and `mtllib` references are ignored — nothing referenced by the file
 * is ever fetched. Units are not declared by OBJ; millimetres are assumed.
 */
export function parseObj(bytes: Uint8Array, name: string): ParseResult {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const verts: number[] = [];
  const tris: number[] = [];
  const warnings = new Set<string>();
  let badFaces = 0;
  let objName: string | null = null;
  let start = 0;
  const len = text.length;
  while (start < len) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = len;
    const line = text.slice(start, end).trim();
    start = end + 1;
    if (line.length < 2) continue;
    const c0 = line.charCodeAt(0), c1 = line.charCodeAt(1);
    if (c0 === 118 /* v */ && (c1 === 32 || c1 === 9)) {
      const p = line.split(/\s+/);
      verts.push(+p[1], +p[2], +p[3]);
    } else if (c0 === 102 /* f */ && (c1 === 32 || c1 === 9)) {
      const p = line.split(/\s+/);
      const idx: number[] = [];
      const nv = verts.length / 3;
      for (let i = 1; i < p.length; i++) {
        const v = parseInt(p[i], 10); // "v", "v/vt", "v//vn", "v/vt/vn"
        if (!Number.isFinite(v) || v === 0) continue;
        idx.push(v < 0 ? nv + v : v - 1);
      }
      if (idx.length < 3 || idx.some((i) => i < 0 || i >= nv)) {
        badFaces++;
        continue;
      }
      for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0], idx[i], idx[i + 1]);
    } else if ((c0 === 111 /* o */ || c0 === 103 /* g */) && c1 === 32 && !objName) {
      objName = line.slice(2).trim() || null;
    } else if (line.startsWith("mtllib") || line.startsWith("usemtl")) {
      warnings.add("Materials and textures in the OBJ file are ignored (geometry only).");
    }
  }
  if (badFaces) warnings.add(`${badFaces.toLocaleString("en")} face(s) referenced missing vertices and were skipped.`);
  if (tris.length === 0) throw new MeshParseError(verts.length ? "This OBJ file has vertices but no faces (a point cloud can't be printed)." : "This doesn't look like an OBJ file: no vertices or faces found.");
  const out = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i] * 3;
    out[i * 3] = verts[v];
    out[i * 3 + 1] = verts[v + 1];
    out[i * 3 + 2] = verts[v + 2];
  }
  return { format: "obj", parts: [{ name: objName ?? name, positions: out, unit: "unknown" }], warnings: [...warnings] };
}

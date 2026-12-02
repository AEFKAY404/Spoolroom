import type { ParseResult } from "./types";

/**
 * STL (binary and ASCII). Unitless by definition — Spoolroom assumes millimetres, the FDM
 * convention, and offers an explicit unit correction afterwards. Facet normals in the file
 * are ignored (often wrong); winding defines orientation.
 */
export class MeshParseError extends Error {}

const enc = new TextDecoder("latin1");

export function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 84) return false;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  if (84 + n * 50 === bytes.byteLength) return true;
  // Some exporters write "solid" into binary headers; the size check above is authoritative.
  const head = enc.decode(bytes.subarray(0, Math.min(512, bytes.byteLength))).trimStart();
  return !(head.startsWith("solid") && /facet|endsolid/.test(enc.decode(bytes.subarray(0, Math.min(4096, bytes.byteLength)))));
}

export function parseStl(bytes: Uint8Array, name: string): ParseResult {
  return isBinaryStl(bytes) ? parseBinary(bytes, name) : parseAscii(bytes, name);
}

function parseBinary(bytes: Uint8Array, name: string): ParseResult {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = dv.getUint32(80, true);
  const available = Math.floor((bytes.byteLength - 84) / 50);
  const warnings: string[] = [];
  let n = declared;
  if (declared !== available) {
    if (available <= 0) throw new MeshParseError("This STL file is truncated: it declares triangles but holds none.");
    n = Math.min(declared, available);
    warnings.push(`The file declares ${declared.toLocaleString("en")} triangles but holds ${available.toLocaleString("en")}; read ${n.toLocaleString("en")}.`);
  }
  if (n === 0) throw new MeshParseError("This STL file contains no triangles.");
  const out = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12; // skip normal
    for (let k = 0; k < 9; k++) out[t * 9 + k] = dv.getFloat32(o + k * 4, true);
  }
  return { format: "stl", parts: [{ name, positions: out, unit: "unknown" }], warnings };
}

function parseAscii(bytes: Uint8Array, name: string): ParseResult {
  const text = enc.decode(bytes);
  if (!/^\s*solid/i.test(text)) throw new MeshParseError("This doesn't look like an STL file (neither binary nor ASCII STL).");
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  const vals: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) vals.push(+m[1], +m[2], +m[3]);
  const tris = Math.floor(vals.length / 9);
  if (tris === 0) throw new MeshParseError("This ASCII STL file contains no triangles.");
  const warnings: string[] = [];
  if (vals.length % 9) warnings.push("The last facet is incomplete and was ignored.");
  // The file name is what people recognise; ASCII "solid <name>" is often a placeholder.
  return { format: "stl", parts: [{ name, positions: Float32Array.from(vals.slice(0, tris * 9)), unit: "unknown" }], warnings };
}

/** Binary STL writer (normals computed from the winding). */
export function writeBinaryStl(positions: Float32Array, header = "Spoolroom prepared model"): Uint8Array {
  const n = positions.length / 9;
  const out = new Uint8Array(84 + n * 50);
  const dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode(header.slice(0, 79)), 0);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const p = t * 9;
    const ax = positions[p], ay = positions[p + 1], az = positions[p + 2];
    const ux = positions[p + 3] - ax, uy = positions[p + 4] - ay, uz = positions[p + 5] - az;
    const vx = positions[p + 6] - ax, vy = positions[p + 7] - ay, vz = positions[p + 8] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const o = 84 + t * 50;
    dv.setFloat32(o, nx, true);
    dv.setFloat32(o + 4, ny, true);
    dv.setFloat32(o + 8, nz, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, positions[p + k], true);
  }
  return out;
}

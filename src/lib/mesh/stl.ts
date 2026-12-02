import type { ParseResult } from "./types";

/**
 * STL (binary and ASCII). Unitless by definition — Spoolroom assumes millimetres, the FDM
 * convention, and offers an explicit unit correction afterwards. Facet normals in the file
 * are ignored (often wrong); winding defines orientation.
 */
export class MeshParseError extends Error {
  /** What kind of problem this is (src/lib/diagnostics/processing.ts). */
  readonly category: "invalid-file" | "unsupported-format" | "too-large";
  constructor(message: string, category: "invalid-file" | "unsupported-format" | "too-large" = "invalid-file") {
    super(message);
    this.name = "MeshParseError";
    this.category = category;
  }
}

const enc = new TextDecoder("latin1");

/** Skips a UTF-8 byte-order mark (some Windows tools write one before "solid"). */
function textStart(bytes: Uint8Array) {
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
}

/**
 * Binary or ASCII, decided by the file's structure, never by the header text alone:
 *  1. an exact size match (84 + 50 × declared triangles) is binary — many binary exporters
 *     (SolidWorks, some Blender versions) start the 80-byte header with "solid";
 *  2. otherwise it's ASCII only if it is text that starts with "solid" (any case, after an
 *     optional BOM and whitespace) AND has ASCII facet/vertex structure near the start;
 *  3. anything else is treated as binary (with a declared/actual count mismatch reported).
 */
export function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 84) {
    const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + n * 50 === bytes.byteLength) return true;
  }
  return !looksLikeAsciiStl(bytes) && bytes.byteLength >= 84;
}

/**
 * Binary triangle data (IEEE floats plus a 16-bit attribute per triangle, usually 0) is never
 * almost entirely printable text; a text file is. Checks the bytes after the 84-byte header.
 */
function bodyIsText(bytes: Uint8Array): boolean {
  const body = bytes.subarray(84, Math.min(bytes.byteLength, 84 + 4096));
  if (body.length < 50) return false;
  let printable = 0;
  for (const b of body) if ((b >= 0x20 && b < 0x7f) || b === 0x09 || b === 0x0a || b === 0x0d) printable++;
  return printable / body.length > 0.97;
}

export function looksLikeAsciiStl(bytes: Uint8Array): boolean {
  const start = textStart(bytes);
  const head = enc.decode(bytes.subarray(start, Math.min(start + 65536, bytes.byteLength)));
  if (!/^\s*solid\b/i.test(head)) return false;
  // Text, not binary floats: no NUL bytes in the first kilobyte.
  if (bytes.subarray(start, Math.min(start + 1024, bytes.byteLength)).includes(0)) return false;
  return /\b(facet|vertex|endsolid)\b/i.test(head);
}

export function parseStl(bytes: Uint8Array, name: string): ParseResult {
  if (!isBinaryStl(bytes)) return parseAscii(bytes, name);
  const exact = 84 + new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) * 50 === bytes.byteLength;
  // Not an exact binary layout and not ASCII STL: only accept it as a (truncated or padded)
  // binary STL if its body is binary data, never by reading text as floats.
  if (!exact && bodyIsText(bytes)) throw new MeshParseError("This doesn't look like an STL file (neither binary nor ASCII STL).");
  return parseBinary(bytes, name);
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
  const text = enc.decode(bytes.subarray(textStart(bytes)));
  if (!/^\s*solid/i.test(text)) throw new MeshParseError("This doesn't look like an STL file (neither binary nor ASCII STL).");
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/gi;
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

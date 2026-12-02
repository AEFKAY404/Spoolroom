import { inflateSync } from "three/examples/jsm/libs/fflate.module.js";
import { MeshParseError } from "./stl";

/**
 * Minimal, defensive ZIP reader for 3MF packages (untrusted input). Reads the central
 * directory only, refuses ZIP64/encryption/unknown methods, unsafe paths, too many entries
 * and implausible compression ratios, inflates into a buffer of the *declared* size (so a
 * lying entry can never allocate more) and verifies each entry's CRC-32.
 */
export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxRatio: number;
}

export const ZIP_LIMITS: ZipLimits = {
  maxEntries: 2000,
  maxEntryBytes: 512 * 1048576,
  maxTotalBytes: 1024 * 1048576,
  maxRatio: 250,
};

export interface ZipEntry {
  name: string;
  method: number;
  compressed: number;
  size: number;
  crc: number;
  localOffset: number;
}

let CRC_TABLE: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function safePath(name: string): boolean {
  return name.length > 0 && name.length < 512 && !name.includes("\0") && !name.includes("\\") && !/^[a-zA-Z]:/.test(name) && !name.split("/").some((s) => s === "..");
}

export class ZipReader {
  readonly entries = new Map<string, ZipEntry>();
  private readBytes = 0;

  constructor(private readonly bytes: Uint8Array, private readonly limits: ZipLimits = ZIP_LIMITS) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new MeshParseError("This 3MF file isn't a valid ZIP package.");
    const count = dv.getUint16(eocd + 10, true);
    const cdSize = dv.getUint32(eocd + 12, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || cdOffset === 0xffffffff) throw new MeshParseError("ZIP64 3MF packages aren't supported.", "unsupported-format");
    if (count > limits.maxEntries) throw new MeshParseError(`This 3MF package has ${count} entries (limit ${limits.maxEntries}).`, "too-large");
    if (cdOffset + cdSize > bytes.length) throw new MeshParseError("This 3MF package is truncated.");
    let p = cdOffset;
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new MeshParseError("This 3MF package's directory is damaged.");
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const crc = dv.getUint32(p + 16, true);
      const compressed = dv.getUint32(p + 20, true);
      const size = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOffset = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (flags & 1) throw new MeshParseError("Encrypted 3MF packages aren't supported.", "unsupported-format");
      if (!safePath(name)) throw new MeshParseError("This 3MF package contains an unsafe file path.");
      if (name.endsWith("/")) continue;
      this.entries.set(name.replace(/^\/+/, "").toLowerCase(), { name, method, compressed, size, crc, localOffset });
    }
  }

  has(path: string) {
    return this.entries.has(path.replace(/^\/+/, "").toLowerCase());
  }

  /** Returns an entry's bytes, enforcing every limit. */
  read(path: string): Uint8Array {
    const e = this.entries.get(path.replace(/^\/+/, "").toLowerCase());
    if (!e) throw new MeshParseError(`The 3MF package is missing ${path}.`);
    if (e.size > this.limits.maxEntryBytes) throw new MeshParseError(`${e.name} is too large to open here (${Math.round(e.size / 1048576)} MB).`, "too-large");
    if (e.method === 8 && e.compressed > 0 && e.size / e.compressed > this.limits.maxRatio) throw new MeshParseError(`${e.name} has an implausible compression ratio — refusing to unpack it.`);
    if (this.readBytes + e.size > this.limits.maxTotalBytes) throw new MeshParseError("This 3MF package unpacks to more data than can be opened here.", "too-large");
    const dv = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    const lh = e.localOffset;
    if (lh + 30 > this.bytes.length || dv.getUint32(lh, true) !== 0x04034b50) throw new MeshParseError("This 3MF package is damaged.");
    const start = lh + 30 + dv.getUint16(lh + 26, true) + dv.getUint16(lh + 28, true);
    if (start + e.compressed > this.bytes.length) throw new MeshParseError("This 3MF package is truncated.");
    const raw = this.bytes.subarray(start, start + e.compressed);
    let out: Uint8Array;
    if (e.method === 0) out = raw.slice();
    else if (e.method === 8) out = inflateSync(raw, { out: new Uint8Array(e.size) });
    else throw new MeshParseError(`${e.name} uses an unsupported compression method.`, "unsupported-format");
    if (out.length !== e.size || crc32(out) !== e.crc) throw new MeshParseError(`${e.name} failed its integrity check (corrupt or tampered package).`);
    this.readBytes += e.size;
    return out;
  }
}

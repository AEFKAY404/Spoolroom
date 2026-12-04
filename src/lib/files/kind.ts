/**
 * What an opened file is, for the unified Studio importer: a 3D model goes to Prepare, G-code
 * to Preview. The extension proposes; the first bytes confirm (a renamed file is caught, and a
 * file the parsers can't read is reported instead of being routed blindly). The parsers still
 * do the full validation — this only decides where a file goes.
 */
import { GCODE_EXTENSIONS } from "@/lib/gcode";
import { ACCEPTED_EXTENSIONS } from "@/lib/mesh/import";

export type FileKind = "model" | "gcode";

const ext = (name: string) => {
  const n = name.toLowerCase();
  if ((GCODE_EXTENSIONS as readonly string[]).some((x) => n.endsWith(x))) return "gcode" as const;
  if (ACCEPTED_EXTENSIONS.some((x) => n.endsWith(x))) return "model" as const;
  return null;
};

/** Accept list for file pickers: only what the parsers support. */
export const STUDIO_ACCEPT = [...ACCEPTED_EXTENSIONS, ...GCODE_EXTENSIONS].join(",");

/** Bytes needed by sniff(): the file's first 4 KiB. */
export const SNIFF_BYTES = 4096;

function sniff(head: Uint8Array, size: number): "binary-stl" | "zip" | "gcode" | "ascii-model" | "binary" | "text" {
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "zip";
  if (size >= 84 && head.length >= 84) {
    const n = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(80, true);
    if (84 + n * 50 === size) return "binary-stl";
  }
  let control = 0;
  for (const b of head) if (b < 9 || (b > 13 && b < 32)) control++;
  if (head.length && control / head.length > 0.02) return "binary";
  const text = new TextDecoder("utf-8", { fatal: false }).decode(head);
  if (/^\s*solid[\s\S]*?\bfacet\b/.test(text) || /^\s*(v|vn|vt|f|o|g|mtllib|usemtl)\s/m.test(text) && !/^\s*[GM]\d+/m.test(text)) return "ascii-model";
  if (/^\s*(?:[GMT]\d+\b|;)/m.test(text)) return "gcode";
  return "text";
}

/** Classifies a file from its name, size and first bytes; null when it isn't something Studio opens. */
export function classify(name: string, size: number, head: Uint8Array): FileKind | null {
  const byName = ext(name);
  const s = sniff(head, size);
  if (byName === "gcode") return s === "gcode" || s === "text" ? "gcode" : null;
  if (byName === "model") {
    // A model extension holding G-code text is G-code; anything else is left to the mesh parsers.
    return s === "gcode" ? "gcode" : "model";
  }
  return null;
}

export async function fileKind(f: File): Promise<FileKind | null> {
  const head = new Uint8Array(await f.slice(0, SNIFF_BYTES).arrayBuffer());
  return classify(f.name, f.size, head);
}

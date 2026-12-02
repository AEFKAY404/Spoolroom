import { Sha256 } from "@/lib/hash/sha256";
import { analyzeMesh, decimateForDisplay, dropInvalid, recentre } from "./analysis";
import { parseObj } from "./obj";
import { MeshParseError, looksLikeAsciiStl, parseStl } from "./stl";
import { parse3mf } from "./threemf";
import type { MeshAnalysis, MeshFormat, ParseResult, SourceUnit, Vec3 } from "./types";

export { MeshParseError };

/** Mesh limits, separate from the toolpath budgets (src/studio/prepare/budget.ts). */
export interface MeshBudget {
  /** Triangles drawn per scene before a labelled simplified preview is used. */
  displayTriangles: number;
  /** Triangles kept at full resolution at all; larger files are refused (never silently simplified). */
  maxTriangles: number;
  /** Largest file accepted, bytes. */
  maxFileBytes: number;
}

export interface ImportedPart {
  name: string;
  format: MeshFormat;
  unit: SourceUnit;
  positions: Float32Array;
  preview: Float32Array | null;
  hull: Float32Array;
  sourceOffset: Vec3;
  analysis: MeshAnalysis;
  warnings: string[];
}

export interface ImportResult {
  fileName: string;
  sha256: string;
  format: MeshFormat;
  parts: ImportedPart[];
  warnings: string[];
  timings: { parseMs: number; analysisMs: number; totalMs: number };
}

export function detectFormat(fileName: string, bytes: Uint8Array): MeshFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (ext === "stl") return "stl";
  if (ext === "obj") return "obj";
  if (ext === "3mf") return "3mf";
  // Sniff when the extension is missing or odd.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "3mf";
  if (looksLikeAsciiStl(bytes)) return "stl";
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 256));
  if (/^\s*(#|v |o |g |mtllib)/m.test(head)) return "obj";
  if (bytes.byteLength >= 84 && 84 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true) * 50 === bytes.byteLength) return "stl";
  return null;
}

export const ACCEPTED_EXTENSIONS = [".stl", ".obj", ".3mf"];

export function importModel(bytes: Uint8Array, fileName: string, budget: MeshBudget, onPhase?: (phase: string) => void): ImportResult {
  const t0 = performance.now();
  if (bytes.byteLength === 0) throw new MeshParseError("That file is empty.");
  if (bytes.byteLength > budget.maxFileBytes) throw new MeshParseError(`That file is ${Math.round(bytes.byteLength / 1048576)} MB — larger than this device can open (${Math.round(budget.maxFileBytes / 1048576)} MB).`, "too-large");
  const format = detectFormat(fileName, bytes);
  if (!format) throw new MeshParseError("Unsupported file type. Open an STL, OBJ or 3MF model.", "unsupported-format");
  onPhase?.("hashing");
  const h = new Sha256();
  h.update(bytes);
  const sha256 = h.digestHex();
  onPhase?.("parsing");
  const base = fileName.replace(/\.[^.]+$/, "") || "Model";
  let parsed: ParseResult;
  if (format === "stl") parsed = parseStl(bytes, base);
  else if (format === "obj") parsed = parseObj(bytes, base);
  else parsed = parse3mf(bytes, base);
  const parseMs = performance.now() - t0;
  onPhase?.("analysing");
  const total = parsed.parts.reduce((s, p) => s + p.positions.length / 9, 0);
  if (total > budget.maxTriangles) {
    throw new MeshParseError(`This model has ${total.toLocaleString("en")} triangles — more than this device can hold at full detail (${budget.maxTriangles.toLocaleString("en")}). Simplify it in a mesh tool first; Spoolroom won't silently use a reduced copy.`, "too-large");
  }
  const a0 = performance.now();
  // Display budget is shared across the parts of this file in proportion to their size.
  const parts: ImportedPart[] = parsed.parts.map((part) => {
    const { positions, invalid } = dropInvalid(part.positions);
    if (positions.length < 9) throw new MeshParseError(`"${part.name}" has no valid triangles.`);
    const sourceOffset = recentre(positions);
    const { analysis, hull } = analyzeMesh(positions, invalid);
    const share = Math.max(Math.min(1000, budget.displayTriangles), Math.floor(budget.displayTriangles * (analysis.triangles / Math.max(total, 1))));
    const preview = analysis.triangles > share ? decimateForDisplay(positions, share) : null;
    const warnings: string[] = [];
    if (invalid) warnings.push(`${invalid.toLocaleString("en")} triangle(s) had invalid coordinates (NaN/∞) and were removed.`);
    if (analysis.openEdges) warnings.push(`Possibly not watertight: ${analysis.openEdges.toLocaleString("en")} open edge(s).`);
    if (analysis.nonManifoldEdges) warnings.push(`Possibly non-manifold: ${analysis.nonManifoldEdges.toLocaleString("en")} edge(s) shared by more than two faces.`);
    if (analysis.flippedEdges) warnings.push(`Inconsistent face orientation on ${analysis.flippedEdges.toLocaleString("en")} edge(s).`);
    if (analysis.inverted) warnings.push("The faces point inwards (inverted normals).");
    if (analysis.degenerateTriangles) warnings.push(`${analysis.degenerateTriangles.toLocaleString("en")} degenerate (zero-area) triangle(s).`);
    if (preview) warnings.push(`Drawn simplified (${(preview.length / 9).toLocaleString("en")} of ${analysis.triangles.toLocaleString("en")} triangles) to fit this device. Measurements, export and slicing use the full mesh.`);
    return { name: part.name, format, unit: part.unit, positions, preview, hull, sourceOffset, analysis, warnings };
  });
  const analysisMs = performance.now() - a0;
  return { fileName, sha256, format, parts, warnings: parsed.warnings, timings: { parseMs, analysisMs, totalMs: performance.now() - t0 } };
}

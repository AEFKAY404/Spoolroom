export { GcodeAnalyzer, analyzeText } from "./analyzer";
export { estimateMassMg, toStoredAnalysis } from "./estimate";
export type { StoredAnalysis, MassEstimate } from "./estimate";
export * from "./types";
export { massFromLength, parseDuration } from "./units";

export const GCODE_EXTENSIONS = [".gcode", ".gco", ".gc"] as const;

export function isGcodeFilename(name: string): boolean {
  const lower = name.toLowerCase();
  return GCODE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

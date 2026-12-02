import type { GcodeAnalysis } from "./types";

/**
 * The exact analysis metadata the browser submits (keys mirror the server allow-list in
 * private.analysis_from_json; units are part of the key names). Missing values are
 * omitted rather than invented.
 */
export interface SubmittedAnalysis {
  parser_version: string;
  method: GcodeAnalysis["method"];
  confidence: GcodeAnalysis["confidence"];
  slicer_name?: string;
  slicer_version?: string;
  filament_length_mm?: number;
  length_source?: "metadata" | "extrusion";
  filament_volume_mm3?: number;
  extrusion_length_mm?: number;
  reported_mass_g?: number;
  reported_diameter_mm?: number;
  reported_density_g_cm3?: number;
  estimated_duration_s?: number;
  material?: string;
  layer_height_mm?: number;
  layer_count?: number;
  nozzle_temp_c?: number;
  bed_temp_c?: number;
  nozzle_diameter_mm?: number;
  infill_percent?: number;
  supports?: string;
  dimensions_mm?: { x: number; y: number; z: number; source: "metadata" | "toolpath" };
  tool_count: number;
  requires_review: boolean;
  warnings: { code: string; severity: "info" | "warning" | "error"; message: string }[];
}

const within = (v: number | undefined, min: number, max: number) => (v !== undefined && Number.isFinite(v) && v >= min && v <= max ? v : undefined);
const clip = (s: string | undefined, n: number) => (s ? s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n) || undefined : undefined);

export function toSubmittedAnalysis(a: GcodeAnalysis): SubmittedAnalysis {
  const out: SubmittedAnalysis = {
    parser_version: a.parserVersion,
    method: a.method,
    confidence: a.confidence,
    slicer_name: clip(a.slicerName ?? (a.slicer === "unknown" ? undefined : a.slicer), 80),
    slicer_version: clip(a.slicerVersion, 40),
    filament_length_mm: within(a.filamentLengthMm, 0, 10_000_000),
    length_source: a.lengthSource,
    filament_volume_mm3: within(a.filamentVolumeMm3, 0, 100_000_000),
    extrusion_length_mm: within(a.extrusionLengthMm, 0, 10_000_000),
    reported_mass_g: within(a.reportedMassG, 0, 20_000),
    reported_diameter_mm: within(a.reportedDiameterMm, 1, 3.5),
    reported_density_g_cm3: within(a.reportedDensity, 0.5, 3),
    estimated_duration_s: within(a.durationS, 0, 2_592_000),
    material: clip(a.material, 40),
    layer_height_mm: within(a.layerHeightMm, 0.01, 2),
    layer_count: within(a.layerCount, 1, 100_000),
    nozzle_temp_c: within(a.nozzleTempC, 0, 500),
    bed_temp_c: within(a.bedTempC, 0, 200),
    nozzle_diameter_mm: within(a.nozzleDiameterMm, 0.1, 2),
    infill_percent: within(a.infillPercent, 0, 100),
    supports: clip(a.supports, 80),
    dimensions_mm:
      a.dimensionsMm && [a.dimensionsMm.x, a.dimensionsMm.y, a.dimensionsMm.z].every((v) => v >= 0 && v <= 2000) ? a.dimensionsMm : undefined,
    tool_count: Math.min(Math.max(a.toolCount, 1), 64),
    requires_review: a.requiresReview,
    warnings: a.warnings.slice(0, 50).map((w) => ({ code: w.code.slice(0, 40), severity: w.severity, message: w.message.slice(0, 300) })),
  };
  if (out.length_source && out.filament_length_mm === undefined) delete out.length_source;
  // If a claimed method lost its supporting value to range checks, fall back honestly.
  if (out.method === "metadata_mass" && out.reported_mass_g === undefined) out.method = out.filament_length_mm !== undefined ? "metadata_length" : "none";
  if (out.method === "metadata_length" && (out.filament_length_mm === undefined || out.length_source !== "metadata")) out.method = "none";
  for (const k of Object.keys(out) as (keyof SubmittedAnalysis)[]) if (out[k] === undefined) delete out[k];
  return out;
}

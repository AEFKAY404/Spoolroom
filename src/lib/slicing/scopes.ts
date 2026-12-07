/**
 * Setting scopes (v2.6, engine model contract 1 — docs/ENGINE_CONTRACT.md).
 *
 * Which Spoolroom settings may be overridden below the plate, and where. The lists hold only
 * settings whose native OrcaSlicer keys the engine applies at that scope (region settings for
 * parts, modifiers and height ranges; region + object settings for an object). The engine checks
 * every key again and rejects anything else; nothing machine- or material-wide is offered.
 *
 * Precedence, lowest first: plate settings < object < height range (inside its Z interval) <
 * part / modifier volume (inside the volume; overlapping modifiers: the later one wins).
 */
import type { PrintSettings } from "./settings/schema";

export const REGION_SETTINGS = [
  "infillDensity", "infillPattern", "wallLoops", "topLayers", "bottomLayers",
  "outerWallSpeed", "innerWallSpeed", "infillSpeed", "topSurfaceSpeed",
] as const satisfies readonly (keyof PrintSettings)[];

export const OBJECT_SETTINGS = [
  ...REGION_SETTINGS, "layerHeight", "supportEnabled", "supportThreshold", "seamPosition",
] as const satisfies readonly (keyof PrintSettings)[];

/** Height ranges: region settings and the layer height. */
export const RANGE_SETTINGS = [...REGION_SETTINGS, "layerHeight"] as const satisfies readonly (keyof PrintSettings)[];

export type RegionSetting = (typeof REGION_SETTINGS)[number];
export type ObjectSetting = (typeof OBJECT_SETTINGS)[number];
export type RangeSetting = (typeof RANGE_SETTINGS)[number];
export type Overrides<K extends keyof PrintSettings = ObjectSetting> = Partial<Pick<PrintSettings, K>>;

export interface HeightRange {
  /** Object Z (mm, 0 = the object's bottom), [min, max). */
  min: number;
  max: number;
  overrides: Overrides<RangeSetting>;
}

/** Native OrcaSlicer keys the engine applies per scope (what a diff may contain). */
export const NATIVE_REGION_KEYS = new Set([
  "sparse_infill_density", "sparse_infill_pattern", "wall_loops", "top_shell_layers", "bottom_shell_layers",
  "outer_wall_speed", "inner_wall_speed", "sparse_infill_speed", "top_surface_speed",
]);
export const NATIVE_OBJECT_KEYS = new Set([
  ...NATIVE_REGION_KEYS, "layer_height", "enable_support", "support_type", "support_threshold_angle", "seam_position",
]);
export const NATIVE_RANGE_KEYS = new Set([...NATIVE_REGION_KEYS, "layer_height"]);

export const scopeOf = { object: OBJECT_SETTINGS as readonly string[], region: REGION_SETTINGS as readonly string[], range: RANGE_SETTINGS as readonly string[] };

/** Only the allowed keys of `o`, for a scope (anything else is dropped by the caller's choice). */
export function pickScoped(o: Record<string, unknown> | undefined, scope: keyof typeof scopeOf): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!o) return out;
  for (const k of scopeOf[scope]) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

/** Height ranges must lie inside the object and not overlap (precedence stays unambiguous). */
export function rangeIssues(ranges: HeightRange[], height: number): string[] {
  const out: string[] = [];
  const sorted = [...ranges].sort((a, b) => a.min - b.min);
  sorted.forEach((r, i) => {
    if (!(Number.isFinite(r.min) && Number.isFinite(r.max)) || r.min < 0 || r.max <= r.min) out.push(`Range ${r.min}–${r.max} mm is empty or invalid.`);
    else if (r.min >= height) out.push(`Range ${r.min}–${r.max} mm starts above the object (${height.toFixed(2)} mm tall).`);
    if (i > 0 && r.min < sorted[i - 1].max - 1e-6) out.push(`Ranges ${sorted[i - 1].min}–${sorted[i - 1].max} and ${r.min}–${r.max} mm overlap.`);
  });
  return out;
}

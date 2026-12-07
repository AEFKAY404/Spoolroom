/**
 * Spoolroom settings from resolved upstream presets (docs/PRINTER_REGISTRY.md).
 *
 * For a catalog printer the upstream machine, process and filament presets are applied to the
 * engine as they are; Spoolroom then sends only the settings the user changed
 * (`catalogOverrides`). This module derives what the settings panel shows — the presets' own
 * values in Spoolroom's terms — and records where an upstream value has no exact equivalent
 * among Spoolroom's options (`foreign`): the profile's value stays in effect unless that setting
 * is changed.
 */
import type { MaterialType, PrintSettings, SettingId } from "@/lib/slicing/settings/schema";
import { SETTINGS_VERSION } from "@/lib/slicing/settings/schema";
import { deriveExtended } from "@/lib/slicing/settings/extended";

export type Config = Record<string, unknown>;

/** Bed surface → the filament temperature key the engine uses for it. */
export const BED_TEMP_KEY: Record<string, string> = {
  "Cool Plate": "cool_plate_temp", "Engineering Plate": "eng_plate_temp", "High Temp Plate": "hot_plate_temp",
  "Textured PEI Plate": "textured_plate_temp", "Textured Cool Plate": "textured_cool_plate_temp", "Supertack Plate": "supertack_plate_temp",
};

/** Keys that name a preset rather than configure the engine (removed before applying a file). */
export const METADATA_KEYS = new Set([
  "type", "name", "inherits", "from", "setting_id", "instantiation", "compatible_printers", "compatible_printers_condition",
  "renamed_from", "filament_id", "printer_model", "default_print_profile", "default_filament_profile", "printer_settings_id",
  "print_settings_id", "filament_settings_id", "version", "description",
]);

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
export const cfgNum = (v: unknown): number => {
  const x = first(v);
  const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" && x.trim() !== "nil" ? Number(x.trim().replace(/%$/, "")) : NaN;
  return Number.isFinite(n) ? n : NaN;
};
const cfgStr = (v: unknown) => String(first(v) ?? "").trim();
const isPct = (v: unknown) => /%\s*$/.test(cfgStr(v));
const r = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/** Resolves an inheritance chain (base first): later keys replace earlier ones; preset names are dropped. */
export function mergeChain(files: Config[]): Config {
  const out: Config = {};
  for (const f of files) for (const [k, v] of Object.entries(f)) if (!METADATA_KEYS.has(k)) out[k] = v;
  return out;
}

/**
 * Keys OrcaSlicer resets to its default when a profile gives them as a percentage (an obsolete
 * format: PrintConfig.cpp handle_legacy), with those defaults. The engine does the same.
 */
export const LEGACY_PERCENT_DEFAULTS: Record<string, number> = {
  initial_layer_print_height: 0.2, initial_layer_speed: 30, internal_solid_infill_speed: 100, top_surface_speed: 100,
  support_interface_speed: 80, outer_wall_speed: 60, support_object_xy_distance: 0.35,
};

/** Obsolete keys OrcaSlicer ignores when it loads a profile (PrintConfig.cpp handle_legacy). */
export const LEGACY_IGNORED = new Set([
  "acceleration", "scale", "rotate", "duplicate", "duplicate_grid", "bed_size", "print_center", "g0", "wipe_tower_per_color_wipe",
  "support_sharp_tails", "support_remove_small_overhangs", "support_with_sheath", "tree_support_collision_resolution", "tree_support_with_infill",
  "max_volumetric_speed", "max_print_speed", "support_closing_radius", "remove_freq_sweep", "remove_bed_leveling", "remove_extrusion_calibration",
  "support_transition_line_width", "support_transition_speed", "bed_temperature", "bed_temperature_initial_layer", "can_switch_nozzle_type",
  "can_add_auxiliary_fan", "extra_flush_volume", "spaghetti_detector", "adaptive_layer_height", "z_hop_type", "z_lift_type",
  "bed_temperature_difference", "long_retraction_when_cut", "retraction_distance_when_cut", "internal_bridge_support_thickness",
  "top_area_threshold", "reduce_wall_solid_infill", "filament_load_time", "filament_unload_time", "smooth_coefficient",
  "overhang_totally_speed", "silent_mode", "overhang_speed_classic", "filament_prime_volume",
]);

/**
 * A resolved preset as the engine reads it: obsolete percentages replaced by the defaults, a
 * negative ironing angle read as 0, the G-code resolution at least 0.001 mm, and ignored obsolete keys removed (handle_legacy).
 */
export function effectiveProcess(p: Config): Config {
  const out: Config = {};
  for (const [k, v] of Object.entries(p)) if (!LEGACY_IGNORED.has(k)) out[k] = v;
  for (const [k, d] of Object.entries(LEGACY_PERCENT_DEFAULTS)) if (/%\s*$/.test(String(out[k] ?? ""))) out[k] = String(d);
  if (/^\s*-/.test(String(out.ironing_angle ?? ""))) out.ironing_angle = "0";
  // PrintConfig normalize_fdm: the G-code resolution is at least 0.001 mm.
  if (out.resolution !== undefined && Number(out.resolution) < 0.001) out.resolution = "0.001";
  return out;
}

export interface Derived {
  settings: PrintSettings;
  /** Settings whose upstream value isn't one of Spoolroom's options: the note says what stays in effect. */
  foreign: Partial<Record<SettingId, string>>;
}

const INFILL: Record<string, PrintSettings["infillPattern"]> = { grid: "grid", line: "line", rectilinear: "rectilinear", zigzag: "rectilinear", gyroid: "gyroid", cubic: "cubic", honeycomb: "honeycomb", triangles: "triangles", crosshatch: "crosshatch", adaptivecubic: "adaptivecubic", lightning: "lightning", "3dhoneycomb": "3dhoneycomb", concentric: "concentric", "tri-hexagon": "tri-hexagon" };
const SEAM: Record<string, PrintSettings["seamPosition"]> = { aligned: "aligned", nearest: "nearest", back: "back", random: "random" };
const SUPPORT_PATTERN: Record<string, PrintSettings["supportPattern"]> = { default: "default", rectilinear: "rectilinear", "rectilinear-grid": "rectilinear-grid", honeycomb: "honeycomb", lightning: "lightning" };

/**
 * Settings as the presets define them. `machine`, `process` and `filament` are merged chains;
 * `bedType` is the surface whose temperatures apply.
 */
export function deriveSettings(machine: Config, rawProcess: Config, filament: Config, material: MaterialType, bedType: string): Derived {
  const foreign: Derived["foreign"] = {};
  const process = effectiveProcess(rawProcess);
  const nozzle = cfgNum(machine.nozzle_diameter) || 0.4;
  const n = (v: unknown, fallback: number) => {
    const x = cfgNum(v);
    return Number.isFinite(x) ? x : fallback;
  };
  // Widths: a number in mm, a percentage of the nozzle, or 0 for the engine's automatic width.
  const lineWidth0 = isPct(process.line_width) ? (nozzle * cfgNum(process.line_width)) / 100 : n(process.line_width, 0) || nozzle * 1.125;
  const width = (key: string, label: string): number => {
    const v = process[key];
    if (isPct(v)) return r((nozzle * cfgNum(v)) / 100, 3);
    const x = cfgNum(v);
    if (Number.isFinite(x) && x > 0) return r(x, 3);
    foreign[label as SettingId] = "The profile lets the engine choose this width automatically.";
    return r(lineWidth0, 3);
  };
  const bedKey = BED_TEMP_KEY[bedType] ?? "hot_plate_temp";
  // Filament retraction overrides the machine's unless it is "nil".
  const fr = (k: string, mk: string, fb: number) => {
    const f = cfgNum(filament[`filament_${k}`]);
    return Number.isFinite(f) ? f : n(machine[mk], fb);
  };

  const pattern = cfgStr(process.sparse_infill_pattern);
  const seam = cfgStr(process.seam_position);
  const sType = cfgStr(process.support_type);
  const sPattern = cfgStr(process.support_base_pattern);
  const brim = cfgStr(process.brim_type);
  const raft = n(process.raft_layers, 0);
  const skirt = n(process.skirt_loops, 0);
  let adhesion: PrintSettings["adhesion"] = raft > 0 ? "raft" : brim && brim !== "no_brim" && brim !== "auto_brim" ? "brim" : skirt > 0 ? "skirt" : "none";
  if (brim === "auto_brim") foreign.adhesion = `The profile uses an automatic brim${skirt > 0 ? ` with a ${skirt}-loop skirt` : ""}. It stays in effect unless you change bed adhesion.`;
  else if (raft === 0 && brim && brim !== "no_brim" && skirt > 0) foreign.adhesion = `The profile prints both a brim (${brim.replace(/_/g, " ")}) and a ${skirt}-loop skirt. They stay in effect unless you change bed adhesion.`;
  else if (brim && !["no_brim", "outer_only", "inner_only", "outer_and_inner", "brim_ears"].includes(brim) && raft === 0) foreign.adhesion = `The profile's brim is “${brim.replace(/_/g, " ")}”. It stays in effect unless you change bed adhesion.`;
  if (adhesion === "none" && skirt === 0 && brim === "auto_brim") adhesion = "none";

  // Tree brim off entirely (no automatic brim, width 0): Spoolroom's 0 means "engine chooses".
  if (["0", "false"].includes(cfgStr(process.tree_support_auto_brim)) && cfgNum(process.tree_support_brim_width) === 0) foreign.treeBrimWidth = "The profile turns the tree support brim off. It stays in effect unless you change the tree brim.";
  if (pattern && !INFILL[pattern]) foreign.infillPattern = `The profile uses the “${pattern}” infill pattern. It stays in effect unless you change the pattern.`;
  else if (pattern === "zigzag") foreign.infillPattern = "The profile uses the “zig-zag” infill pattern. It stays in effect unless you change the pattern.";
  if (seam && !SEAM[seam]) foreign.seamPosition = `The profile's seam position is “${seam}”. It stays in effect unless you change it.`;
  if (sPattern && !SUPPORT_PATTERN[sPattern]) foreign.supportPattern = `The profile's support pattern is “${sPattern}”. It stays in effect unless you change it.`;
  if (sType && !/^(normal|tree)\((auto|manual)\)$/.test(sType)) foreign.supportType = `The profile's support style is “${sType}”. It stays in effect unless you change it.`;

  const ext = deriveExtended(process, filament, machine);
  // A support style that isn't one of the chosen support type's (e.g. "snug" with tree supports) stays as the profile has it.
  const sStyle = cfgStr(process.support_style);
  const isTree = /^tree/.test(sType);
  if (sStyle && !(isTree ? ["default", "organic", "tree_slim", "tree_strong", "tree_hybrid"] : ["default", "grid", "snug"]).includes(sStyle))
    foreign[isTree ? "treeSupportStyle" : "normalSupportStyle"] = `The profile's support style is “${sStyle.replace(/_/g, " ")}”. It stays in effect unless you change it.`;
  const settings: PrintSettings = {
    version: SETTINGS_VERSION,
    materialType: material,
    nozzleTemp: n(filament.nozzle_temperature, 210),
    nozzleTempFirstLayer: n(filament.nozzle_temperature_initial_layer, n(filament.nozzle_temperature, 210)),
    bedTemp: n(filament[bedKey], 60),
    bedTempFirstLayer: n(filament[`${bedKey}_initial_layer`], n(filament[bedKey], 60)),
    flowRatio: n(filament.filament_flow_ratio, 1),
    maxVolumetricSpeed: n(filament.filament_max_volumetric_speed, 12),
    filamentDiameter: n(filament.filament_diameter, 1.75),
    density: n(filament.filament_density, 1.24),
    layerHeight: n(process.layer_height, 0.2),
    firstLayerHeight: n(process.initial_layer_print_height, n(process.layer_height, 0.2)),
    lineWidth: r(lineWidth0, 3),
    outerWallWidth: width("outer_wall_line_width", "outerWallWidth"),
    innerWallWidth: width("inner_wall_line_width", "innerWallWidth"),
    infillWidth: width("sparse_infill_line_width", "infillWidth"),
    topSurfaceWidth: width("top_surface_line_width", "topSurfaceWidth"),
    supportWidth: width("support_line_width", "supportWidth"),
    seamPosition: SEAM[seam] ?? "aligned",
    wallLoops: n(process.wall_loops, 2),
    topLayers: n(process.top_shell_layers, 4),
    bottomLayers: n(process.bottom_shell_layers, 3),
    topThickness: n(process.top_shell_thickness, 0),
    bottomThickness: n(process.bottom_shell_thickness, 0),
    infillDensity: n(process.sparse_infill_density, 15),
    infillPattern: INFILL[pattern] ?? "grid",
    infillOverlap: isPct(process.infill_wall_overlap) || Number.isFinite(cfgNum(process.infill_wall_overlap)) ? n(process.infill_wall_overlap, 15) : 15,
    outerWallSpeed: n(process.outer_wall_speed, 60),
    innerWallSpeed: n(process.inner_wall_speed, 80),
    infillSpeed: n(process.sparse_infill_speed, 100),
    topSurfaceSpeed: n(process.top_surface_speed, 60),
    firstLayerSpeed: n(process.initial_layer_speed, 30),
    travelSpeed: n(process.travel_speed, 150),
    supportSpeed: n(process.support_speed, 60),
    acceleration: n(process.default_acceleration, 0),
    supportEnabled: cfgStr(process.enable_support) === "1",
    supportType: sType.startsWith("tree") ? "tree" : "normal",
    supportBuildPlateOnly: cfgStr(process.support_on_build_plate_only) === "1",
    supportThreshold: n(process.support_threshold_angle, 30),
    supportPattern: SUPPORT_PATTERN[sPattern] ?? "default",
    supportSpacing: n(process.support_base_pattern_spacing, 2.5),
    supportInterfaceLayers: n(process.support_interface_top_layers, 2),
    supportZDistance: n(process.support_top_z_distance, 0.2),
    supportXYDistance: n(process.support_object_xy_distance, 0.35),
    supportPlacement: sType.includes("manual") ? "enforcers" : "everywhere",
    normalSupportStyle: (["default", "grid", "snug"] as const).find((x) => x === cfgStr(process.support_style)) ?? "default",
    treeSupportStyle: (["default", "organic", "tree_slim", "tree_strong", "tree_hybrid"] as const).find((x) => x === cfgStr(process.support_style)) ?? "default",
    supportInterfacePattern: (["auto", "rectilinear", "concentric", "rectilinear_interlaced", "grid"] as const).find((x) => x === cfgStr(process.support_interface_pattern)) ?? "auto",
    supportInterfaceSpacing: n(process.support_interface_spacing, 0.5),
    // OrcaSlicer's default when a profile doesn't set it is 0 (no bottom interface), not −1.
    supportBottomInterfaceLayers: n(process.support_interface_bottom_layers, 0),
    supportBottomZDistance: n(process.support_bottom_z_distance, 0.2),
    supportExpansion: n(process.support_expansion, 0),
    treeBranchAngle: n(process.tree_support_branch_angle, 40),
    treeBranchDistance: n(process.tree_support_branch_distance, 5),
    treeBranchDiameter: n(process.tree_support_branch_diameter, 5),
    treeDiameterGrowth: n(process.tree_support_branch_diameter_angle, 5),
    treeBrimWidth: ["0", "false"].includes(cfgStr(process.tree_support_auto_brim)) ? n(process.tree_support_brim_width, 3) : 0,
    adhesion,
    skirtLoops: Math.max(1, skirt || 1),
    skirtDistance: n(process.skirt_distance, 2),
    brimWidth: Math.max(1, n(process.brim_width, 5)),
    raftLayers: Math.max(1, raft || 1),
    fanMin: n(filament.fan_min_speed, 35),
    fanMax: n(filament.fan_max_speed, 100),
    noCoolingFirstLayers: n(filament.close_fan_the_first_x_layers, 1),
    overhangFan: n(filament.overhang_fan_speed, 100),
    retractionLength: fr("retraction_length", "retraction_length", 0.8),
    retractionSpeed: fr("retraction_speed", "retraction_speed", 30),
    zHop: fr("z_hop", "z_hop", 0),
    avoidCrossingWalls: cfgStr(process.reduce_crossing_wall) === "1",
    ...ext.values,
  };
  // The brim shape is part of bed adhesion above; an unknown one is reported there.
  if (brim && ["outer_only", "inner_only", "outer_and_inner", "brim_ears"].includes(brim)) settings.brimType = brim;
  delete ext.foreign.brimType;
  Object.assign(foreign, ext.foreign);
  return { settings, foreign };
}

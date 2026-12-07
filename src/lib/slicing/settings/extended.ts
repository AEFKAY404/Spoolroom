/**
 * Extended print settings (v2.2): native OrcaSlicer keys exposed in Custom, one table for the
 * schema, the SV06 defaults, catalog derivation and the engine mapping. Every key here was echoed
 * by the pinned engine in its G-code config block (tests/engine/config-effects.test.ts), and the
 * SV06 default is the value the engine already used for the reviewed SV06 profile, so its G-code
 * doesn't change. Values are sent as the engine spells them (enums) or with a unit suffix (%).
 *
 * Not here on purpose (docs/V2_CAPABILITY_MATRIX.md): arc fitting (needs arc-extent G-code checks
 * and firmware arc support), sequential printing (needs toolhead clearance checks), pressure
 * advance (firmware-specific commands; with the calibration suite).
 */
import type { PrintSettings, SectionId, Unit } from "./schema";

type Val = number | boolean | string;

export interface ExtSpec {
  id: keyof ExtendedSettings;
  /** Native OrcaSlicer key (null: a bridge session option, not echoed). */
  key: string;
  section: SectionId;
  label: string;
  description: string;
  type: "num" | "pct" | "bool" | "enum";
  unit?: Unit;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  options?: { value: string; label: string }[];
  /** The reviewed SV06's value (engine echo). */
  sv06: Val;
  /** Engine default (OrcaSlicer PrintConfig.cpp), for catalog presets that don't set the key. */
  fallback: Val;
  /** Where catalog presets carry the key. */
  from: "process" | "filament" | "machine";
  /** Filament preset key that overrides the machine's unless "nil" (sent alongside). */
  filamentKey?: string;
  activeWhen?: (s: PrintSettings) => boolean;
  inactiveReason?: string;
}

export interface ExtendedSettings {
  // Quality
  wallGenerator: string;
  seamGap: number;
  scarfSeam: string;
  onlyOneWallTop: boolean;
  detectThinWall: boolean;
  ironingType: string;
  ironingFlow: number;
  ironingSpacing: number;
  ironingSpeed: number;
  bridgeFlow: number;
  bridgeAngle: number;
  xyContourCompensation: number;
  xyHoleCompensation: number;
  elephantFootCompensation: number;
  resolution: number;
  adaptiveLayers: boolean;
  adaptiveQuality: number;
  // Strength
  topSurfacePattern: string;
  bottomSurfacePattern: string;
  internalSolidPattern: string;
  infillDirection: number;
  wallSequence: string;
  infillCombination: boolean;
  // Speed
  smallPerimeterSpeed: number;
  bridgeSpeed: number;
  gapFillSpeed: number;
  internalSolidSpeed: number;
  outerWallAccel: number;
  innerWallAccel: number;
  topSurfaceAccel: number;
  travelAccel: number;
  firstLayerAccel: number;
  // Adhesion
  brimType: string;
  brimObjectGap: number;
  skirtHeight: number;
  raftContactDistance: number;
  raftExpansion: number;
  // Cooling
  slowDownForCooling: boolean;
  minLayerTime: number;
  minPrintSpeed: number;
  fullFanSpeedLayer: number;
  // Extrusion and travel
  deretractionSpeed: number;
  zHopType: string;
  wipe: boolean;
  wipeDistance: number;
  retractOnLayerChange: boolean;
  reduceInfillRetraction: boolean;
  // Special modes
  spiralVase: boolean;
  fuzzySkin: string;
  fuzzySkinThickness: number;
  fuzzySkinPointDistance: number;
}

const SURFACE = [
  { value: "monotonic", label: "Monotonic" }, { value: "monotonicline", label: "Monotonic line" }, { value: "rectilinear", label: "Rectilinear" },
  { value: "alignedrectilinear", label: "Aligned rectilinear" }, { value: "concentric", label: "Concentric" }, { value: "hilbertcurve", label: "Hilbert curve" },
  { value: "archimedeanchords", label: "Archimedean chords" }, { value: "octagramspiral", label: "Octagram spiral" },
];
const ironing = (s: PrintSettings) => s.ironingType !== "no ironing";
const accel = (id: ExtSpec["id"], key: string, label: string, fallback: number): ExtSpec => ({
  id, key, section: "speed", label, description: "0 uses the general print acceleration. Limited to the printer's maximum.", type: "num", unit: "mm/s²", min: 0, max: 50000, step: 50, sv06: 0, fallback, from: "process",
});

export const EXTENDED: ExtSpec[] = [
  // ---- Quality
  { id: "wallGenerator", key: "wall_generator", section: "quality", label: "Wall generator", description: "Arachne varies line width to fill thin and tapered walls; classic keeps every wall line the same width.", type: "enum", options: [{ value: "arachne", label: "Arachne" }, { value: "classic", label: "Classic" }], sv06: "arachne", fallback: "arachne", from: "process" },
  { id: "seamGap", key: "seam_gap", section: "quality", label: "Seam gap", description: "Shortens each loop's end to hide the seam, as a share of the nozzle diameter.", type: "pct", unit: "%", min: 0, max: 100, step: 1, sv06: 10, fallback: 10, from: "process" },
  { id: "scarfSeam", key: "seam_slope_type", section: "quality", label: "Scarf seam", description: "Ramps the seam over a distance so it's less visible.", type: "enum", options: [{ value: "none", label: "Off" }, { value: "external", label: "Outer walls" }, { value: "all", label: "All walls" }], sv06: "none", fallback: "none", from: "process" },
  { id: "onlyOneWallTop", key: "only_one_wall_top", section: "quality", label: "One wall on top surfaces", description: "Uses a single wall on the topmost surfaces for a cleaner top.", type: "bool", sv06: false, fallback: false, from: "process" },
  { id: "detectThinWall", key: "detect_thin_wall", section: "quality", label: "Detect thin walls", description: "Prints walls too thin for two lines as one line instead of skipping them.", type: "bool", sv06: true, fallback: false, from: "process" },
  { id: "ironingType", key: "ironing_type", section: "quality", label: "Ironing", description: "A second, nearly dry pass that smooths top surfaces. Slower.", type: "enum", options: [{ value: "no ironing", label: "Off" }, { value: "top", label: "Top surfaces" }, { value: "topmost", label: "Topmost surface" }, { value: "solid", label: "All solid layers" }], sv06: "no ironing", fallback: "no ironing", from: "process" },
  { id: "ironingFlow", key: "ironing_flow", section: "quality", label: "Ironing flow", description: "Material used while ironing.", type: "pct", unit: "%", min: 1, max: 100, step: 1, sv06: 15, fallback: 10, from: "process", activeWhen: ironing, inactiveReason: "Ironing is off." },
  { id: "ironingSpacing", key: "ironing_spacing", section: "quality", label: "Ironing spacing", description: "Distance between ironing lines.", type: "num", unit: "mm", min: 0.05, max: 1, step: 0.01, sv06: 0.25, fallback: 0.1, from: "process", activeWhen: ironing, inactiveReason: "Ironing is off." },
  { id: "ironingSpeed", key: "ironing_speed", section: "quality", label: "Ironing speed", description: "", type: "num", unit: "mm/s", min: 5, max: 300, step: 1, sv06: 15, fallback: 20, from: "process", activeWhen: ironing, inactiveReason: "Ironing is off." },
  { id: "bridgeFlow", key: "bridge_flow", section: "quality", label: "Bridge flow", description: "Material on bridges, as a ratio. Less sags less but can gap.", type: "num", unit: "×", min: 0.5, max: 1.5, step: 0.01, sv06: 0.85, fallback: 1, from: "process" },
  { id: "bridgeAngle", key: "bridge_angle", section: "quality", label: "Bridge angle", description: "Direction of bridge lines. 0 lets the engine choose the shortest span.", type: "num", unit: "°", min: 0, max: 359, step: 1, integer: true, sv06: 0, fallback: 0, from: "process" },
  { id: "xyContourCompensation", key: "xy_contour_compensation", section: "quality", label: "Outer contour compensation", description: "Grows (+) or shrinks (−) the outside of each layer to correct dimensions.", type: "num", unit: "mm", min: -1, max: 1, step: 0.01, sv06: 0, fallback: 0, from: "process" },
  { id: "xyHoleCompensation", key: "xy_hole_compensation", section: "quality", label: "Hole compensation", description: "Grows (+) or shrinks (−) holes to correct their size.", type: "num", unit: "mm", min: -1, max: 1, step: 0.01, sv06: 0, fallback: 0, from: "process" },
  { id: "elephantFootCompensation", key: "elefant_foot_compensation", section: "quality", label: "Elephant-foot compensation", description: "Shrinks the first layer to offset its squish.", type: "num", unit: "mm", min: 0, max: 1, step: 0.01, sv06: 0.1, fallback: 0, from: "process" },
  { id: "resolution", key: "resolution", section: "quality", label: "Slicing resolution", description: "Detail smaller than this is simplified away. Higher is faster but coarser.", type: "num", unit: "mm", min: 0.001, max: 0.1, step: 0.001, sv06: 0.012, fallback: 0.01, from: "process" },
  { id: "adaptiveLayers", key: "adaptive_layer_height", section: "quality", label: "Variable layer height (automatic)", description: "Thinner layers where the surface curves, thicker where it's steep, within the printer's layer limits.", type: "bool", sv06: false, fallback: false, from: "process" },
  { id: "adaptiveQuality", key: "adaptive_layer_height_quality", section: "quality", label: "Variable layers: detail vs speed", description: "0 favours detail (thinner layers), 1 favours speed (thicker layers).", type: "num", unit: "", min: 0, max: 1, step: 0.05, sv06: 0.5, fallback: 0.5, from: "process", activeWhen: (s) => s.adaptiveLayers, inactiveReason: "Variable layer height is off." },
  // ---- Strength
  { id: "topSurfacePattern", key: "top_surface_pattern", section: "strength", label: "Top surface pattern", description: "", type: "enum", options: SURFACE, sv06: "monotonic", fallback: "monotonicline", from: "process" },
  { id: "bottomSurfacePattern", key: "bottom_surface_pattern", section: "strength", label: "Bottom surface pattern", description: "", type: "enum", options: SURFACE, sv06: "monotonic", fallback: "monotonic", from: "process" },
  { id: "internalSolidPattern", key: "internal_solid_infill_pattern", section: "strength", label: "Internal solid pattern", description: "Pattern of solid layers inside the model.", type: "enum", options: SURFACE.slice(0, 5), sv06: "monotonic", fallback: "monotonic", from: "process" },
  { id: "infillDirection", key: "infill_direction", section: "strength", label: "Infill direction", description: "Angle of the sparse infill lines.", type: "num", unit: "°", min: 0, max: 359, step: 1, integer: true, sv06: 45, fallback: 45, from: "process" },
  { id: "wallSequence", key: "wall_sequence", section: "strength", label: "Wall order", description: "Outer first gives more accurate outer dimensions; inner first gives better overhangs.", type: "enum", options: [{ value: "inner wall/outer wall", label: "Inner, then outer" }, { value: "outer wall/inner wall", label: "Outer, then inner" }, { value: "inner-outer-inner wall", label: "Inner, outer, inner" }], sv06: "inner wall/outer wall", fallback: "inner wall/outer wall", from: "process" },
  { id: "infillCombination", key: "infill_combination", section: "strength", label: "Combine infill", description: "Prints sparse infill every few layers at a thicker height, where the nozzle allows.", type: "bool", sv06: false, fallback: false, from: "process" },
  // ---- Speed
  { id: "smallPerimeterSpeed", key: "small_perimeter_speed", section: "speed", label: "Small perimeters", description: "Speed of small loops (holes, thin features), as a share of the outer wall speed.", type: "pct", unit: "%", min: 10, max: 100, step: 1, sv06: 50, fallback: 50, from: "process" },
  { id: "bridgeSpeed", key: "bridge_speed", section: "speed", label: "Bridges", description: "", type: "num", unit: "mm/s", min: 5, max: 500, step: 1, sv06: 25, fallback: 25, from: "process" },
  { id: "gapFillSpeed", key: "gap_infill_speed", section: "speed", label: "Gap fill", description: "", type: "num", unit: "mm/s", min: 5, max: 500, step: 1, sv06: 30, fallback: 30, from: "process" },
  { id: "internalSolidSpeed", key: "internal_solid_infill_speed", section: "speed", label: "Internal solid infill", description: "", type: "num", unit: "mm/s", min: 5, max: 1000, step: 1, sv06: 40, fallback: 100, from: "process" },
  accel("outerWallAccel", "outer_wall_acceleration", "Outer wall acceleration", 500),
  accel("innerWallAccel", "inner_wall_acceleration", "Inner wall acceleration", 10000),
  accel("topSurfaceAccel", "top_surface_acceleration", "Top surface acceleration", 500),
  accel("travelAccel", "travel_acceleration", "Travel acceleration", 10000),
  accel("firstLayerAccel", "initial_layer_acceleration", "First layer acceleration", 300),
  // ---- Adhesion
  { id: "brimType", key: "brim_type", section: "adhesion", label: "Brim type", description: "Where the brim goes; mouse ears add small pads at sharp corners only.", type: "enum", options: [{ value: "outer_only", label: "Outside" }, { value: "inner_only", label: "Inside holes" }, { value: "outer_and_inner", label: "Both" }, { value: "brim_ears", label: "Mouse ears" }], sv06: "outer_only", fallback: "outer_only", from: "process", activeWhen: (s) => s.adhesion === "brim", inactiveReason: "Only with a brim." },
  { id: "brimObjectGap", key: "brim_object_gap", section: "adhesion", label: "Brim gap", description: "Gap between brim and model: easier to remove.", type: "num", unit: "mm", min: 0, max: 2, step: 0.05, sv06: 0, fallback: 0, from: "process", activeWhen: (s) => s.adhesion === "brim", inactiveReason: "Only with a brim." },
  { id: "skirtHeight", key: "skirt_height", section: "adhesion", label: "Skirt height", description: "", type: "num", unit: "layers", min: 1, max: 20, step: 1, integer: true, sv06: 2, fallback: 1, from: "process", activeWhen: (s) => s.adhesion === "skirt", inactiveReason: "Only with a skirt." },
  { id: "raftContactDistance", key: "raft_contact_distance", section: "adhesion", label: "Raft gap", description: "Vertical gap between raft and model.", type: "num", unit: "mm", min: 0, max: 1, step: 0.01, sv06: 0.1, fallback: 0.1, from: "process", activeWhen: (s) => s.adhesion === "raft", inactiveReason: "Only with a raft." },
  { id: "raftExpansion", key: "raft_expansion", section: "adhesion", label: "Raft expansion", description: "How far the raft reaches beyond the model.", type: "num", unit: "mm", min: 0, max: 10, step: 0.1, sv06: 1.5, fallback: 1.5, from: "process", activeWhen: (s) => s.adhesion === "raft", inactiveReason: "Only with a raft." },
  // ---- Cooling
  { id: "slowDownForCooling", key: "slow_down_for_layer_cooling", section: "cooling", label: "Slow down small layers", description: "Prints small layers slower so each has time to cool.", type: "bool", sv06: true, fallback: true, from: "filament" },
  { id: "minLayerTime", key: "slow_down_layer_time", section: "cooling", label: "Minimum layer time", description: "", type: "num", unit: "s", min: 0, max: 60, step: 1, sv06: 4, fallback: 5, from: "filament", activeWhen: (s) => s.slowDownForCooling, inactiveReason: "Slowing down is off." },
  { id: "minPrintSpeed", key: "slow_down_min_speed", section: "cooling", label: "Slowest print speed", description: "Never slows below this to meet the layer time.", type: "num", unit: "mm/s", min: 1, max: 100, step: 1, sv06: 10, fallback: 10, from: "filament", activeWhen: (s) => s.slowDownForCooling, inactiveReason: "Slowing down is off." },
  { id: "fullFanSpeedLayer", key: "full_fan_speed_layer", section: "cooling", label: "Full fan from layer", description: "The fan ramps up to full speed by this layer. 0: right after the no-cooling layers.", type: "num", unit: "layers", min: 0, max: 50, step: 1, integer: true, sv06: 0, fallback: 0, from: "filament" },
  // ---- Extrusion and travel (Advanced)
  { id: "deretractionSpeed", key: "deretraction_speed", section: "advanced", label: "Deretraction speed", description: "Speed of pushing the filament back after a retraction. 0: the retraction speed.", type: "num", unit: "mm/s", min: 0, max: 150, step: 1, sv06: 0, fallback: 0, from: "machine", filamentKey: "filament_deretraction_speed" },
  { id: "zHopType", key: "z_hop_types", section: "advanced", label: "Z hop type", description: "How the nozzle lifts for travel when Z hop is on.", type: "enum", options: [{ value: "Normal Lift", label: "Straight" }, { value: "Slope Lift", label: "Slope" }, { value: "Spiral Lift", label: "Spiral" }, { value: "Auto Lift", label: "Automatic" }], sv06: "Normal Lift", fallback: "Slope Lift", from: "machine", filamentKey: "filament_z_hop_types", activeWhen: (s) => s.zHop > 0, inactiveReason: "Z hop is 0." },
  { id: "wipe", key: "wipe", section: "advanced", label: "Wipe while retracting", description: "Moves the nozzle along the last line while retracting, to reduce blobs.", type: "bool", sv06: true, fallback: false, from: "machine", filamentKey: "filament_wipe" },
  { id: "wipeDistance", key: "wipe_distance", section: "advanced", label: "Wipe distance", description: "", type: "num", unit: "mm", min: 0, max: 10, step: 0.1, sv06: 1, fallback: 1, from: "machine", filamentKey: "filament_wipe_distance", activeWhen: (s) => s.wipe, inactiveReason: "Wipe is off." },
  { id: "retractOnLayerChange", key: "retract_when_changing_layer", section: "advanced", label: "Retract on layer change", description: "", type: "bool", sv06: true, fallback: false, from: "machine", filamentKey: "filament_retract_when_changing_layer" },
  { id: "reduceInfillRetraction", key: "reduce_infill_retraction", section: "advanced", label: "Fewer retractions over infill", description: "Skips retracting when travel stays over infill, where strings don't show.", type: "bool", sv06: true, fallback: false, from: "process" },
  // ---- Special modes
  { id: "spiralVase", key: "spiral_mode", section: "special", label: "Spiral vase", description: "One continuous outer wall rising in a spiral: no seam, no infill, no top. Single-wall vases and lamps.", type: "bool", sv06: false, fallback: false, from: "process" },
  { id: "fuzzySkin", key: "fuzzy_skin", section: "special", label: "Fuzzy skin", description: "Jitters the outer wall for a textured, grippy surface.", type: "enum", options: [{ value: "disabled_fuzzy", label: "Off" }, { value: "external", label: "Outer walls" }, { value: "all", label: "All walls" }, { value: "allwalls", label: "All walls and holes" }], sv06: "disabled_fuzzy", fallback: "disabled_fuzzy", from: "process" },
  { id: "fuzzySkinThickness", key: "fuzzy_skin_thickness", section: "special", label: "Fuzzy skin thickness", description: "", type: "num", unit: "mm", min: 0.05, max: 1, step: 0.01, sv06: 0.2, fallback: 0.2, from: "process", activeWhen: (s) => s.fuzzySkin !== "disabled_fuzzy", inactiveReason: "Fuzzy skin is off." },
  { id: "fuzzySkinPointDistance", key: "fuzzy_skin_point_distance", section: "special", label: "Fuzzy skin point distance", description: "", type: "num", unit: "mm", min: 0.1, max: 2, step: 0.05, sv06: 0.3, fallback: 0.3, from: "process", activeWhen: (s) => s.fuzzySkin !== "disabled_fuzzy", inactiveReason: "Fuzzy skin is off." },
];

/** Bridge session options (adaptive layers): applied by OrcaWasm, not echoed in the config block. */
export const NOT_ECHOED = new Set(["adaptive_layer_height", "adaptive_layer_height_quality"]);

const num = (v: number) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`Refusing to send a non-finite setting value (${String(v)}) to the engine.`);
  return String(Math.round(v * 10000) / 10000);
};
/** One setting in the engine's spelling. */
export function nativeValue(spec: ExtSpec, v: Val): string {
  if (spec.type === "bool") return v ? "1" : "0";
  if (spec.type === "pct") return `${num(v as number)}%`;
  if (spec.type === "num") return num(v as number);
  return String(v);
}
/** Native keys for one setting: the key, and the filament override that would otherwise win. */
export function nativeKeys(spec: ExtSpec, v: Val, value = nativeValue(spec, v)): Record<string, string> {
  return spec.filamentKey ? { [spec.key]: value, [spec.filamentKey]: value } : { [spec.key]: value };
}
export const SV06_EXTENDED = Object.fromEntries(EXTENDED.map((x) => [x.id, x.sv06])) as unknown as ExtendedSettings;

/** Reads a catalog preset's value (strings, arrays of strings) as the setting's type. */
export function deriveExtended(process: Record<string, unknown>, filament: Record<string, unknown>, machine: Record<string, unknown>): { values: ExtendedSettings; foreign: Partial<Record<keyof ExtendedSettings, string>> } {
  const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const values = {} as Record<string, Val>;
  const foreign: Partial<Record<keyof ExtendedSettings, string>> = {};
  for (const x of EXTENDED) {
    const over = x.filamentKey ? first(filament[x.filamentKey]) : undefined;
    const raw = over !== undefined && over !== null && String(over).trim() !== "nil" && String(over).trim() !== "" ? over : first((x.from === "filament" ? filament : x.from === "machine" ? machine : process)[x.key]);
    let v: Val = x.fallback;
    if (raw !== undefined && raw !== null && raw !== "") {
      const str = String(raw).trim();
      if (x.type === "bool") v = str === "1" || str === "true";
      else if (x.type === "num" || x.type === "pct") {
        const nv = Number(str.replace(/%$/, ""));
        // OrcaSlicer reads a plain number written with "%" (e.g. bridge_speed "50%") as that number.
        if (Number.isFinite(nv)) v = nv;
      } else if (x.options?.some((o) => o.value === str)) v = str;
      else foreign[x.id] = `The profile's ${x.label.toLowerCase()} is “${str}”. It stays in effect unless you change it.`;
    }
    values[x.id] = v;
  }
  return { values: values as unknown as ExtendedSettings, foreign };
}

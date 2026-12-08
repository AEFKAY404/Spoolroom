import { Matrix4 } from "three";
/**
 * OrcaWasm adapter: engine-neutral settings → native OrcaSlicer settings, and the plate →
 * one-slicer-api 0.7.0 project manifest. Pure functions: used by the slicing worker and by the
 * Node engine tests (tests/engine), which check that every key here is applied by the engine
 * (echoed in the G-code's config block) and that representative changes alter the output.
 *
 * Only keys listed here are ever sent. OrcaWasm silently ignores unknown keys, so nothing
 * user-supplied is passed through as a key.
 */
import { BED_TEMP_KEY } from "@/lib/printers/registry/derive";
import { MATERIAL_PRESETS, type CatalogSlicing, type SlicingPrinterProfile } from "../../settings/presets";
import type { PrintSettings, SettingId } from "../../settings/schema";
import type { SettingsSupport } from "../../settings/validate";
import type { SliceObject } from "../../contract";
import { ORCAWASM } from "./manifest";
import { NATIVE_OBJECT_KEYS, NATIVE_RANGE_KEYS, NATIVE_REGION_KEYS, scopeOf } from "../../scopes";
import { EXTENDED, nativeKeys } from "../../settings/extended";

/** Extended keys handled with an existing setting (brim shape, deretraction) or as a session option (adaptive layers). */
const SPECIAL = new Set(["brimType", "deretractionSpeed", "adaptiveLayers", "adaptiveQuality"]);
const EXT_PLAIN = EXTENDED.filter((x) => !SPECIAL.has(x.id));
const extendedNative = (s: PrintSettings) => Object.assign({}, ...EXT_PLAIN.map((x) => nativeKeys(x, s[x.id]))) as Record<string, string>;
/** Automatic variable layer height (bridge session options); always sent so what's shown is what's applied. */
const adaptive = (s: PrintSettings) => ({ adaptive_layer_height: b(s.adaptiveLayers), adaptive_layer_height_quality: n(s.adaptiveQuality) });
const brimTypeOf = (s: PrintSettings) => (s.adhesion === "brim" ? s.brimType : "no_brim");
const deretraction = (s: PrintSettings) => n(s.deretractionSpeed > 0 ? s.deretractionSpeed : s.retractionSpeed);

/** Numbers only ever leave as finite decimals: OrcaWasm accepts "NaN" silently (seen in testing). */
const n = (v: number) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`Refusing to send a non-finite setting value (${String(v)}) to the engine.`);
  return String(Math.round(v * 10000) / 10000);
};
const b = (v: boolean) => (v ? "1" : "0");

/** Settings this adapter maps (all of them for now), and accepted enum values. */
export const ORCA_SETTINGS_SUPPORT: SettingsSupport = {
  supported: [
    "materialType", "nozzleTemp", "nozzleTempFirstLayer", "bedTemp", "bedTempFirstLayer", "flowRatio", "maxVolumetricSpeed", "filamentDiameter", "density",
    "layerHeight", "firstLayerHeight", "lineWidth", "outerWallWidth", "innerWallWidth", "infillWidth", "topSurfaceWidth", "supportWidth", "seamPosition",
    "wallLoops", "topLayers", "bottomLayers", "topThickness", "bottomThickness", "infillDensity", "infillPattern", "infillOverlap",
    "outerWallSpeed", "innerWallSpeed", "infillSpeed", "topSurfaceSpeed", "firstLayerSpeed", "travelSpeed", "supportSpeed", "acceleration",
    "supportEnabled", "supportType", "supportBuildPlateOnly", "supportThreshold", "supportPattern", "supportSpacing", "supportInterfaceLayers", "supportZDistance", "supportXYDistance",
    "supportPlacement", "normalSupportStyle", "treeSupportStyle", "supportInterfacePattern", "supportInterfaceSpacing", "supportBottomInterfaceLayers", "supportBottomZDistance",
    "supportExpansion", "treeBranchAngle", "treeBranchDistance", "treeBranchDiameter", "treeDiameterGrowth", "treeBrimWidth",
    "adhesion", "skirtLoops", "skirtDistance", "brimWidth", "raftLayers",
    "fanMin", "fanMax", "noCoolingFirstLayers", "overhangFan",
    "retractionLength", "retractionSpeed", "zHop", "avoidCrossingWalls",
    ...EXTENDED.map((x) => x.id),
  ] satisfies SettingId[],
  options: {
    infillPattern: ["grid", "line", "rectilinear", "gyroid", "cubic", "honeycomb", "triangles", "crosshatch", "adaptivecubic", "lightning", "3dhoneycomb", "concentric", "tri-hexagon"],
    seamPosition: ["aligned", "nearest", "back", "random"],
    supportType: ["normal", "tree"],
    supportPattern: ["default", "rectilinear", "rectilinear-grid", "honeycomb", "lightning"],
    supportPlacement: ["everywhere", "enforcers"],
    normalSupportStyle: ["default", "grid", "snug"],
    treeSupportStyle: ["default", "organic", "tree_slim", "tree_strong", "tree_hybrid"],
    supportInterfacePattern: ["auto", "rectilinear", "concentric", "rectilinear_interlaced", "grid"],
    adhesion: ["none", "skirt", "brim", "raft"],
    materialType: ["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA", "PA", "PC"],
  },
};

/** OrcaSlicer's support_type: style × where (manual = only inside enforcer volumes). */
const supportTypeOf = (s: PrintSettings) => `${s.supportType === "tree" ? "tree" : "normal"}(${s.supportPlacement === "enforcers" ? "manual" : "auto"})`;
const supportV21 = (s: PrintSettings) => ({
  support_style: s.supportType === "tree" ? s.treeSupportStyle : s.normalSupportStyle,
  support_interface_pattern: s.supportInterfacePattern,
  support_interface_spacing: n(s.supportInterfaceSpacing),
  support_interface_bottom_layers: n(s.supportBottomInterfaceLayers),
  support_bottom_z_distance: n(s.supportBottomZDistance),
  support_expansion: n(s.supportExpansion),
  tree_support_branch_angle: n(s.treeBranchAngle),
  tree_support_branch_distance: n(s.treeBranchDistance),
  tree_support_branch_diameter: n(s.treeBranchDiameter),
  tree_support_branch_diameter_angle: n(s.treeDiameterGrowth),
  tree_support_auto_brim: b(s.treeBrimWidth <= 0),
  tree_support_brim_width: n(Math.max(0, s.treeBrimWidth) || 3),
});

/** The bed surface whose temperature keys carry the bed temperatures (only the active one is used). */
export const ORCA_BED_TYPE = "Textured PEI Plate";

/**
 * Native settings for one slice, applied on top of the upstream profile chains. Every
 * user-visible setting is written explicitly so the value shown is the value used.
 */
export function toOrcaSettings(s: PrintSettings, printer: SlicingPrinterProfile): Record<string, string> {
  return printer.catalog ? catalogSettings(s, printer.catalog) : reviewedSettings(s, printer);
}

/** The reviewed SV06 profile: every setting written explicitly (unchanged since v1.2). */
function reviewedSettings(s: PrintSettings, printer: SlicingPrinterProfile): Record<string, string> {
  const adhesion = s.adhesion;
  return {
    // Engine-level corrections (docs/SLICER_ARCHITECTURE.md): the SV06 start G-code uses
    // relative extrusion (M83), which OrcaWasm's bridge doesn't default to; adaptive layer
    // height is on in the upstream process: it's the user's choice (off by default).
    use_relative_e_distances: "1",
    ...adaptive(s),
    // Filament
    nozzle_temperature: n(s.nozzleTemp),
    nozzle_temperature_initial_layer: n(s.nozzleTempFirstLayer),
    curr_bed_type: ORCA_BED_TYPE,
    textured_plate_temp: n(s.bedTemp),
    textured_plate_temp_initial_layer: n(s.bedTempFirstLayer),
    filament_flow_ratio: n(s.flowRatio),
    filament_max_volumetric_speed: n(s.maxVolumetricSpeed),
    filament_diameter: n(s.filamentDiameter),
    filament_density: n(s.density),
    filament_type: MATERIAL_PRESETS[s.materialType].engineBase ?? s.materialType,
    // Quality
    layer_height: n(s.layerHeight),
    initial_layer_print_height: n(s.firstLayerHeight),
    line_width: n(s.lineWidth),
    initial_layer_line_width: n(s.lineWidth),
    outer_wall_line_width: n(s.outerWallWidth),
    inner_wall_line_width: n(s.innerWallWidth),
    sparse_infill_line_width: n(s.infillWidth),
    top_surface_line_width: n(s.topSurfaceWidth),
    support_line_width: n(s.supportWidth),
    seam_position: s.seamPosition,
    // Strength
    wall_loops: n(s.wallLoops),
    top_shell_layers: n(s.topLayers),
    bottom_shell_layers: n(s.bottomLayers),
    top_shell_thickness: n(s.topThickness),
    bottom_shell_thickness: n(s.bottomThickness),
    sparse_infill_density: `${n(s.infillDensity)}%`,
    sparse_infill_pattern: s.infillPattern,
    infill_wall_overlap: `${n(s.infillOverlap)}%`,
    // Speed
    outer_wall_speed: n(s.outerWallSpeed),
    inner_wall_speed: n(s.innerWallSpeed),
    sparse_infill_speed: n(s.infillSpeed),
    top_surface_speed: n(s.topSurfaceSpeed),
    initial_layer_speed: n(s.firstLayerSpeed),
    initial_layer_infill_speed: n(s.firstLayerSpeed),
    travel_speed: n(s.travelSpeed),
    support_speed: n(s.supportSpeed),
    default_acceleration: n(s.acceleration),
    // Supports
    enable_support: b(s.supportEnabled),
    support_type: supportTypeOf(s),
    ...supportV21(s),
    support_on_build_plate_only: b(s.supportBuildPlateOnly),
    support_threshold_angle: n(s.supportThreshold),
    support_base_pattern: s.supportPattern,
    support_base_pattern_spacing: n(s.supportSpacing),
    support_interface_top_layers: n(s.supportInterfaceLayers),
    support_top_z_distance: n(s.supportZDistance),
    support_object_xy_distance: n(s.supportXYDistance),
    // Adhesion (one of; "none" turns everything off)
    skirt_loops: adhesion === "skirt" ? n(s.skirtLoops) : "0",
    skirt_distance: n(s.skirtDistance),
    brim_type: brimTypeOf(s),
    brim_width: n(s.brimWidth),
    raft_layers: adhesion === "raft" ? n(s.raftLayers) : "0",
    // Cooling
    fan_min_speed: n(s.fanMin),
    fan_max_speed: n(s.fanMax),
    close_fan_the_first_x_layers: n(s.noCoolingFirstLayers),
    overhang_fan_speed: n(s.overhangFan),
    // Advanced
    retraction_length: n(s.retractionLength),
    retraction_speed: n(s.retractionSpeed),
    deretraction_speed: deretraction(s),
    z_hop: n(s.zHop),
    reduce_crossing_wall: b(s.avoidCrossingWalls),
    // Extended settings (v2.2); the SV06 defaults are the values the engine already used.
    ...extendedNative(s),
    // Printer facts that must agree with the profile (checked by the engine tests).
    printable_height: n(printer.maxZ),
    nozzle_diameter: n(printer.nozzleMm),
  };
}

/**
 * Native keys per group of Spoolroom settings, for catalog printers. A group's keys are sent
 * when any of its settings differs from the presets' value (or touches a profile value that
 * Spoolroom can't represent); otherwise the upstream presets stay exactly as they are.
 */
const CATALOG_GROUPS: { fields: SettingId[]; keys: (s: PrintSettings, c: CatalogSlicing) => Record<string, string>; always?: boolean }[] = [
  { fields: ["nozzleTemp"], keys: (s) => ({ nozzle_temperature: n(s.nozzleTemp) }) },
  { fields: ["nozzleTempFirstLayer"], keys: (s) => ({ nozzle_temperature_initial_layer: n(s.nozzleTempFirstLayer) }) },
  { fields: ["bedTemp"], keys: (s, c) => ({ [BED_TEMP_KEY[c.bedType]]: n(s.bedTemp) }) },
  { fields: ["bedTempFirstLayer"], keys: (s, c) => ({ [`${BED_TEMP_KEY[c.bedType]}_initial_layer`]: n(s.bedTempFirstLayer) }) },
  { fields: ["flowRatio"], keys: (s) => ({ filament_flow_ratio: n(s.flowRatio) }) },
  { fields: ["maxVolumetricSpeed"], keys: (s) => ({ filament_max_volumetric_speed: n(s.maxVolumetricSpeed) }) },
  { fields: ["filamentDiameter"], keys: (s) => ({ filament_diameter: n(s.filamentDiameter) }) },
  { fields: ["density"], keys: (s) => ({ filament_density: n(s.density) }) },
  { fields: ["layerHeight"], keys: (s) => ({ layer_height: n(s.layerHeight) }) },
  { fields: ["firstLayerHeight"], keys: (s) => ({ initial_layer_print_height: n(s.firstLayerHeight) }) },
  { fields: ["lineWidth"], keys: (s) => ({ line_width: n(s.lineWidth), initial_layer_line_width: n(s.lineWidth) }) },
  { fields: ["outerWallWidth"], keys: (s) => ({ outer_wall_line_width: n(s.outerWallWidth) }) },
  { fields: ["innerWallWidth"], keys: (s) => ({ inner_wall_line_width: n(s.innerWallWidth) }) },
  { fields: ["infillWidth"], keys: (s) => ({ sparse_infill_line_width: n(s.infillWidth) }) },
  { fields: ["topSurfaceWidth"], keys: (s) => ({ top_surface_line_width: n(s.topSurfaceWidth) }) },
  { fields: ["supportWidth"], keys: (s) => ({ support_line_width: n(s.supportWidth) }) },
  { fields: ["seamPosition"], keys: (s) => ({ seam_position: s.seamPosition }) },
  { fields: ["wallLoops"], keys: (s) => ({ wall_loops: n(s.wallLoops) }) },
  { fields: ["topLayers"], keys: (s) => ({ top_shell_layers: n(s.topLayers) }) },
  { fields: ["bottomLayers"], keys: (s) => ({ bottom_shell_layers: n(s.bottomLayers) }) },
  { fields: ["topThickness"], keys: (s) => ({ top_shell_thickness: n(s.topThickness) }) },
  { fields: ["bottomThickness"], keys: (s) => ({ bottom_shell_thickness: n(s.bottomThickness) }) },
  { fields: ["infillDensity"], keys: (s) => ({ sparse_infill_density: `${n(s.infillDensity)}%` }) },
  { fields: ["infillPattern"], keys: (s) => ({ sparse_infill_pattern: s.infillPattern }) },
  { fields: ["infillOverlap"], keys: (s) => ({ infill_wall_overlap: `${n(s.infillOverlap)}%` }) },
  { fields: ["outerWallSpeed"], keys: (s) => ({ outer_wall_speed: n(s.outerWallSpeed) }) },
  { fields: ["innerWallSpeed"], keys: (s) => ({ inner_wall_speed: n(s.innerWallSpeed) }) },
  { fields: ["infillSpeed"], keys: (s) => ({ sparse_infill_speed: n(s.infillSpeed) }) },
  { fields: ["topSurfaceSpeed"], keys: (s) => ({ top_surface_speed: n(s.topSurfaceSpeed) }) },
  { fields: ["firstLayerSpeed"], keys: (s) => ({ initial_layer_speed: n(s.firstLayerSpeed), initial_layer_infill_speed: n(s.firstLayerSpeed) }) },
  { fields: ["travelSpeed"], keys: (s) => ({ travel_speed: n(s.travelSpeed) }) },
  { fields: ["supportSpeed"], keys: (s) => ({ support_speed: n(s.supportSpeed) }) },
  { fields: ["acceleration"], keys: (s) => ({ default_acceleration: n(s.acceleration) }) },
  { fields: ["supportEnabled"], keys: (s) => ({ enable_support: b(s.supportEnabled) }) },
  { fields: ["supportType", "supportPlacement"], keys: (s) => ({ support_type: supportTypeOf(s) }) },
  { fields: ["normalSupportStyle", "treeSupportStyle"], keys: (s) => ({ support_style: s.supportType === "tree" ? s.treeSupportStyle : s.normalSupportStyle }) },
  { fields: ["supportInterfacePattern"], keys: (s) => ({ support_interface_pattern: s.supportInterfacePattern }) },
  { fields: ["supportInterfaceSpacing"], keys: (s) => ({ support_interface_spacing: n(s.supportInterfaceSpacing) }) },
  { fields: ["supportBottomInterfaceLayers"], keys: (s) => ({ support_interface_bottom_layers: n(s.supportBottomInterfaceLayers) }) },
  { fields: ["supportBottomZDistance"], keys: (s) => ({ support_bottom_z_distance: n(s.supportBottomZDistance) }) },
  { fields: ["supportExpansion"], keys: (s) => ({ support_expansion: n(s.supportExpansion) }) },
  { fields: ["treeBranchAngle"], keys: (s) => ({ tree_support_branch_angle: n(s.treeBranchAngle) }) },
  { fields: ["treeBranchDistance"], keys: (s) => ({ tree_support_branch_distance: n(s.treeBranchDistance) }) },
  { fields: ["treeBranchDiameter"], keys: (s) => ({ tree_support_branch_diameter: n(s.treeBranchDiameter) }) },
  { fields: ["treeDiameterGrowth"], keys: (s) => ({ tree_support_branch_diameter_angle: n(s.treeDiameterGrowth) }) },
  { fields: ["treeBrimWidth"], keys: (s) => ({ tree_support_auto_brim: b(s.treeBrimWidth <= 0), tree_support_brim_width: n(Math.max(0, s.treeBrimWidth) || 3) }) },
  { fields: ["supportBuildPlateOnly"], keys: (s) => ({ support_on_build_plate_only: b(s.supportBuildPlateOnly) }) },
  { fields: ["supportThreshold"], keys: (s) => ({ support_threshold_angle: n(s.supportThreshold) }) },
  { fields: ["supportPattern"], keys: (s) => ({ support_base_pattern: s.supportPattern }) },
  { fields: ["supportSpacing"], keys: (s) => ({ support_base_pattern_spacing: n(s.supportSpacing) }) },
  { fields: ["supportInterfaceLayers"], keys: (s) => ({ support_interface_top_layers: n(s.supportInterfaceLayers) }) },
  { fields: ["supportZDistance"], keys: (s) => ({ support_top_z_distance: n(s.supportZDistance) }) },
  { fields: ["supportXYDistance"], keys: (s) => ({ support_object_xy_distance: n(s.supportXYDistance) }) },
  {
    fields: ["adhesion", "skirtLoops", "skirtDistance", "brimWidth", "raftLayers", "brimType"],
    keys: (s) => ({
      skirt_loops: s.adhesion === "skirt" ? n(s.skirtLoops) : "0",
      skirt_distance: n(s.skirtDistance),
      brim_type: brimTypeOf(s),
      brim_width: n(s.brimWidth),
      raft_layers: s.adhesion === "raft" ? n(s.raftLayers) : "0",
    }),
  },
  { fields: ["fanMin"], keys: (s) => ({ fan_min_speed: n(s.fanMin) }) },
  { fields: ["fanMax"], keys: (s) => ({ fan_max_speed: n(s.fanMax) }) },
  { fields: ["noCoolingFirstLayers"], keys: (s) => ({ close_fan_the_first_x_layers: n(s.noCoolingFirstLayers) }) },
  { fields: ["overhangFan"], keys: (s) => ({ overhang_fan_speed: n(s.overhangFan) }) },
  // A filament preset's own retraction values override the machine's unless "nil": set both.
  { fields: ["retractionLength"], keys: (s) => ({ retraction_length: n(s.retractionLength), filament_retraction_length: n(s.retractionLength) }) },
  { fields: ["retractionSpeed", "deretractionSpeed"], keys: (s) => ({ retraction_speed: n(s.retractionSpeed), deretraction_speed: deretraction(s), filament_retraction_speed: n(s.retractionSpeed), filament_deretraction_speed: deretraction(s) }) },
  { fields: ["zHop"], keys: (s) => ({ z_hop: n(s.zHop), filament_z_hop: n(s.zHop) }) },
  { fields: ["avoidCrossingWalls"], keys: (s) => ({ reduce_crossing_wall: b(s.avoidCrossingWalls) }) },
  { fields: ["adaptiveLayers", "adaptiveQuality"], keys: adaptive, always: true },
  // Extended settings (v2.2): one group per native key.
  ...EXT_PLAIN.map((x) => ({ fields: [x.id] as SettingId[], keys: (s: PrintSettings) => nativeKeys(x, s[x.id]) })),
];

/** Every catalog group covers distinct settings; together they cover every mapped setting. */
export const CATALOG_GROUP_FIELDS: readonly SettingId[] = CATALOG_GROUPS.flatMap((g) => g.fields);

/** Catalog printer: the documented corrections, plus only the settings the user changed. */
export function catalogSettings(s: PrintSettings, c: CatalogSlicing): Record<string, string> {
  const out: Record<string, string> = { ...c.corrections };
  for (const g of CATALOG_GROUPS) {
    if (g.always || g.fields.some((f) => s[f] !== c.base[f] || c.touched.includes(f))) Object.assign(out, g.keys(s, c));
  }
  return out;
}

/** Every native key the catalog groups would write for these settings (harness: displayed = applied). */
export function catalogKeysFor(s: PrintSettings, c: CatalogSlicing): { fields: SettingId[]; keys: Record<string, string> }[] {
  return CATALOG_GROUPS.map((g) => ({ fields: g.fields, keys: g.keys(s, c) }));
}

/** Upstream profile chain for a slice: machine, process, filament (base first). */
export function orcaProfileChain(s: PrintSettings, printer: SlicingPrinterProfile): string[] {
  const p = ORCAWASM.profiles;
  const base = MATERIAL_PRESETS[s.materialType].engineBase;
  if (printer.engineProfile.orcawasm !== "sv06" || !base) throw new Error(`No reviewed profile chain for ${printer.name} with ${s.materialType}.`);
  return [...p.machine.sv06, ...p.process.sv06, ...p.filament[base]];
}

/** Removes preset identity keys from an upstream profile file before it is applied. */
export function profileFragment(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const drop = new Set<string>(ORCAWASM.profiles.metadataKeys);
  for (const [k, v] of Object.entries(raw)) if (!drop.has(k)) out[k] = v;
  return out;
}

/** Binary STL of a triangle soup (no normals; the engine recomputes them). */
export function stlBytes(positions: Float32Array): Uint8Array {
  const tris = positions.length / 9;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  new Uint8Array(buf, 0, 80).set(new TextEncoder().encode("spoolroom"));
  dv.setUint32(80, tris, true);
  let o = 84;
  for (let t = 0; t < tris; t++) {
    o += 12;
    for (let k = 0; k < 9; k++) {
      dv.setFloat32(o, positions[t * 9 + k], true);
      o += 4;
    }
    o += 2;
  }
  return new Uint8Array(buf);
}

/** Column-major (Three.js) 4×4 → row-major with column vectors (one-slicer-api 0.7 manifest). */
export function rowMajor(m: number[]): number[] {
  return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]];
}

/**
 * Settings below the plate as native keys: the difference between the plate's settings and the
 * same settings with the overrides applied (so presets, corrections and derived keys stay
 * identical). Every resulting key must belong to the scope, or the request is refused here —
 * the engine checks again (docs/ENGINE_CONTRACT.md).
 */
export function nativeOverrides(base: PrintSettings, overrides: Record<string, unknown> | undefined, printer: SlicingPrinterProfile, scope: "object" | "region" | "range"): Record<string, string> {
  if (!overrides || !Object.keys(overrides).length) return {};
  const allowed = scopeOf[scope];
  for (const k of Object.keys(overrides)) if (!allowed.includes(k)) throw new Error(`${k} can't be changed for ${scope === "object" ? "one object" : scope === "range" ? "a height range" : "a part or modifier"}.`);
  const a = toOrcaSettings(base, printer);
  const b = toOrcaSettings({ ...base, ...overrides } as PrintSettings, printer);
  const native = scope === "object" ? NATIVE_OBJECT_KEYS : scope === "range" ? NATIVE_RANGE_KEYS : NATIVE_REGION_KEYS;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(b)) {
    if (a[k] === v) continue;
    if (!native.has(k)) throw new Error(`Changing ${Object.keys(overrides).join(", ")} here would change ${k}, which applies to the whole plate.`);
    out[k] = v;
  }
  return out;
}

/**
 * One blob + manifest for the whole plate: one mesh per distinct asset (shared geometry is
 * sent once; painted geometry gets its own mesh, with its paint), one object + instance per
 * plate object, each with its own placement. No re-centring, merging or arranging — transforms
 * are applied by the engine exactly once. v2.6: parts, negative volumes and modifiers are
 * volumes of their object; settings, height ranges and layer profiles go with the object.
 */
export function orcaProject(objects: SliceObject[], ctx?: { settings: PrintSettings; printer: SlicingPrinterProfile }) {
  type FaceAttr = { semantic: "support" | "seam" | "material-slot"; domain: "triangle"; format: "u8"; dataRange: { offset: number; length: number } };
  const meshes: { id: string; format: "stl"; dataRange: { offset: number; length: number }; faceAttributes?: FaceAttr[] }[] = [];
  const chunks: Uint8Array[] = [];
  const meshOf = new Map<string, string>();
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    const range = { offset, length: bytes.length };
    chunks.push(bytes);
    offset += bytes.length;
    return range;
  };
  const meshFor = (o: SliceObject) => {
    const painted = !!(o.paint?.support || o.paint?.seam || o.paint?.material?.some((x) => x));
    const key = painted ? `paint:${o.id}` : o.assetId;
    const known = meshOf.get(key);
    if (known) return known;
    const id = `mesh-${meshes.length}`;
    const mesh: (typeof meshes)[number] = { id, format: "stl", dataRange: push(stlBytes(o.positions)) };
    if (painted) {
      mesh.faceAttributes = [];
      for (const semantic of ["support", "seam"] as const) {
        const v = o.paint?.[semantic];
        if (v && v.some((x) => x)) mesh.faceAttributes.push({ semantic, domain: "triangle", format: "u8", dataRange: push(v) });
      }
      // v2.7.2: material painting (0 = the object's or part's own slot, n = slot n).
      const mat = o.paint?.material;
      if (mat && mat.some((x) => x)) mesh.faceAttributes.push({ semantic: "material-slot", domain: "triangle", format: "u8", dataRange: push(mat) });
      if (!mesh.faceAttributes.length) delete mesh.faceAttributes;
    }
    meshes.push(mesh);
    meshOf.set(key, id);
    return id;
  };
  const printed = objects.filter((o) => !o.role);
  const index = new Map(printed.map((o, i) => [o.id, i]));
  const over = (o: SliceObject, scope: "object" | "region" | "range", ov = o.overrides) => {
    if (!ov || !Object.keys(ov).length) return null;
    if (!ctx) throw new Error("Settings for one object need the plate's settings.");
    const c = nativeOverrides(ctx.settings, ov, ctx.printer, scope);
    return Object.keys(c).length ? c : null;
  };
  const objectsOut = printed.map((o, i) => {
    const entry: Record<string, unknown> = { id: `object-${i}`, meshId: meshFor(o) };
    if (o.slot) entry.extruderId = o.slot;
    const config = over(o, "object");
    if (config) entry.config = config;
    if (o.ranges?.length) entry.layerRanges = o.ranges.map((r) => ({ min: r.min, max: r.max, config: over(o, "range", r.overrides) ?? {} }));
    if (o.layerProfile?.length) entry.layerHeightProfile = o.layerProfile;
    return entry;
  });
  // Volumes: the engine places each in its object's own frame, so its matrix is
  // inverse(object) × volume (both local → plate). Order is kept: for overlapping modifiers the
  // later one wins.
  const modifierVolumes = objects.filter((o) => o.role && o.parentId && index.has(o.parentId)).map((o, k) => {
    const parent = printed[index.get(o.parentId!)!];
    const rel = new Matrix4().fromArray(parent.matrix).invert().multiply(new Matrix4().fromArray(o.matrix));
    const v: Record<string, unknown> = { id: `volume-${k}`, meshId: meshFor(o), role: o.role!, objectId: `object-${index.get(o.parentId!)}`, plateId: "plate-0", transform: { matrix: rowMajor(rel.toArray()) } };
    const config = o.role === "part" || o.role === "modifier" ? over(o, "region") : null;
    if (config) v.config = config;
    if (o.role === "part" && o.slot) v.extruderId = o.slot;
    return v;
  });
  const blob = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    blob.set(c, at);
    at += c.length;
  }
  const manifest = {
    schemaVersion: "0.7.0",
    plates: [{ id: "plate-0", index: 0 }],
    meshes,
    objects: objectsOut,
    instances: printed.map((o, i) => ({ id: `instance-${i}`, objectId: `object-${i}`, plateId: "plate-0", transform: { matrix: rowMajor(o.matrix) } })),
    modifierVolumes,
  };
  return { blob, manifest };
}

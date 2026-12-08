import type { FilamentChangeSupport, ToolArchitecture } from "@/lib/printers/registry/classify";
/**
 * Built-in slicing printer, material and quality presets (docs/PRINT_CONFIGURATION.md).
 *
 * Provenance: values follow the OrcaSlicer v2.4.2 system profiles pinned in
 * src/lib/slicing/engines/orcawasm/manifest.ts ("Sovol SV06 0.4 nozzle", "0.20mm Standard
 * @Sovol SV06", OrcaFilamentLibrary generic materials) unless a note says otherwise, and the
 * Sovol SV06 manual for hardware limits (nozzle ≤ 300 °C, bed ≤ 100 °C, 220 × 220 × 250 mm).
 * They are starting points, not guarantees: brands differ, and nothing here has been
 * validated on a physical printer yet (docs/PRINTER_VALIDATION.md).
 */
import type { PrinterProfile } from "@/lib/printers/profile";
import { SV06_EXTENDED } from "./extended";
import { SETTINGS_VERSION, type MaterialType, type PrintSettings, type SettingId } from "./schema";

/** A printer as the slicer needs it: geometry plus firmware and safety limits. */
export interface SlicingPrinterProfile {
  /** "sovol-sv06" for the reviewed SV06 profile; "catalog:…" for a printer from the public registry. */
  id: string;
  name: string;
  model: string;
  bedX: number;
  bedY: number;
  maxZ: number;
  origin: "front_left";
  /** Printable rectangle's front-left corner in G-code coordinates when not 0, 0 (see printableArea). */
  bedMin?: [number, number];
  nozzleMm: number;
  filamentDiameterMm: number;
  flavor: "marlin" | "klipper";
  firmware: string;
  extruder: string;
  maxNozzleTempC: number;
  maxBedTempC: number;
  /** XY speed limit the printer applies (0 = not stated) — commanded speeds above it are not reached. */
  maxSpeedXY: number;
  /** Where `maxSpeedXY` comes from, for messages. */
  speedLimitSource?: string;
  maxAccelExtruding: number;
  /** The profile's recommended layer-height window for this nozzle. */
  layerHeight: { min: number; max: number };
  levelling: string;
  /** Materials this profile can slice. */
  materials: readonly MaterialType[];
  /** Which engine profile chain implements it. */
  engineProfile: { orcawasm: "sv06" | "catalog" };
  provenance: string;
  /** Present for printers from the public registry (src/lib/printers/registry). */
  catalog?: CatalogSlicing;
  /**
   * v2.7.1: what the printer's own change_filament_gcode does (classify.ts filamentChangeOf).
   * Absent = none: no colour changes are offered.
   */
  filamentChange?: FilamentChangeSupport;
  /** v2.7.2: several physical tool heads or a filament changer (classify.ts toolArchitecture). Absent = one. */
  tools?: ToolArchitecture;
  /** v2.7.2: whether the catalog's multi-material test slices passed for this printer (with `tools`). */
  multiMaterial?: { qualified: boolean; reason?: string };
}

/**
 * A catalog printer's engine inputs: upstream preset chains (SHA-256 of each upstream file,
 * base first), the settings those presets produce, and the facts the G-code checks need.
 * Only settings that differ from `base` (or touch a profile value Spoolroom can't represent)
 * are sent on top of the presets.
 */
export interface CatalogSlicing {
  /** Custom or imported profile: the resolved configs, applied instead of pinned upstream files. */
  inline?: { machine: Record<string, unknown>; process: Record<string, unknown>; filament: Record<string, unknown> };
  catalogVersion: string;
  variantId: string;
  processId: string;
  filamentId: string;
  processName: string;
  filamentName: string;
  chains: { machine: string[]; process: string[]; filament: string[] };
  /** Desktop-app defaults the engine bridge doesn't apply by itself (docs/PRINTER_REGISTRY.md). */
  corrections: Record<string, string>;
  bedType: string;
  base: PrintSettings;
  /** Settings whose profile value has no exact Spoolroom equivalent, and that the user has set. */
  touched: SettingId[];
  firmware: "marlin" | "marlin2" | "klipper";
  excluded: [number, number][][];
  templateCommands: string[];
  templateMoves: { x0: number; y0: number; x1: number; y1: number } | null;
  startMacro: string | null;
  relativeE: boolean;
  nozzleRange: [number, number];
  /** v2.7.2: the machine's per-extruder options normalised to the tool count (classify.ts perToolValues). */
  perTool?: Record<string, string[]>;
}

export const SV06_SLICING: SlicingPrinterProfile = {
  id: "sovol-sv06",
  name: "Sovol SV06",
  model: "Sovol SV06",
  bedX: 220,
  bedY: 220,
  maxZ: 250,
  origin: "front_left",
  nozzleMm: 0.4,
  filamentDiameterMm: 1.75,
  flavor: "marlin",
  firmware: "Marlin (stock Sovol firmware)",
  extruder: "Direct drive, one extruder",
  maxNozzleTempC: 300,
  maxBedTempC: 100,
  maxSpeedXY: 80,
  maxAccelExtruding: 1000,
  layerHeight: { min: 0.07, max: 0.25 },
  materials: ["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA"],
  levelling: "The start G-code homes (G28) and loads the bed mesh saved on the printer (M420 S1). Run the printer's automatic bed levelling and save the mesh before printing.",
  engineProfile: { orcawasm: "sv06" },
  provenance: "OrcaSlicer v2.4.2 “Sovol SV06 0.4 nozzle” (resources/profiles/Sovol, commit 8500fcd); limits from the Sovol SV06 manual.",
  // The upstream profile's change_filament_gcode ("M600" + a priming line).
  filamentChange: { kind: "manual", command: "M600", template: "M600\nG1 E0.4 F1500 ; prime after color change" },
};

export const SLICING_PRINTERS = [SV06_SLICING];

export interface PrinterMatch {
  profile: SlicingPrinterProfile | null;
  /** Mismatches between the printer saved in Spoolroom and the slicing profile. */
  conflicts: string[];
}

/**
 * Finds the slicing profile for a printer saved in Spoolroom, and lists anything that
 * disagrees. Slicing is refused when there is no reviewed profile or a critical conflict.
 * Note the SV06 Plus (300 × 300 × 340) is a different machine and does not match.
 */
export function matchSlicingPrinter(p: PrinterProfile): PrinterMatch {
  const model = (p.model ?? p.name ?? "").toLowerCase();
  const profile = model.includes("sv06") && !model.includes("plus") && !model.includes("ace") ? SV06_SLICING : null;
  if (!profile) return { profile: null, conflicts: [] };
  const conflicts: string[] = [];
  if (p.bedX !== profile.bedX || p.bedY !== profile.bedY) conflicts.push(`Bed is ${p.bedX} × ${p.bedY} mm in Spoolroom but ${profile.bedX} × ${profile.bedY} mm in the ${profile.name} slicing profile.`);
  if (p.maxZ !== profile.maxZ) conflicts.push(`Build height is ${p.maxZ} mm in Spoolroom but ${profile.maxZ} mm in the slicing profile.`);
  if (p.origin !== profile.origin) conflicts.push(`Bed origin is ${p.origin.replace("_", "-")} in Spoolroom but front-left in the slicing profile.`);
  if (Math.abs(p.nozzleMm - profile.nozzleMm) > 1e-6) conflicts.push(`Nozzle is ${p.nozzleMm} mm in Spoolroom but ${profile.nozzleMm} mm in the slicing profile.`);
  return { profile, conflicts };
}

export interface MaterialPreset {
  type: MaterialType;
  label: string;
  /** Slicing parameters only — diameter and density come from the physical spool. */
  values: Pick<PrintSettings, "nozzleTemp" | "nozzleTempFirstLayer" | "bedTemp" | "bedTempFirstLayer" | "flowRatio" | "maxVolumetricSpeed" | "fanMin" | "fanMax" | "noCoolingFirstLayers" | "overhangFan" | "minLayerTime">;
  /** Typical density if the spool doesn't say (g/cm³). */
  density: number;
  /** Manufacturer-typical nozzle range (from the upstream profile). */
  nozzleRange: [number, number];
  /** Upstream base profile the reviewed SV06 chain starts from (null: catalog printers only). */
  engineBase: "PLA" | "PETG" | "ABS" | "ASA" | "TPU" | null;
  notes: string[];
}

export const MATERIAL_PRESETS: Record<MaterialType, MaterialPreset> = {
  PLA: {
    type: "PLA", label: "PLA", engineBase: "PLA", density: 1.24, nozzleRange: [190, 240],
    values: { nozzleTemp: 220, nozzleTempFirstLayer: 220, bedTemp: 55, bedTempFirstLayer: 55, flowRatio: 0.98, maxVolumetricSpeed: 12, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100, minLayerTime: 4 },
    notes: ["OrcaSlicer “Generic PLA”."],
  },
  "PLA+": {
    type: "PLA+", label: "PLA+", engineBase: "PLA", density: 1.24, nozzleRange: [190, 240],
    values: { nozzleTemp: 220, nozzleTempFirstLayer: 220, bedTemp: 55, bedTempFirstLayer: 55, flowRatio: 0.98, maxVolumetricSpeed: 12, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100, minLayerTime: 4 },
    notes: ["OrcaSlicer has no generic PLA+ profile; these are the Generic PLA values. PLA+ blends vary by brand — use the temperatures on your spool's label."],
  },
  PETG: {
    type: "PETG", label: "PETG", engineBase: "PETG", density: 1.27, nozzleRange: [220, 260],
    values: { nozzleTemp: 255, nozzleTempFirstLayer: 255, bedTemp: 80, bedTempFirstLayer: 80, flowRatio: 1, maxVolumetricSpeed: 10, fanMin: 20, fanMax: 100, noCoolingFirstLayers: 3, overhangFan: 100, minLayerTime: 8 },
    notes: ["OrcaSlicer “Generic PETG”."],
  },
  TPU: {
    type: "TPU", label: "TPU", engineBase: "TPU", density: 1.24, nozzleRange: [200, 250],
    values: { nozzleTemp: 240, nozzleTempFirstLayer: 240, bedTemp: 35, bedTempFirstLayer: 35, flowRatio: 1, maxVolumetricSpeed: 3.2, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100, minLayerTime: 8 },
    notes: ["OrcaSlicer “Generic TPU”. Its 3.2 mm³/s volumetric limit makes the engine slow down a lot; that is intended for flexible filament."],
  },
  ABS: {
    type: "ABS", label: "ABS", engineBase: "ABS", density: 1.04, nozzleRange: [240, 280],
    values: { nozzleTemp: 260, nozzleTempFirstLayer: 260, bedTemp: 100, bedTempFirstLayer: 100, flowRatio: 0.926, maxVolumetricSpeed: 12, fanMin: 10, fanMax: 80, noCoolingFirstLayers: 3, overhangFan: 80, minLayerTime: 3 },
    notes: ["OrcaSlicer “Generic ABS”, except the first-layer bed: upstream asks 105 °C, above the SV06's 100 °C limit, so it is 100 °C here.", "The SV06 is an open-frame printer; ABS warps and gives off fumes — an enclosure and ventilation are recommended."],
  },
  ASA: {
    type: "ASA", label: "ASA", engineBase: "ASA", density: 1.04, nozzleRange: [240, 280],
    values: { nozzleTemp: 260, nozzleTempFirstLayer: 260, bedTemp: 100, bedTempFirstLayer: 100, flowRatio: 0.926, maxVolumetricSpeed: 12, fanMin: 10, fanMax: 80, noCoolingFirstLayers: 3, overhangFan: 80, minLayerTime: 3 },
    notes: ["OrcaSlicer “Generic ASA”, except the first-layer bed (upstream 105 °C, capped at the SV06's 100 °C).", "Open-frame printer: an enclosure and ventilation are recommended."],
  },
  // PA and PC exist only for catalog printers whose vendor ships a tuned profile; their values
  // there come from that profile. These entries describe the material for checks and labels.
  PA: {
    type: "PA", label: "PA (nylon)", engineBase: null, density: 1.14, nozzleRange: [260, 300],
    values: { nozzleTemp: 280, nozzleTempFirstLayer: 280, bedTemp: 90, bedTempFirstLayer: 90, flowRatio: 1, maxVolumetricSpeed: 8, fanMin: 0, fanMax: 30, noCoolingFirstLayers: 3, overhangFan: 30, minLayerTime: 4 },
    notes: ["Nylon absorbs moisture: dry it before printing. It needs a hot end rated for its temperature and usually an enclosure."],
  },
  PC: {
    type: "PC", label: "PC", engineBase: null, density: 1.2, nozzleRange: [260, 300],
    values: { nozzleTemp: 270, nozzleTempFirstLayer: 270, bedTemp: 100, bedTempFirstLayer: 100, flowRatio: 1, maxVolumetricSpeed: 8, fanMin: 0, fanMax: 30, noCoolingFirstLayers: 3, overhangFan: 30, minLayerTime: 4 },
    notes: ["Polycarbonate needs a hot end rated for its temperature, a hot bed and an enclosure."],
  },
};

/** Best-effort match of a spool's free-text material name to a preset; null when unsure. */
export function materialFromName(name: string | null | undefined): MaterialType | null {
  const n = (name ?? "").toUpperCase();
  if (/PLA\s*\+|PLA\s*PLUS|PLA\s*PRO/.test(n)) return "PLA+";
  if (/PETG/.test(n)) return "PETG";
  if (/\bTPU\b|\bTPE\b/.test(n)) return "TPU";
  if (/\bASA\b/.test(n)) return "ASA";
  if (/\bABS\b/.test(n)) return "ABS";
  if (/\bPLA\b/.test(n)) return "PLA";
  return null;
}

export type QualityPresetId = "fine" | "standard" | "draft";

type QualityValues = Pick<PrintSettings, "layerHeight" | "firstLayerHeight" | "topLayers" | "bottomLayers" | "wallLoops">;
export const QUALITY_PRESETS: Record<QualityPresetId, { label: string; blurb: string; values: QualityValues }> = {
  fine: { label: "Fine", blurb: "0.12 mm layers — smooth surfaces, slowest.", values: { layerHeight: 0.12, firstLayerHeight: 0.2, topLayers: 7, bottomLayers: 6, wallLoops: 3 } },
  standard: { label: "Standard", blurb: "0.20 mm layers — the SV06 profile's default.", values: { layerHeight: 0.2, firstLayerHeight: 0.24, topLayers: 5, bottomLayers: 5, wallLoops: 3 } },
  draft: { label: "Draft", blurb: "0.24 mm layers — fastest within the SV06 profile's limit.", values: { layerHeight: 0.24, firstLayerHeight: 0.24, topLayers: 4, bottomLayers: 4, wallLoops: 2 } },
};

// The minimum layer time comes from the material preset.
const { minLayerTime: _minLayerTime, ...SV06_EXTENDED_BASE } = SV06_EXTENDED;
void _minLayerTime;

/** Settings that aren't part of a quality or material preset (SV06 Standard process). */
const BASE: Omit<PrintSettings, keyof QualityValues | keyof MaterialPreset["values"] | "materialType" | "filamentDiameter" | "density" | "version"> = {
  lineWidth: 0.44,
  outerWallWidth: 0.42,
  innerWallWidth: 0.45,
  infillWidth: 0.44,
  topSurfaceWidth: 0.38,
  supportWidth: 0.38,
  seamPosition: "aligned",
  topThickness: 0.8,
  bottomThickness: 0,
  infillDensity: 15,
  infillPattern: "crosshatch",
  infillOverlap: 23,
  outerWallSpeed: 25,
  innerWallSpeed: 40,
  infillSpeed: 60,
  topSurfaceSpeed: 30,
  firstLayerSpeed: 20,
  travelSpeed: 150,
  supportSpeed: 40,
  acceleration: 0,
  supportEnabled: false,
  supportType: "normal",
  supportBuildPlateOnly: false,
  supportThreshold: 40,
  supportPattern: "rectilinear",
  // Upstream SV06 sets 0.2 mm, which makes near-solid supports; OrcaSlicer's common default is 2 mm.
  supportSpacing: 2,
  supportInterfaceLayers: 3,
  supportZDistance: 0.18,
  supportXYDistance: 0.35,
  // What the engine used for the reviewed SV06 before these were settings (config echo, v2.1).
  supportPlacement: "everywhere",
  normalSupportStyle: "grid",
  treeSupportStyle: "default",
  supportInterfacePattern: "auto",
  supportInterfaceSpacing: 0.2,
  supportBottomInterfaceLayers: -1,
  supportBottomZDistance: 0.2,
  supportExpansion: 0,
  treeBranchAngle: 40,
  treeBranchDistance: 5,
  treeBranchDiameter: 5,
  treeDiameterGrowth: 5,
  treeBrimWidth: 0,
  adhesion: "skirt",
  skirtLoops: 2,
  skirtDistance: 3,
  brimWidth: 5,
  raftLayers: 3,
  retractionLength: 0.5,
  retractionSpeed: 30,
  zHop: 0,
  avoidCrossingWalls: false,
  ...SV06_EXTENDED_BASE,
};

export interface SpoolLike {
  material: string;
  diameterMm: number;
  density: number;
}

/** Complete settings for a printer + material + quality, with physical values from the spool. */
export function defaultSettings(material: MaterialType = "PLA", quality: QualityPresetId = "standard", spool?: SpoolLike | null, printer: SlicingPrinterProfile = SV06_SLICING): PrintSettings {
  const m = MATERIAL_PRESETS[material];
  return {
    version: SETTINGS_VERSION,
    materialType: material,
    ...m.values,
    filamentDiameter: spool?.diameterMm || printer.filamentDiameterMm,
    density: spool?.density || m.density,
    ...BASE,
    ...QUALITY_PRESETS[quality].values,
  };
}

/** The preset values a field resets to (quality + material + base, keeping the spool's physical values). */
export function presetValue<K extends keyof PrintSettings>(id: K, material: MaterialType, quality: QualityPresetId, spool?: SpoolLike | null): PrintSettings[K] {
  return defaultSettings(material, quality, spool)[id];
}

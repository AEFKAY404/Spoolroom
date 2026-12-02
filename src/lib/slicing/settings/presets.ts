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
import { SETTINGS_VERSION, type MaterialType, type PrintSettings } from "./schema";

/** A printer as the slicer needs it: geometry plus firmware and safety limits. */
export interface SlicingPrinterProfile {
  id: "sovol-sv06";
  name: string;
  model: string;
  bedX: number;
  bedY: number;
  maxZ: number;
  origin: "front_left";
  nozzleMm: number;
  filamentDiameterMm: number;
  flavor: "marlin";
  firmware: string;
  extruder: string;
  maxNozzleTempC: number;
  maxBedTempC: number;
  /** XY speed limit the start G-code sets (M203) — commanded speeds above it are not reached. */
  maxSpeedXY: number;
  maxAccelExtruding: number;
  /** The profile's recommended layer-height window for this nozzle. */
  layerHeight: { min: number; max: number };
  levelling: string;
  /** Which engine profile chain implements it. */
  engineProfile: { orcawasm: "sv06" };
  provenance: string;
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
  levelling: "The start G-code homes (G28) and loads the bed mesh saved on the printer (M420 S1). Run the printer's automatic bed levelling and save the mesh before printing.",
  engineProfile: { orcawasm: "sv06" },
  provenance: "OrcaSlicer v2.4.2 “Sovol SV06 0.4 nozzle” (resources/profiles/Sovol, commit 8500fcd); limits from the Sovol SV06 manual.",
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
  values: Pick<PrintSettings, "nozzleTemp" | "nozzleTempFirstLayer" | "bedTemp" | "bedTempFirstLayer" | "flowRatio" | "maxVolumetricSpeed" | "fanMin" | "fanMax" | "noCoolingFirstLayers" | "overhangFan">;
  /** Typical density if the spool doesn't say (g/cm³). */
  density: number;
  /** Manufacturer-typical nozzle range (from the upstream profile). */
  nozzleRange: [number, number];
  /** Upstream base profile the engine starts from. */
  engineBase: "PLA" | "PETG" | "ABS" | "ASA" | "TPU";
  notes: string[];
}

export const MATERIAL_PRESETS: Record<MaterialType, MaterialPreset> = {
  PLA: {
    type: "PLA", label: "PLA", engineBase: "PLA", density: 1.24, nozzleRange: [190, 240],
    values: { nozzleTemp: 220, nozzleTempFirstLayer: 220, bedTemp: 55, bedTempFirstLayer: 55, flowRatio: 0.98, maxVolumetricSpeed: 12, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100 },
    notes: ["OrcaSlicer “Generic PLA”."],
  },
  "PLA+": {
    type: "PLA+", label: "PLA+", engineBase: "PLA", density: 1.24, nozzleRange: [190, 240],
    values: { nozzleTemp: 220, nozzleTempFirstLayer: 220, bedTemp: 55, bedTempFirstLayer: 55, flowRatio: 0.98, maxVolumetricSpeed: 12, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100 },
    notes: ["OrcaSlicer has no generic PLA+ profile; these are the Generic PLA values. PLA+ blends vary by brand — use the temperatures on your spool's label."],
  },
  PETG: {
    type: "PETG", label: "PETG", engineBase: "PETG", density: 1.27, nozzleRange: [220, 260],
    values: { nozzleTemp: 255, nozzleTempFirstLayer: 255, bedTemp: 80, bedTempFirstLayer: 80, flowRatio: 1, maxVolumetricSpeed: 10, fanMin: 20, fanMax: 100, noCoolingFirstLayers: 3, overhangFan: 100 },
    notes: ["OrcaSlicer “Generic PETG”."],
  },
  TPU: {
    type: "TPU", label: "TPU", engineBase: "TPU", density: 1.24, nozzleRange: [200, 250],
    values: { nozzleTemp: 240, nozzleTempFirstLayer: 240, bedTemp: 35, bedTempFirstLayer: 35, flowRatio: 1, maxVolumetricSpeed: 3.2, fanMin: 100, fanMax: 100, noCoolingFirstLayers: 1, overhangFan: 100 },
    notes: ["OrcaSlicer “Generic TPU”. Its 3.2 mm³/s volumetric limit makes the engine slow down a lot; that is intended for flexible filament."],
  },
  ABS: {
    type: "ABS", label: "ABS", engineBase: "ABS", density: 1.04, nozzleRange: [240, 280],
    values: { nozzleTemp: 260, nozzleTempFirstLayer: 260, bedTemp: 100, bedTempFirstLayer: 100, flowRatio: 0.926, maxVolumetricSpeed: 12, fanMin: 10, fanMax: 80, noCoolingFirstLayers: 3, overhangFan: 80 },
    notes: ["OrcaSlicer “Generic ABS”, except the first-layer bed: upstream asks 105 °C, above the SV06's 100 °C limit, so it is 100 °C here.", "The SV06 is an open-frame printer; ABS warps and gives off fumes — an enclosure and ventilation are recommended."],
  },
  ASA: {
    type: "ASA", label: "ASA", engineBase: "ASA", density: 1.04, nozzleRange: [240, 280],
    values: { nozzleTemp: 260, nozzleTempFirstLayer: 260, bedTemp: 100, bedTempFirstLayer: 100, flowRatio: 0.926, maxVolumetricSpeed: 12, fanMin: 10, fanMax: 80, noCoolingFirstLayers: 3, overhangFan: 80 },
    notes: ["OrcaSlicer “Generic ASA”, except the first-layer bed (upstream 105 °C, capped at the SV06's 100 °C).", "Open-frame printer: an enclosure and ventilation are recommended."],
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
  adhesion: "skirt",
  skirtLoops: 2,
  skirtDistance: 3,
  brimWidth: 5,
  raftLayers: 3,
  retractionLength: 0.5,
  retractionSpeed: 30,
  zHop: 0,
  avoidCrossingWalls: false,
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

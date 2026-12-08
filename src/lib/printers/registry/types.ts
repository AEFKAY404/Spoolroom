import type { FilamentChangeSupport, ToolArchitecture } from "./classify";
/**
 * The public printer registry (docs/PRINTER_REGISTRY.md): types shared by the build-time
 * profile importer (scripts/profiles/), the compatibility harness and the app.
 *
 * The registry is generated from the pinned OrcaSlicer profiles. It is data only: the index is
 * fetched lazily (never part of the initial JavaScript), every upstream profile file is
 * content-addressed by the SHA-256 of its exact upstream bytes and checked before use, and the
 * index itself is pinned by SHA-256 in ./pinned.ts.
 */

/** Per-variant support status. "validated" requires recorded supervised prints, never automation. */
export type CompatibilityStatus = "unsupported" | "experimental" | "validated";

/** Materials the public slicer offers. PLA+ has no upstream preset and is never synthesised. */
export const CATALOG_MATERIALS = ["PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC"] as const;
export type CatalogMaterial = (typeof CATALOG_MATERIALS)[number];

export type FirmwareFamily = "marlin" | "marlin2" | "klipper";

/** A rectangle in G-code coordinates (mm). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One upstream file in a preset chain: its upstream path and the SHA-256 of its bytes. */
export type ChainFile = string; // sha256 hex; paths live in the import report

export interface CatalogProcess {
  id: string;
  /** Upstream preset name, e.g. "0.20mm Standard @Creality K1 (0.4 nozzle)". */
  name: string;
  /** Short label for the UI, e.g. "0.20 mm Standard". */
  label: string;
  layerHeight: number;
  chain: ChainFile[];
}

export interface CatalogFilament {
  id: string;
  name: string;
  material: CatalogMaterial;
  /** True when it comes from the printer vendor's own folder (tuned for that vendor's machines). */
  vendorTuned: boolean;
  chain: ChainFile[];
  nozzleRange: [number, number];
  density: number;
  /** Commands written literally in the filament's own start/end templates. */
  templateCommands: string[];
}

export interface VariantSafety {
  /** G-code commands and macros written literally in this machine's own templates. */
  templateCommands: string[];
  /** Box covering every literal X/Y coordinate in the machine's own templates (purge, park), or null. */
  templateMoves: Rect | null;
  /** Machine kinematic limits from the preset (mm/s, mm/s²). 0 = not stated. */
  maxSpeedXY: number;
  maxAccel: number;
  layerHeight: { min: number; max: number };
  /** Bed surface the desktop app selects by default for this machine. */
  bedType: string;
  /** Extrusion mode the desktop app would use (the engine bridge forces absolute otherwise). */
  relativeE: boolean;
  /** Start G-code hands homing and heating to a firmware macro (Klipper START_PRINT etc.). */
  startMacro: string | null;
  /**
   * Highest literal temperatures the machine's own templates set (e.g. Snapmaker heats to 250 °C
   * to clean the nozzle): within the absolute ceilings they count as the machine's capability.
   */
  templateNozzleC?: number;
  templateBedC?: number;
  /** v2.7.1: what the machine's change_filament_gcode does (classify.ts filamentChangeOf). */
  filamentChange?: FilamentChangeSupport;
  /** v2.7.2: several physical extruders or a filament changer (classify.ts toolArchitecture); absent = one. */
  tools?: ToolArchitecture;
}

/**
 * One printer + nozzle in the index (what the selector lists). Everything needed to slice is in
 * its detail file, fetched when the printer is chosen.
 */
export interface CatalogEntry {
  id: string;
  /** Upstream machine preset name, e.g. "Creality K1 (0.4 nozzle)". */
  name: string;
  /** Name shown in the app: the model, or the full name where two variants share model and nozzle. */
  displayName: string;
  vendor: string;
  /** Upstream model name (printer_model), e.g. "Creality K1". */
  model: string;
  modelId: string;
  nozzle: number;
  /** Build volume (mm): width, depth, height. */
  volume: [number, number, number];
  firmware: FirmwareFamily | "other";
  status: CompatibilityStatus;
  /** Why it's unsupported (empty otherwise). */
  reasons: string[];
  /** Materials sliced successfully by the harness (empty when unsupported). */
  materials: CatalogMaterial[];
  popular: boolean;
  /** The reviewed SV06 profile (SV06_SLICING) stands for this entry. */
  reviewed?: true;
  /** SHA-256 of the detail file (content-addressed, under /profiles/orca-2.4.2/f/). */
  detail?: string;
}

export interface CatalogVariantDetail {
  kind: "spoolroom-printer-detail";
  catalogVersion: string;
  id: string;
  name: string;
  displayName: string;
  model: string;
  nozzle: number;
  /** Printable rectangle in G-code coordinates (any origin: front-left, centre or offset). */
  bed: Rect;
  maxZ: number;
  /** Regions where the printer must not print (clips, sensors), as polygons in G-code mm. */
  excluded: [number, number][][];
  firmware: FirmwareFamily;
  filamentDiameter: number;
  chain: ChainFile[];
  safety: VariantSafety;
  defaultProcess: string;
  /** Processes the harness sliced successfully, default first. */
  processes: CatalogProcess[];
  /**
   * v2.7.2: several tools or a changer — whether the multi-material test slices passed
   * (harness MM_SCENARIOS); without it the printer slices with one material.
   */
  multiMaterial?: { qualified: boolean; reason?: string };
  /** Material → the filament preset the harness sliced successfully. */
  materials: Partial<Record<CatalogMaterial, CatalogFilament>>;
  /** Materials not offered, with the reason. */
  materialReasons: Partial<Record<CatalogMaterial, string>>;
}

export interface CatalogIndex {
  kind: "spoolroom-printer-catalog";
  schema: 1;
  /** Catalog version, bumped whenever the content changes. */
  version: string;
  upstream: { project: "OrcaSlicer"; tag: string; commit: string; archiveSha256: string; treeSha256: string; license: string };
  engine: { build: string };
  counts: { vendors: number; models: number; variants: number; experimentalModels: number; experimentalVariants: number; validatedVariants: number };
  vendors: string[];
  entries: CatalogEntry[];
  /** SHA-256 of the upstream preset name index (PresetNames): resolves imported presets' inheritance. */
  presets?: string;
}

/** Every upstream preset by name, so an imported OrcaSlicer preset's `inherits` resolves to pinned files. */
export interface PresetNames {
  kind: "spoolroom-preset-names";
  catalogVersion: string;
  /** n: name, t: type, v: vendor folder, i: the preset it inherits from ("" for none), s: file SHA-256. */
  presets: { n: string; t: "machine" | "process" | "filament"; v: string; i: string; s: string }[];
}

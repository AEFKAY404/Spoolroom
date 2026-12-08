/**
 * Engine-neutral slicing provider contract (docs/SLICER_ARCHITECTURE.md).
 *
 * The UI talks only to this contract; engine adapters (src/lib/slicing/engines/*) translate it
 * into native settings. Boundaries every adapter must respect:
 *
 *  - **Exact geometry only.** Objects are built from a mesh asset's full-resolution
 *    `positions`, never its decimated `preview` (`sliceObjectFrom`); `validateSliceRequest`
 *    refuses a mesh whose triangle count disagrees with the asset's analysis.
 *  - **Local and transient.** Geometry and G-code live in memory on the user's device for the
 *    duration of a job. Nothing here persists, uploads or caches them; `settingsHash` covers
 *    settings only, never geometry.
 *  - **Capabilities, not assumptions.** An engine declares which settings it maps (and which
 *    enum values it accepts). Unsupported values are refused before the engine runs; settings it
 *    doesn't support are not shown, so nothing is silently ignored.
 *  - **Engine output is untrusted and experimental.** The G-code is validated
 *    (gcode-validate.ts) and analysed by Spoolroom's own analyzer; engine-reported statistics are
 *    labelled as such and never used for accounting.
 */
import { colorChangeIssues, materialIssues, type ColorChange, type MaterialSlot, type PurgeSettings } from "./multi-material";
import { rangeIssues, type HeightRange } from "./scopes";
import { Matrix4 } from "three";
import { Sha256 } from "@/lib/hash/sha256";
import { matrixOf, transformedBounds, type Transform } from "@/lib/mesh/transform";
import type { MeshAsset } from "@/lib/mesh/types";
import { printableArea } from "@/lib/printers/profile";
import type { SliceCalibration } from "@/lib/calibration/calibration";
import { MATERIAL_PRESETS, type SlicingPrinterProfile } from "./settings/presets";
import type { PrintSettings } from "./settings/schema";
import { validateSettings, type SettingIssue, type SettingsSupport } from "./settings/validate";

export type { InfillPattern, SupportType, AdhesionType, MaterialType, PrintSettings, SettingId } from "./settings/schema";

export const SLICING_CONTRACT_VERSION = 3;

export type Support = "supported" | "partial" | "unsupported";
export type GcodeFlavor = "marlin" | "klipper" | "reprap";

/** What an engine adapter declares about itself. Values come from running the engine, not its marketing. */
export interface SlicerCapabilities {
  contractVersion: typeof SLICING_CONTRACT_VERSION;
  engine: { id: string; name: string; version: string; build: string; license: string; source: string };
  runtime: {
    /** Where the adapter runs. Spoolroom only runs engines on the user's device. */
    environment: "browser-worker" | "node";
    /** Needs COOP/COEP (SharedArrayBuffer for threads). */
    requiresCrossOriginIsolation: boolean;
    threads: boolean;
    /** One-time download (bytes), and the engine's initial WebAssembly memory. */
    downloadBytes: number;
    initialMemoryBytes: number;
  };
  input: {
    /** Several independent objects in one slice, each with its own placement. */
    multiObject: Support;
    objectTransforms: Support;
    modifierVolumes: Support;
    /** v2.6: parts, negative volumes, modifiers, per-object settings, height ranges, layer profiles, painting. */
    modelContract?: Support;
    /** v2.7.1: material slots and filament changes (engine model contract 2). */
    materialSlots?: Support;
  };
  settings: SettingsSupport;
  output: {
    flavors: GcodeFlavor[];
    featureComments: boolean;
    layerComments: boolean;
    header: "full" | "partial" | "placeholders";
  };
  cancellation: Support;
  progress: Support;
}

/** An object to slice: exact geometry in its local frame plus its placement on the plate. */
export interface SliceObject {
  id: string;
  name: string;
  /** Mesh identity: objects sharing an asset share geometry (the engine gets it once). */
  assetId: string;
  /** Full-resolution triangle soup (mm, 9 floats per triangle). Never a display preview. */
  positions: Float32Array;
  triangleCount: number;
  /** SHA-256 of the source file the geometry came from, for provenance only. */
  sourceSha256: string;
  /** Local → plate (printer mm, origin per profile), column-major as Three.js stores it. */
  matrix: number[];
  /**
   * v2.1: a support enforcer or blocker volume of the object `parentId` (an id in the same
   * request) instead of printed geometry. The engine gets it as a modifier volume; it is never
   * printed.
   */
  role?: VolumeRole;
  parentId?: string;
  /**
   * v2.6 (engine model contract 1, docs/ENGINE_CONTRACT.md) — all optional; an ordinary model
   * uses none of them. Settings for this object (object scope) or this part / modifier (region
   * scope), as Spoolroom settings; mapped to native keys against the plate's settings.
   */
  overrides?: Record<string, unknown>;
  /** Printed objects: settings by height (object Z, mm, 0 = the object's bottom). */
  ranges?: HeightRange[];
  /** Printed objects: manual layer heights as z, height pairs (object Z, starting at 0). */
  layerProfile?: number[];
  /** Printed objects and parts: one value per triangle — 0 none, 1 enforce / prefer, 2 block / avoid. */
  paint?: { support?: Uint8Array; seam?: Uint8Array; material?: Uint8Array };
  /** v2.7.2: material slot (1-based) of an object or part on a multi-material printer; absent = slot 1 / the object's. */
  slot?: number;
}

/** v2.6: what a volume does inside its object. Support volumes exist since v2.1. */
export type VolumeRole = "support-enforcer" | "support-blocker" | "part" | "negative-volume" | "modifier";
export const VOLUME_ROLES: readonly VolumeRole[] = ["support-enforcer", "support-blocker", "part", "negative-volume", "modifier"];

/** Whether a request needs the engine model contract (anything beyond v2.1 support volumes). */
export function usesModelContract(objects: SliceObject[]): boolean {
  return objects.some((o) => (o.role && o.role !== "support-enforcer" && o.role !== "support-blocker") || (o.overrides && Object.keys(o.overrides).length) || o.ranges?.length || o.layerProfile?.length || o.paint?.support || o.paint?.seam);
}

export interface SliceRequest {
  contractVersion: typeof SLICING_CONTRACT_VERSION;
  printer: SlicingPrinterProfile;
  settings: PrintSettings;
  objects: SliceObject[];
  /** A calibration plate (v2.3): parameter changes by height, as structured steps. */
  calibration?: SliceCalibration;
  /**
   * v2.7.1: filament (colour) changes by height on a printer that pauses for a manual swap
   * (multi-material.ts). `start` is the first filament's colour.
   */
  colors?: { start: string; changes: ColorChange[] };
  /**
   * v2.7.2: automatic multi-material on a qualified printer (multi-material.ts): the material
   * slots (one per tool or changer lane) and the purge / prime tower settings.
   */
  materials?: { slots: MaterialSlot[]; purge: PurgeSettings };
}

/** Real engine stages; `fraction` is null whenever the engine doesn't report one. */
export interface SliceProgress {
  phase: "download" | "initialize" | "prepare" | "slice" | "finish";
  message: string;
  fraction: number | null;
  bytes?: number;
  totalBytes?: number;
}

export interface SliceResult {
  /** G-code bytes, in memory only. The caller hands them to the analyzer/viewer and lets them go. */
  gcode: Uint8Array;
  engine: SlicerCapabilities["engine"];
  /** Hash of the canonical settings (no geometry): identifies "same settings" across runs. */
  settingsHash: string;
  /** Always true until an engine and profile are validated on real hardware. */
  experimental: true;
  /** What the engine itself reported — informational, never used for accounting. */
  engineReported: { printTimeS?: number; filamentLengthMm?: number; filamentMassG?: number; filamentVolumeCm3?: number };
  warnings: string[];
  stages: string[];
  timings: { sliceMs: number; totalMs: number };
}

export interface SlicingProvider {
  readonly id: string;
  /** Downloads/initialises the engine. Rejects with an AbortError when `signal` aborts. */
  init(opts: { signal?: AbortSignal; onProgress?: (p: SliceProgress) => void }): Promise<SlicerCapabilities>;
  slice(req: SliceRequest, opts: { signal?: AbortSignal; onProgress?: (p: SliceProgress) => void }): Promise<SliceResult>;
  /** Frees the engine (worker, WASM memory). */
  dispose(): void;
}

/** Builds a slice object from a Prepare asset and placement — always the full mesh, never `preview`. */
export function sliceObjectFrom(asset: MeshAsset, t: Transform, id: string, name: string): SliceObject {
  return {
    id,
    name,
    assetId: asset.id,
    positions: asset.positions,
    triangleCount: asset.analysis.triangles,
    sourceSha256: asset.sha256,
    matrix: matrixOf(t).toArray(),
  };
}

export interface RequestIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  objectId?: string;
  field?: SettingIssue["field"];
}

const TOL = 0.05;

/** Checks a request against an engine's capabilities and the printer, before any engine runs. */
export function validateSliceRequest(req: SliceRequest, caps: SlicerCapabilities, env: { crossOriginIsolated: boolean }): RequestIssue[] {
  const issues: RequestIssue[] = [];
  const err = (code: string, message: string, objectId?: string) => issues.push({ severity: "error", code, message, objectId });
  if (req.contractVersion !== SLICING_CONTRACT_VERSION || caps.contractVersion !== SLICING_CONTRACT_VERSION) err("contract_version", "Request and engine adapter use different contract versions.");
  if (caps.runtime.requiresCrossOriginIsolation && !env.crossOriginIsolated) err("cross_origin_isolation", `${caps.engine.name} needs a cross-origin-isolated page (COOP/COEP) for its threads.`);
  if (req.objects.length === 0) err("no_objects", "There is nothing on the plate to slice.");
  if (req.objects.length > 1 && caps.input.multiObject === "unsupported") err("multi_object_unsupported", `${caps.engine.name} slices one object at a time.`);
  if (!caps.output.flavors.includes(req.printer.flavor)) err("flavor_unsupported", `${caps.engine.name} doesn't write ${req.printer.flavor} G-code.`);
  for (const i of validateSettings(req.settings, req.printer, caps.settings)) issues.push({ ...i });
  if (req.calibration) for (const i of validateCalibration(req)) issues.push(i);
  if (req.materials) {
    if (caps.input.materialSlots !== "supported") err("materials_unsupported", `${caps.engine.name} can't print several materials. Update Spoolroom or reload the page.`);
    if (req.colors?.changes.length) err("materials_and_colors", "A plate uses either automatic materials or manual colour changes, not both.");
    for (const m of materialIssues(req)) err("materials", m);
  } else if (req.objects.some((o) => (o.slot ?? 1) > 1 || o.paint?.material?.some((v) => v > 0))) err("materials", "Material assignments need a printer that changes material automatically.");
  if (req.colors?.changes.length) {
    if (caps.input.materialSlots !== "supported") err("color_changes_unsupported", `${caps.engine.name} can't change filament during a print. Update Spoolroom or reload the page.`);
    if (req.calibration) err("color_changes_calibration", "A calibration plate can't have colour changes.");
    for (const m of colorChangeIssues(req.colors.changes, req.printer, req.settings.firstLayerHeight)) err("color_changes", m);
  }

  const m = new Matrix4();
  const p = req.printer;
  const area = printableArea(p);
  const st = req.settings;
  const margin = adhesionMargin(st);
  const adhesionName = st.adhesion === "skirt" ? `skirt (${st.skirtDistance} mm away, ${st.skirtLoops} loop${st.skirtLoops === 1 ? "" : "s"})` : st.adhesion === "brim" ? `${st.brimWidth} mm brim` : "raft";
  const printed = new Set(req.objects.filter((o) => !o.role).map((o) => o.id));
  if (req.objects.length && !printed.size) err("no_objects", "There is nothing on the plate to slice.");
  for (const o of req.objects) {
    if (o.role) {
      // Support volumes: valid geometry attached to a printed object on the same plate; no placement checks.
      if (caps.input.modifierVolumes !== "supported") err("volumes_unsupported", `${caps.engine.name} doesn't take support enforcer or blocker volumes.`, o.id);
      else if (!VOLUME_ROLES.includes(o.role)) err("volume_role", `${o.name}: unknown volume type.`, o.id);
      else if (!o.parentId || !printed.has(o.parentId)) err("volume_orphan", `${o.name} isn't attached to an object on this plate.`, o.id);
      else if (o.positions.length !== o.triangleCount * 9 || o.triangleCount === 0 || o.matrix.length !== 16 || !o.matrix.every(Number.isFinite)) err("not_finite", `${o.name}: invalid volume.`, o.id);
      else if ((o.paint?.support || o.paint?.seam) && o.role !== "part") err("paint_role", `${o.name}: only printable parts can be painted.`, o.id);
      if (o.ranges?.length || o.layerProfile?.length) err("volume_ranges", `${o.name}: height ranges and layer heights belong to the object, not a volume.`, o.id);
      paintIssues(o);
      continue;
    }
    paintIssues(o);
    if (o.positions.length !== o.triangleCount * 9 || o.triangleCount === 0) {
      err("mesh_mismatch", `${o.name}: the geometry doesn't match the imported model (a reduced display copy can't be sliced).`, o.id);
      continue;
    }
    if (o.matrix.length !== 16 || !o.matrix.every(Number.isFinite)) {
      err("not_finite", `${o.name}: invalid placement.`, o.id);
      continue;
    }
    m.fromArray(o.matrix);
    const b = boundsUnder(o.positions, m);
    if (!b) {
      err("not_finite", `${o.name}: geometry has invalid coordinates.`, o.id);
      continue;
    }
    if (b.min[0] < area.minX - TOL || b.max[0] > area.maxX + TOL || b.min[1] < area.minY - TOL || b.max[1] > area.maxY + TOL) err("outside_plate", `${o.name} extends outside the printable area.`, o.id);
    // The skirt or brim is printed around the model: it has to fit on the bed too, or the
    // G-code would move outside the printable area (src/lib/slicing/gcode-validate.ts refuses it).
    else if (margin > 0 && (b.min[0] - margin < area.minX - TOL || b.max[0] + margin > area.maxX + TOL || b.min[1] - margin < area.minY - TOL || b.max[1] + margin > area.maxY + TOL))
      err("adhesion_outside", `${o.name} is too close to the edge for its ${adhesionName}: keep it at least ${margin.toFixed(1)} mm inside the printable area.`, o.id);
    if (b.min[2] < -TOL) err("below_plate", `${o.name} goes below the build plate.`, o.id);
    if (b.max[2] > p.maxZ + TOL) err("too_tall", `${o.name} is taller than the build volume.`, o.id);
    if (b.min[2] > TOL) err("floating", `${o.name} floats ${b.min[2].toFixed(2)} mm above the plate. Drop it to the plate first.`, o.id);
    const height = b.max[2] - b.min[2];
    for (const r of rangeIssues(o.ranges ?? [], height)) err("height_range", `${o.name}: ${r}`, o.id);
    if (o.layerProfile?.length) for (const r of layerProfileIssues(o.layerProfile, height, req.settings.firstLayerHeight, req.printer)) err("layer_profile", `${o.name}: ${r}`, o.id);
  }
  if (usesModelContract(req.objects) && caps.input.modelContract !== "supported") err("model_contract_unsupported", `${caps.engine.name} doesn't support parts, modifiers, per-object settings, height ranges, layer-height profiles or painting. Update Spoolroom or reload the page.`);
  return issues;

  function paintIssues(o: SliceObject) {
    for (const [k, v] of Object.entries(o.paint ?? {})) {
      if (!v) continue;
      if (v.length !== o.triangleCount) err("paint_mismatch", `${o.name}: ${k} painting doesn't match the model's triangles; paint again.`, o.id);
      else if (v.some((x) => x > (k === "material" ? 15 : 2))) err("paint_invalid", `${o.name}: invalid ${k} painting.`, o.id);
    }
  }
}

/** How far a skirt, brim or raft reaches beyond the model's footprint (mm). */
export function adhesionMargin(s: Pick<SliceRequest["settings"], "adhesion" | "skirtLoops" | "skirtDistance" | "brimWidth" | "lineWidth">): number {
  // Conservative: the engine's first-layer lines are wider than the default line width, and
  // travel and wipe moves around the skirt reach a little further (measured up to ~2 mm).
  const slop = 2;
  if (s.adhesion === "skirt") return s.skirtDistance + s.skirtLoops * s.lineWidth * 1.5 + slop;
  if (s.adhesion === "brim") return s.brimWidth + slop;
  // OrcaSlicer's raft expands 1.5 mm past the model by default.
  if (s.adhesion === "raft") return 1.5 + slop;
  return 0;
}

function boundsUnder(pos: Float32Array, m: Matrix4) {
  const e = m.elements;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const w = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
    for (let k = 0; k < 3; k++) {
      if (!Number.isFinite(w[k])) return null;
      if (w[k] < min[k]) min[k] = w[k];
      if (w[k] > max[k]) max[k] = w[k];
    }
  }
  return { min, max };
}

/** Stable JSON: keys sorted, numbers as written. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

/**
 * Hash of what determines the output apart from geometry and placement: printer profile,
 * settings and engine identity. Safe to store as metadata (it reveals nothing about the model).
 */
export function settingsHash(req: Pick<SliceRequest, "printer" | "settings" | "colors" | "materials">, engine: SlicerCapabilities["engine"]): string {
  const doc = canonical({ engine: { id: engine.id, version: engine.version, build: engine.build }, printer: req.printer.id, settings: req.settings, ...(req.colors?.changes.length ? { colors: req.colors } : {}), ...(req.materials ? { materials: req.materials } : {}) });
  return new Sha256().update(new TextEncoder().encode(doc)).digestHex();
}

/** Exact plate bounds of an object as it would be sliced (for UI previews of a request). */
export function sliceBounds(asset: MeshAsset, t: Transform) {
  return transformedBounds(asset.hull, t);
}

/** Calibration steps: known commands only, values within the printer's limits, heights on the model. */
export function validateCalibration(req: SliceRequest): RequestIssue[] {
  const out: RequestIssue[] = [];
  const err = (code: string, message: string) => out.push({ severity: "error", code, message });
  const c = req.calibration!;
  const p = req.printer;
  const s = req.settings;
  if (!Array.isArray(c.steps) || c.steps.length === 0 || c.steps.length > 13) { err("calibration_steps", "A calibration needs between 1 and 13 steps."); return out; }
  if (s.adaptiveLayers) err("calibration_layers", "Calibration needs uniform layers: turn variable layer height off.");
  const printed = req.objects.filter((o) => !o.role);
  if (printed.length !== 1) err("calibration_objects", "A calibration plate holds only its test model. Move other objects to another plate.");
  let top = -Infinity;
  for (const o of printed) {
    const m = o.matrix, q = o.positions;
    for (let i = 0; i < q.length; i += 3) top = Math.max(top, m[2] * q[i] + m[6] * q[i + 1] + m[10] * q[i + 2] + m[14]);
  }
  const range = p.catalog?.nozzleRange ?? MATERIAL_PRESETS[s.materialType].nozzleRange;
  let last = -Infinity;
  for (const st of c.steps) {
    if (!Number.isFinite(st.z) || !Number.isFinite(st.value)) { err("calibration_value", "A calibration step isn't a number."); continue; }
    if (st.z <= last) err("calibration_order", "Calibration steps must go upwards.");
    last = st.z;
    if (st.z < 0 || st.z >= Math.min(p.maxZ, top)) err("calibration_height", `A calibration step at ${st.z} mm is above the model.`);
    if (st.command === "M104") {
      if (st.value > p.maxNozzleTempC) err("calibration_temp", `${st.value} °C is above ${p.name}'s ${p.maxNozzleTempC} °C limit.`);
      else if (st.value < Math.max(150, range[0] - 10) || st.value > range[1] + 10) err("calibration_temp", `${st.value} °C is far outside the ${s.materialType} range of ${range[0]}–${range[1]} °C.`);
    } else if (st.command === "M221") {
      if (st.value < 50 || st.value > 150) err("calibration_flow", `A flow of ${st.value} % is outside 50–150 %.`);
    } else if (st.command === "M220") {
      if (st.value < 10 || st.value > 1000) err("calibration_speed", `A speed factor of ${st.value} % is outside 10–1000 %.`);
      else if (p.maxSpeedXY > 0 && (s.outerWallSpeed * st.value) / 100 > p.maxSpeedXY + 0.5)
        err("calibration_speed", `The step at ${st.z} mm would print at ${Math.round((s.outerWallSpeed * st.value) / 100)} mm/s; ${p.name} is limited to ${p.maxSpeedXY} mm/s.`);
    } else err("calibration_command", "Unknown calibration command.");
  }
  return out;
}


/**
 * A manual layer-height profile the engine will accept: z, height pairs from 0 to the object's
 * top, the first height equal to the first layer, every height within the printer's limits.
 * (The engine checks again and refuses, rather than silently replaces, a profile it can't use.)
 */
export function layerProfileIssues(p: number[], height: number, firstLayer: number, printer: { layerHeight: { min: number; max: number } }): string[] {
  const out: string[] = [];
  if (p.length < 4 || p.length % 2 || !p.every(Number.isFinite)) return ["the layer-height profile is malformed."];
  if (p[0] !== 0) out.push("the layer-height profile must start at the bottom (z = 0).");
  for (let i = 2; i < p.length; i += 2) if (p[i] <= p[i - 2]) { out.push("layer-height profile heights must increase."); break; }
  if (Math.abs(p[p.length - 2] - height) > 1e-3) out.push(`the layer-height profile must end at the top (${height.toFixed(3)} mm).`);
  if (Math.abs(p[1] - firstLayer) > 1e-9) out.push(`the first layer must be ${firstLayer} mm (the first layer height).`);
  const { min: lo, max: hi } = printer.layerHeight;
  for (let i = 3; i < p.length; i += 2) if (p[i] < lo - 1e-9 || p[i] > hi + 1e-9) { out.push(`layer heights must stay between ${lo} and ${hi} mm for this printer.`); break; }
  return out;
}

/**
 * A slicing printer profile for a registry printer + process + filament (docs/PRINTER_REGISTRY.md).
 * Shared by the browser and the compatibility harness, so what the harness verified is what runs.
 *
 * Temperature limits: upstream profiles don't state heater maximums. Spoolroom therefore limits
 * the nozzle to the filament preset's recommended range (never above 300 °C unless the vendor's
 * own preset asks for more) and the bed to 10 °C above the preset's own bed temperatures
 * (at most 120 °C). Settings outside those limits are refused; G-code that exceeds them is blocked.
 */
import { perToolValues } from "./classify";
import type { CatalogSlicing, SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { MaterialType, SettingId } from "@/lib/slicing/settings/schema";
import { deriveSettings, type Config, type Derived } from "./derive";
import type { CatalogMaterial, VariantSafety } from "./types";

export interface PrinterInputs {
  catalogVersion: string;
  variant: { id: string; name: string; displayName: string; model: string; nozzle: number; bed: { x0: number; y0: number; x1: number; y1: number }; maxZ: number; firmware: "marlin" | "marlin2" | "klipper"; excluded: [number, number][][]; filamentDiameter: number; safety: VariantSafety; materials: CatalogMaterial[]; multiMaterial?: { qualified: boolean; reason?: string } };
  process: { id: string; name: string; chain: string[] };
  filament: { id: string; name: string; material: CatalogMaterial; chain: string[]; nozzleRange: [number, number]; templateCommands: string[] };
  machineChain: string[];
  /** Merged configs of the three chains (derive.ts mergeChain). */
  configs: { machine: Config; process: Config; filament: Config };
  /** Settings with a non-representable profile value that the user has explicitly set. */
  touched?: SettingId[];
  /**
   * A custom or imported profile (no pinned upstream files): the engine gets these resolved configs
   * themselves instead of the chains. Every check is the same.
   */
  inline?: boolean;
  /** A user's own temperature limits (custom printers), never above the absolute ceilings. */
  limits?: { nozzleC?: number; bedC?: number };
}

export const NOZZLE_CEILING_C = 300;
export const BED_CEILING_C = 120;

export function catalogPrinter(p: PrinterInputs): { printer: SlicingPrinterProfile; derived: Derived } {
  const v = p.variant;
  const s = v.safety;
  const derived = deriveSettings(p.configs.machine, p.configs.process, p.configs.filament, p.filament.material as MaterialType, s.bedType);
  const b = derived.settings;
  const [lo, hi] = p.filament.nozzleRange;
  const rangeHigh = Number.isFinite(hi) && hi > 0 ? Math.min(hi, NOZZLE_CEILING_C) : NOZZLE_CEILING_C;
  // Limits: the filament's range and the settings, plus what the manufacturer's own templates set
  // for this machine — never above the absolute ceilings.
  const maxNozzle0 = Math.max(rangeHigh, b.nozzleTemp, b.nozzleTempFirstLayer, Math.min(s.templateNozzleC ?? 0, NOZZLE_CEILING_C));
  const maxBed0 = Math.max(Math.min(BED_CEILING_C, Math.max(b.bedTemp, b.bedTempFirstLayer, 50) + 10), b.bedTemp, b.bedTempFirstLayer, Math.min(s.templateBedC ?? 0, BED_CEILING_C));
  // A custom printer's own stated limits only ever lower these.
  const maxNozzle = p.limits?.nozzleC ? Math.min(maxNozzle0, p.limits.nozzleC) : maxNozzle0;
  const maxBed = p.limits?.bedC ? Math.min(maxBed0, p.limits.bedC) : maxBed0;
  const cmds = new Set(s.templateCommands);
  const levelling = [
    s.startMacro ? `The start G-code calls the printer's ${s.startMacro} macro, which homes, heats and levels as configured on the printer itself — Spoolroom can't see what it does.` : "",
    !s.startMacro && cmds.has("G29") ? "The start G-code probes the bed (G29)." : "",
    !s.startMacro && cmds.has("M420") ? "The start G-code loads a bed mesh saved on the printer (M420)." : "",
    !s.startMacro && !cmds.has("G29") && !cmds.has("M420") && !cmds.has("BED_MESH_CALIBRATE") ? "The start G-code doesn't level the bed: level it the way you normally do before printing." : "",
  ].filter(Boolean).join(" ");
  const catalog: CatalogSlicing = {
    ...(p.inline ? { inline: p.configs } : {}),
    // v2.7.2: several tools — the per-extruder options normalised to the tool count, as desktop does.
    ...(s.tools && s.tools.kind !== "single" ? { perTool: perToolValues(p.configs.machine, s.tools.count) } : {}),
    catalogVersion: p.catalogVersion,
    variantId: v.id,
    processId: p.process.id,
    filamentId: p.filament.id,
    processName: p.process.name,
    filamentName: p.filament.name,
    chains: { machine: p.machineChain, process: p.process.chain, filament: p.filament.chain },
    corrections: { use_relative_e_distances: s.relativeE ? "1" : "0", curr_bed_type: s.bedType },
    bedType: s.bedType,
    base: b,
    touched: (p.touched ?? []).filter((f) => derived.foreign[f] !== undefined),
    firmware: v.firmware,
    excluded: v.excluded,
    templateCommands: [...new Set([...s.templateCommands, ...p.filament.templateCommands])].sort(),
    templateMoves: s.templateMoves,
    startMacro: s.startMacro,
    relativeE: s.relativeE,
    nozzleRange: [Number.isFinite(lo) ? lo : 0, Number.isFinite(hi) ? hi : maxNozzle],
  };
  const printer: SlicingPrinterProfile = {
    id: `catalog:${v.id}|${p.process.id}|${p.filament.id}`,
    name: v.displayName,
    model: v.model,
    bedX: v.bed.x1 - v.bed.x0,
    bedY: v.bed.y1 - v.bed.y0,
    maxZ: v.maxZ,
    origin: "front_left",
    ...(v.bed.x0 !== 0 || v.bed.y0 !== 0 ? { bedMin: [v.bed.x0, v.bed.y0] as [number, number] } : {}),
    nozzleMm: v.nozzle,
    filamentDiameterMm: b.filamentDiameter || v.filamentDiameter,
    flavor: v.firmware === "klipper" ? "klipper" : "marlin",
    firmware: v.firmware === "klipper" ? "Klipper" : v.firmware === "marlin2" ? "Marlin 2" : "Marlin",
    extruder: "One extruder",
    maxNozzleTempC: maxNozzle,
    maxBedTempC: maxBed,
    maxSpeedXY: s.maxSpeedXY,
    speedLimitSource: "the profile's machine limits",
    maxAccelExtruding: s.maxAccel > 0 ? Math.max(s.maxAccel, b.acceleration) : 0,
    layerHeight: s.layerHeight,
    levelling,
    materials: v.materials as MaterialType[],
    engineProfile: { orcawasm: "catalog" },
    ...(s.filamentChange && s.filamentChange.kind !== "none" ? { filamentChange: s.filamentChange } : {}),
    ...(s.tools && s.tools.kind !== "single" ? { tools: s.tools, multiMaterial: v.multiMaterial ?? { qualified: false, reason: "Not tested with several materials yet." } } : {}),
    provenance: `OrcaSlicer v2.4.2 profiles “${v.name}”, “${p.process.name}” and “${p.filament.name}” (resources/profiles, commit 8500fcd).`,
    catalog,
  };
  return { printer, derived };
}

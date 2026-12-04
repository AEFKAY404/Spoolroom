/**
 * Prototype fixtures for the slicer-controls design exploration (not used by Studio).
 *
 * The printers below are copied from the pinned printer catalog (profiles/catalog/index.json
 * and public/profiles/orca-2.4.2/f/<detail>.json): ids, nozzles, volumes, materials and the
 * upstream process list (label + layer height) are the catalog's own values. The reviewed
 * Sovol SV06 uses Spoolroom's built-in quality presets (QUALITY_PRESETS) instead of processes,
 * exactly as Studio does today.
 */
import { QUALITY_PRESETS, type QualityPresetId } from "@/lib/slicing/settings/presets";
import type { MaterialType } from "@/lib/slicing/settings/schema";

export interface QualityOption {
  id: string;
  /** Human name shown in the UI. */
  name: string;
  layerHeight: number;
  /** Reviewed SV06 presets map onto QUALITY_PRESETS; catalog processes onto an upstream preset. */
  preset?: QualityPresetId;
}

export interface ProtoPrinter {
  id: string;
  model: string;
  /** Short name for tight toolbars. */
  short: string;
  nozzle: number;
  volume: [number, number, number];
  firmware: string;
  reviewed: boolean;
  materials: MaterialType[];
  qualities: QualityOption[];
  defaultQuality: string;
}

/** Plain-language names for upstream process labels ("0.08 mm SuperDetail" → "Super detail"). */
const NAME: Record<string, string> = { SuperDetail: "Super detail", Fine: "Fine", Optimal: "Optimal", Standard: "Standard", Draft: "Draft", "High-Speed": "High speed" };
const proc = (id: string, label: string, lh: number): QualityOption => ({ id, name: NAME[label.replace(/^[\d.]+ mm /, "")] ?? label, layerHeight: lh });

const sv06Qualities: QualityOption[] = (["draft", "standard", "fine"] as QualityPresetId[]).map((k) => ({ id: k, name: QUALITY_PRESETS[k].label, layerHeight: QUALITY_PRESETS[k].values.layerHeight, preset: k }));

export const PRINTERS: ProtoPrinter[] = [
  {
    id: "sovol-sv06-0.4-nozzle", model: "Sovol SV06", short: "SV06", nozzle: 0.4, volume: [220, 220, 250], firmware: "Marlin", reviewed: true,
    materials: ["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA"], qualities: sv06Qualities, defaultQuality: "standard",
  },
  {
    id: "sovol-sv06-0.4-high-speed-nozzle", model: "Sovol SV06", short: "SV06 HS", nozzle: 0.4, volume: [220, 220, 250], firmware: "Marlin", reviewed: false,
    materials: ["PLA", "PETG", "TPU"], qualities: [proc("sovol/0.20mm-high-speed-sovol-sv06", "0.20 mm High-Speed", 0.2)], defaultQuality: "sovol/0.20mm-high-speed-sovol-sv06",
  },
  {
    id: "creality-k1-0.4-nozzle", model: "Creality K1", short: "K1", nozzle: 0.4, volume: [220, 220, 250], firmware: "Klipper", reviewed: false,
    materials: ["PLA", "PETG", "ABS", "ASA", "TPU", "PC"],
    qualities: [
      proc("creality/0.24mm-draft-creality-k1-0.4-nozzle", "0.24 mm Draft", 0.24),
      proc("creality/0.20mm-standard-creality-k1-0.4-nozzle", "0.20 mm Standard", 0.2),
      proc("creality/0.16mm-optimal-creality-k1-0.4-nozzle", "0.16 mm Optimal", 0.16),
      proc("creality/0.12mm-fine-creality-k1-0.4-nozzle", "0.12 mm Fine", 0.12),
      proc("creality/0.08mm-superdetail-creality-k1-0.4-nozzle", "0.08 mm SuperDetail", 0.08),
    ],
    defaultQuality: "creality/0.20mm-standard-creality-k1-0.4-nozzle",
  },
  {
    id: "creality-k1-0.6-nozzle", model: "Creality K1", short: "K1", nozzle: 0.6, volume: [220, 220, 250], firmware: "Klipper", reviewed: false,
    materials: ["PLA", "PETG", "ABS", "ASA", "TPU", "PC"],
    qualities: [
      proc("creality/0.36mm-draft-creality-k1-0.6-nozzle", "0.36 mm Draft", 0.36),
      proc("creality/0.30mm-standard-creality-k1-0.6-nozzle", "0.30 mm Standard", 0.3),
      proc("creality/0.24mm-optimal-creality-k1-0.6-nozzle", "0.24 mm Optimal", 0.24),
    ],
    defaultQuality: "creality/0.30mm-standard-creality-k1-0.6-nozzle",
  },
];

export const printerById = (id: string) => PRINTERS.find((p) => p.id === id) ?? PRINTERS[0];
/** Other nozzles of the same machine model. */
export const nozzlesOf = (p: ProtoPrinter) => PRINTERS.filter((x) => x.model === p.model && x.short.replace(" HS", "") === p.short.replace(" HS", ""));

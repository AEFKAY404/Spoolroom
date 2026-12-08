/**
 * The print-settings controller: one object, built by useSlicing from the live settings state,
 * that the configuration capsule, the machine popover and both settings views read and change.
 * Nothing here keeps a copy of a setting: every value is read from `settings` (preset + the
 * person's changes), and every change goes through the same functions the engine request is
 * built from. Recommended and Custom are two views of this one object.
 */
import type { Field, MaterialType, PrintSettings, SettingId } from "@/lib/slicing/settings/schema";
import type { SettingIssue } from "@/lib/slicing/settings/validate";

export type SettingsView = "recommended" | "custom";
/** A Recommended section (and the summary item that opens it). */
export type SectionFocus = "quality" | "strength" | "supports" | "adhesion";

export interface QualityOption {
  id: string;
  /** Human name: "Standard", "Fine", "Super detail"… */
  name: string;
  layerHeight: number;
  title: string;
}

export interface Choice {
  id: string;
  label: string;
  detail?: string;
  disabled?: boolean;
  title?: string;
}

export interface MachineInfo {
  /** Full name, e.g. "Creality K1 (0.4 nozzle)". */
  name: string;
  /** Model without the nozzle, e.g. "Creality K1". */
  model: string;
  /** Short name for tight toolbars, e.g. "K1". */
  short: string;
  nozzle: number;
  firmware: string | null;
  volume: [number, number, number] | null;
  /** G-code from this profile hasn't been validated on a physical printer. */
  experimental: boolean;
  /** "loading" while a catalog printer's profile is fetched. */
  status: "ready" | "loading" | "error" | "none";
}

export interface SettingsCtl {
  settings: PrintSettings;
  /** Experience & Learn: opens Print intent (a goal → fixed setting changes, confirmed first). */
  openIntent?: () => void;
  /** The preset values (what "modified" compares against and Reset restores). */
  base: PrintSettings;
  issues: SettingIssue[];
  modified: (id: SettingId) => boolean;
  modCount: number;
  setField: <K extends SettingId>(id: K, v: PrintSettings[K]) => void;
  resetField: (id: SettingId) => void;
  /** Resets several fields at once (a section's Reset). */
  resetFields: (ids: readonly SettingId[]) => void;
  /** Resets every change, with Undo. */
  resetAll: () => void;

  qualities: QualityOption[];
  quality: QualityOption | null;
  chooseQuality: (id: string) => void;
  /** Layer heights the printer's profile allows for this nozzle. */
  layerRange: { min: number; max: number };

  material: MaterialType;
  materials: { value: MaterialType; disabled?: boolean; title?: string }[];
  chooseMaterial: (m: MaterialType) => void;

  machine: MachineInfo;
  /** Nozzles of the same model (catalog printers). */
  nozzles: Choice[];
  nozzleId: string | null;
  /** Printers to pick from directly (recent catalog printers, or the household's printers). */
  printers: Choice[];
  printerId: string | null;
  choosePrinter: (id: string) => void;
  /** Opens the full catalog selector (public slicer). */
  browsePrinters?: () => void;

  /** Household: the spool the slice is for (diameter and density come from it). */
  spool?: { options: Choice[]; id: string | null; choose: (id: string | null) => void; note: string | null };
  /** Guests: where filament diameter and density come from. */
  filamentNote: string | null;
  /** Material notes and mismatches, shown with the material. */
  notes: string[];
  /** A profile value Spoolroom can't represent exactly (catalog printers). */
  profileNote: (id: SettingId) => string | null;
  /** Settings restored from a registered print. */
  restoredFrom: string | null;

  /** Every setting the engine supports, in schema order (Custom). */
  fields: Field[];
  /** The enum options the engine accepts for a field. */
  optionsFor: (f: Field & { kind: "enum" }) => { value: string; label: string }[];

  /** Named settings saved in this browser (the reviewed SV06's built-in presets only). */
  saved: null | {
    list: { name: string; quality: string }[];
    save: (name: string) => void;
    apply: (name: string) => void;
    remove: (name: string) => void;
  };
}

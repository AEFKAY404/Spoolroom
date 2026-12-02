/**
 * Lightweight summaries of slicing results, for comparing consecutive slices without keeping
 * their G-code (docs/PRINT_CONFIGURATION.md → "Comparing slices"). A summary holds numbers and
 * settings only — no geometry, no G-code.
 */
import { FEATURES } from "@/lib/toolpath/features";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import { FIELD_BY_ID, type PrintSettings, type SettingId } from "./settings/schema";

export interface SliceSummary {
  id: number;
  at: string;
  settings: PrintSettings;
  settingsHash: string;
  /** Spoolroom's own analysis of the G-code (what accounting would use). */
  filamentMm: number | null;
  massG: number | null;
  durationS: number | null;
  layers: number | null;
  /** Filament laid down per feature group, from the toolpath (mm). */
  byGroup: Partial<Record<"walls" | "infill" | "support" | "adhesion" | "purge" | "other", number>>;
  /** What the engine reported, kept apart (never used for accounting). */
  engine: { printTimeS?: number; filamentLengthMm?: number; filamentMassG?: number };
  gcodeBytes: number;
}

export function groupsFromToolpath(s: ToolpathSummary | null): SliceSummary["byGroup"] {
  const out: SliceSummary["byGroup"] = {};
  if (!s) return out;
  s.featureMm.forEach((mm, id) => {
    const g = FEATURES[id]?.group ?? "other";
    if (mm > 0) out[g] = (out[g] ?? 0) + mm;
  });
  if (s.stationaryMm > 0) out.purge = (out.purge ?? 0) + s.stationaryMm;
  return out;
}

export interface SettingChange {
  id: SettingId;
  label: string;
  from: string;
  to: string;
}

const fmt = (id: SettingId, v: PrintSettings[SettingId]) => {
  const f = FIELD_BY_ID.get(id);
  if (!f) return String(v);
  if (f.kind === "bool") return v ? "on" : "off";
  if (f.kind === "enum") return f.options.find((o) => o.value === v)?.label ?? String(v);
  return `${v}${f.unit && f.unit !== "loops" && f.unit !== "layers" ? (f.unit === "%" ? "%" : ` ${f.unit}`) : ""}`;
};

export function settingChanges(a: PrintSettings, b: PrintSettings): SettingChange[] {
  const out: SettingChange[] = [];
  for (const id of Object.keys(b) as (keyof PrintSettings)[]) {
    if (id === "version") continue;
    if (a[id] !== b[id]) out.push({ id, label: FIELD_BY_ID.get(id)?.label ?? id, from: fmt(id, a[id]), to: fmt(id, b[id]) });
  }
  return out;
}

export interface Delta {
  label: string;
  from: number | null;
  to: number | null;
  /** Relative change (to/from − 1), null when either side is missing or zero. */
  ratio: number | null;
  unit: "g" | "m" | "s" | "layers";
}

export function compareSummaries(prev: SliceSummary, next: SliceSummary): { deltas: Delta[]; changes: SettingChange[] } {
  const d = (label: string, from: number | null | undefined, to: number | null | undefined, unit: Delta["unit"]): Delta => ({
    label, unit, from: from ?? null, to: to ?? null, ratio: from && to !== null && to !== undefined ? to / from - 1 : null,
  });
  return {
    deltas: [
      d("Filament", prev.massG, next.massG, "g"),
      d("Print time", prev.durationS, next.durationS, "s"),
      d("Layers", prev.layers, next.layers, "layers"),
      d("Support", prev.byGroup.support ?? 0, next.byGroup.support ?? 0, "m"),
    ],
    changes: settingChanges(prev.settings, next.settings),
  };
}

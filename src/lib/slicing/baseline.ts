/**
 * Comparison baseline (v2.4): an immutable snapshot of one slice — what was sliced (plate,
 * geometry revision), how (printer, nozzle, material, settings, engine), and what came out
 * (statistics, check results, the G-code file itself for viewing). A baseline is for
 * comparing only: it is never the current, downloadable G-code.
 */
import { settingChanges, type SettingChange } from "./compare";
import type { PrintSettings } from "./settings/schema";

export interface BaselineStats {
  durationS: number | null;
  filamentMm: number | null;
  grams: number | null;
  layers: number | null;
  supportG: number | null;
  /** v2.7.2 (multi-material slices): prime tower / purge filament, tool changes, filament per material. */
  purgeG?: number | null;
  toolChanges?: number | null;
  materialsG?: number[] | null;
}

export interface Baseline {
  readonly id: string;
  readonly at: string;
  readonly plateId: string;
  readonly plateName: string;
  /** Identity of the geometry on the plate (objects, their source files and transforms). */
  readonly geometryKey: string;
  readonly printer: { readonly id: string; readonly name: string; readonly nozzleMm: number };
  readonly material: string;
  readonly settings: Readonly<PrintSettings>;
  readonly engine: { readonly id: string; readonly version: string; readonly build: string };
  readonly calibration: string | null;
  readonly stats: Readonly<BaselineStats>;
  readonly checks: { readonly failed: number; readonly warned: number; readonly total: number };
  /** The baseline's G-code, for viewing only. */
  readonly file: File;
}

/** Freezes a snapshot (and its nested plain objects) so nothing can change it later. */
export function freezeBaseline(b: Baseline): Baseline {
  const deep = <T>(o: T): T => {
    if (o && typeof o === "object" && !(o instanceof Blob) && !Object.isFrozen(o)) {
      for (const v of Object.values(o as Record<string, unknown>)) deep(v);
      Object.freeze(o);
    }
    return o;
  };
  return deep({ ...b, settings: { ...b.settings }, stats: { ...b.stats }, printer: { ...b.printer }, engine: { ...b.engine }, checks: { ...b.checks } });
}

export interface CompareRow { key: string; label: string; base: number | null; cur: number | null; diff: number | null; pct: number | null }

export interface Comparison {
  rows: CompareRow[];
  changes: SettingChange[];
  /** Why the comparison may mean less than it seems (different geometry, printer, material, engine, plate). */
  caveats: string[];
}

export function compareWithBaseline(b: Baseline, cur: { plateId: string; geometryKey: string; printerId: string; material: string; engineVersion: string; settings: PrintSettings; stats: BaselineStats; calibration: string | null }): Comparison {
  const row = (key: "durationS" | "grams" | "layers" | "supportG" | "purgeG" | "toolChanges", label: string): CompareRow => {
    const base = b.stats[key] ?? null, c = cur.stats[key] ?? null;
    const diff = base !== null && c !== null ? c - base : null;
    return { key, label, base, cur: c, diff, pct: diff !== null && base ? diff / base : null };
  };
  const caveats: string[] = [];
  if (cur.geometryKey !== b.geometryKey) caveats.push("The models changed since the baseline (added, removed, moved, scaled or edited, or their own settings, parts, height ranges, layer heights or painting changed): differences don't come from the plate settings alone.");
  if (cur.plateId !== b.plateId) caveats.push(`This is a different plate from the baseline's (${b.plateName}).`);
  if (cur.printerId !== b.printer.id) caveats.push(`The printer changed (baseline: ${b.printer.name}).`);
  if (cur.material !== b.material) caveats.push(`The material changed (baseline: ${b.material}).`);
  if (cur.engineVersion !== b.engine.version) caveats.push(`The baseline was sliced by another engine version (${b.engine.version}).`);
  if ((cur.calibration ?? null) !== (b.calibration ?? null)) caveats.push("One of the two is a calibration test.");
  return {
    rows: [row("durationS", "Print time"), row("grams", "Filament"), row("layers", "Layers"), row("supportG", "Supports"),
      // Multi-material: purge, tool changes and each material, when either slice has them.
      ...(b.stats.purgeG != null || cur.stats.purgeG != null ? [row("purgeG", "Purge (tower)"), row("toolChanges", "Tool changes")] : []),
      ...Array.from({ length: Math.max(b.stats.materialsG?.length ?? 0, cur.stats.materialsG?.length ?? 0) }, (_, i): CompareRow => {
        const base = b.stats.materialsG?.[i] ?? null, c = cur.stats.materialsG?.[i] ?? null;
        const diff = base !== null && c !== null ? c - base : null;
        return { key: `material${i + 1}`, label: `Material ${i + 1}`, base, cur: c, diff, pct: diff !== null && base ? diff / base : null };
      })],
    changes: settingChanges(b.settings as PrintSettings, cur.settings),
    caveats,
  };
}

/** Geometry identity of a plate: each visible object's source, geometry and transform. */
export function geometryKey(objects: { assetSha: string; assetId: string; transform: unknown; visible: boolean; model?: unknown }[]): string {
  // v2.6: `model` (volumes' roles, per-object settings, ranges, layer profile, painting) counts as
  // part of what was sliced, so the comparison says when those changed too.
  return JSON.stringify(objects.filter((o) => o.visible).map((o) => (o.model === undefined ? [o.assetSha, o.assetId, o.transform] : [o.assetSha, o.assetId, o.transform, o.model])).sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
}

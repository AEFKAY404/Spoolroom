/**
 * Spoolroom Lab (v2.4): controlled slicing experiments. One parameter varies over a list of
 * values; everything else stays exactly as it was. Each candidate is an immutable settings
 * snapshot, sliced by the real engine and checked like any slice. Results are measurements of
 * the generated G-code (time, filament, supports, layers) — never predictions, and never a
 * statement about strength.
 */
import { classifyFeature, FEATURES } from "@/lib/toolpath/features";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { FIELD_BY_ID, type PrintSettings } from "@/lib/slicing/settings/schema";
import { validateSettings, type SettingsSupport } from "@/lib/slicing/settings/validate";
import type { PurgeSettings } from "@/lib/slicing/multi-material";

export type LabParamId = "infillDensity" | "infillPattern" | "wallLoops" | "layerHeight" | "supports" | "supportSpacing" | "speed" | "flushMultiplier" | "towerWidth" | "flushInto" | "primeVolume";

export interface LabParam {
  id: LabParamId;
  label: string;
  kind: "number" | "choice";
  unit: string;
  /** Default range for this printer and settings. */
  range?: (s: PrintSettings, p: SlicingPrinterProfile) => { start: number; end: number; step: number; min: number; max: number };
  choices?: (s: PrintSettings) => { value: string; label: string }[];
  /** The settings for one value (only the parameter's own settings change). */
  apply: (s: PrintSettings, v: number | string) => Partial<PrintSettings>;
  /** The base settings' value, to mark it among the candidates. */
  current: (s: PrintSettings) => number | string;
  format: (v: number | string) => string;
  /**
   * v2.7.2: a purge parameter of a multi-material plate: varies the plate's purge settings, not
   * the print settings (offered only for plates with several materials).
   */
  purge?: { apply: (v: number | string) => Partial<PurgeSettings>; current: (p: PurgeSettings) => number | string | null;
    /** Which printers it changes anything on (measured: flush settings act on single-nozzle changers only). */
    tools: "changer" | "multi-extruder" | "any" };
}

const SPEED_KEYS = ["outerWallSpeed", "innerWallSpeed", "infillSpeed", "topSurfaceSpeed"] as const;

export const LAB_PARAMS: LabParam[] = [
  { id: "infillDensity", label: "Infill density", kind: "number", unit: "%", range: () => ({ start: 10, end: 40, step: 10, min: 0, max: 100 }), apply: (_s, v) => ({ infillDensity: Number(v) }), current: (s) => s.infillDensity, format: (v) => `${v}%` },
  { id: "infillPattern", label: "Infill pattern", kind: "choice", unit: "", choices: () => (FIELD_BY_ID.get("infillPattern") as { options: { value: string; label: string }[] }).options, apply: (_s, v) => ({ infillPattern: v as PrintSettings["infillPattern"] }), current: (s) => s.infillPattern, format: (v) => (FIELD_BY_ID.get("infillPattern") as { options: { value: string; label: string }[] }).options.find((o) => o.value === v)?.label ?? String(v) },
  { id: "wallLoops", label: "Walls", kind: "number", unit: "", range: () => ({ start: 2, end: 5, step: 1, min: 1, max: 10 }), apply: (_s, v) => ({ wallLoops: Math.round(Number(v)) }), current: (s) => s.wallLoops, format: (v) => `${v} wall${Number(v) === 1 ? "" : "s"}` },
  {
    id: "layerHeight", label: "Layer height", kind: "number", unit: "mm",
    range: (_s, p) => ({ start: Math.max(p.layerHeight.min, 0.12), end: Math.min(p.layerHeight.max, p.nozzleMm * 0.75), step: 0.04, min: p.layerHeight.min, max: Math.min(p.layerHeight.max, p.nozzleMm * 0.8) }),
    apply: (s, v) => ({ layerHeight: Number(v), firstLayerHeight: Math.max(s.firstLayerHeight, Math.min(Number(v), s.firstLayerHeight)) }),
    current: (s) => s.layerHeight, format: (v) => `${Number(v).toFixed(2)} mm`,
  },
  {
    id: "supports", label: "Supports", kind: "choice", unit: "",
    choices: () => [{ value: "off", label: "Off" }, { value: "normal", label: "Normal" }, { value: "tree", label: "Tree" }],
    apply: (_s, v) => (v === "off" ? { supportEnabled: false } : { supportEnabled: true, supportType: v as PrintSettings["supportType"] }),
    current: (s) => (s.supportEnabled ? s.supportType : "off"), format: (v) => ({ off: "No supports", normal: "Normal supports", tree: "Tree supports" } as Record<string, string>)[String(v)] ?? String(v),
  },
  { id: "supportSpacing", label: "Support density (line spacing)", kind: "number", unit: "mm", range: () => ({ start: 1.5, end: 3.5, step: 0.5, min: 0.5, max: 10 }), apply: (_s, v) => ({ supportEnabled: true, supportSpacing: Number(v) }), current: (s) => s.supportSpacing, format: (v) => `${v} mm spacing` },
  {
    id: "speed", label: "Print speed (walls, infill, top)", kind: "number", unit: "%",
    range: () => ({ start: 80, end: 120, step: 10, min: 25, max: 200 }),
    apply: (s, v) => Object.fromEntries(SPEED_KEYS.map((k) => [k, Math.round((s[k] * Number(v)) / 100)])) as Partial<PrintSettings>,
    current: () => 100, format: (v) => `${v}% speed`,
  },
  // v2.7.2: purge-waste comparison on multi-material plates (same geometry, materials and settings).
  {
    id: "flushMultiplier", label: "Purge: flush multiplier", kind: "number", unit: "×", range: () => ({ start: 0.5, end: 1, step: 0.25, min: 0.1, max: 3 }),
    apply: () => ({}), current: () => 1, format: (v) => `${v}× flush`,
    purge: { apply: (v) => ({ flushMultiplier: Number(v) }), current: (p) => p.flushMultiplier, tools: "changer" },
  },
  {
    id: "towerWidth", label: "Purge: prime tower width", kind: "number", unit: "mm", range: () => ({ start: 20, end: 50, step: 10, min: 5, max: 200 }),
    apply: () => ({}), current: () => 35, format: (v) => `${v} mm tower`,
    purge: { apply: (v) => ({ towerWidth: Number(v) }), current: (p) => p.towerWidth, tools: "any" },
  },
  {
    id: "flushInto", label: "Purge: where the purge goes", kind: "choice", unit: "",
    choices: () => [{ value: "tower", label: "Tower only" }, { value: "infill", label: "Into infill" }, { value: "both", label: "Into infill and support" }],
    apply: () => ({}), current: () => "tower", format: (v) => ({ tower: "Purge in tower", infill: "Purge into infill", both: "Purge into infill + support" } as Record<string, string>)[String(v)] ?? String(v),
    purge: { apply: (v) => ({ flushIntoInfill: v !== "tower", flushIntoSupport: v === "both" }), current: (p) => (p.flushIntoSupport ? "both" : p.flushIntoInfill ? "infill" : "tower"), tools: "changer" },
  },
  {
    id: "primeVolume", label: "Purge: prime per tool change", kind: "number", unit: "mm³", range: () => ({ start: 15, end: 45, step: 10, min: 5, max: 300 }),
    apply: () => ({}), current: () => 45, format: (v) => `${v} mm³ prime`,
    purge: { apply: (v) => ({ primeVolume: Number(v) }), current: (p) => p.primeVolume ?? null, tools: "multi-extruder" },
  },
];

export const MAX_CANDIDATES = 12;

/** Numeric values from start to end by step (either direction), within limits, at most `max`. */
export function sweep(start: number, end: number, step: number, max = MAX_CANDIDATES): number[] {
  if (![start, end, step].every(Number.isFinite) || step <= 0) return [];
  const dir = end >= start ? 1 : -1;
  const out: number[] = [];
  for (let v = start; dir > 0 ? v <= end + 1e-9 : v >= end - 1e-9; v += dir * step) {
    out.push(Math.round(v * 1000) / 1000);
    if (out.length >= max) break;
  }
  return out;
}

export interface LabCandidate {
  readonly id: string;
  readonly value: number | string;
  readonly label: string;
  /** The full settings this candidate slices with (frozen). */
  readonly settings: Readonly<PrintSettings>;
  readonly isCurrent: boolean;
  /** v2.7.2: purge settings this candidate changes (purge parameters only). */
  readonly purge?: Readonly<Partial<PurgeSettings>>;
  /** Why it can't be sliced (settings validation), if so. */
  readonly invalid: string | null;
}

export function buildCandidates(param: LabParam, values: (number | string)[], base: PrintSettings, printer: SlicingPrinterProfile, support: SettingsSupport, purgeBase?: PurgeSettings | null): LabCandidate[] {
  if (param.purge && !purgeBase) return [];
  const cur = param.purge ? param.purge.current(purgeBase!) : param.current(base);
  return values.slice(0, MAX_CANDIDATES).map((v, i) => {
    const settings = Object.freeze({ ...base, ...param.apply(base, v) }) as PrintSettings;
    const errors = validateSettings(settings, printer, support).filter((x) => x.severity === "error");
    const purge = param.purge ? Object.freeze(param.purge.apply(v)) : undefined;
    return Object.freeze({ id: `c${i}`, value: v, label: param.format(v), settings, isCurrent: v === cur, invalid: errors.length ? errors[0].message : null, ...(purge ? { purge } : {}) });
  });
}

export interface LabMeasure {
  timeS: number | null;
  grams: number | null;
  supportG: number;
  /** v2.7.2: prime tower / purge filament (g), from the G-code's tower feature. */
  purgeG: number;
  layers: number | null;
  /** G-code checks: failures block, warnings are listed. */
  failed: number;
  warned: number;
}

/**
 * Filament per feature from G-code text (mm), for the support share. Follows the same `;TYPE:`
 * labels as Preview; extrusion in relative (M83) or absolute (M82) mode.
 */
export function featureFilament(text: string): number[] {
  const out = new Array(FEATURES.length).fill(0);
  let feature = 0, rel = false, e = 0;
  let i = 0;
  while (i < text.length) {
    let j = text.indexOf("\n", i);
    if (j < 0) j = text.length;
    const c0 = text.charCodeAt(i);
    if (c0 === 59 /* ; */) {
      if (text.startsWith(";TYPE:", i)) feature = classifyFeature(text.slice(i + 6, j).trim());
    } else if (c0 === 71 /* G */ || c0 === 77 /* M */) {
      const line = text.slice(i, j);
      if (line.startsWith("M83")) rel = true;
      else if (line.startsWith("M82")) rel = false;
      else if (line.startsWith("G92")) { const m = / E(-?[\d.]+)/.exec(line); if (m) e = Number(m[1]); }
      else if (line.startsWith("G1 ") || line.startsWith("G0 ")) {
        const m = / E(-?[\d.]+)/.exec(line);
        if (m) {
          const v = Number(m[1]);
          const d = rel ? v : v - e;
          if (!rel) e = v;
          if (d > 0 && /[XY]/.test(line.split(";")[0])) out[feature] += d;
        }
      }
    }
    i = j + 1;
  }
  return out;
}

/** Indices of candidates no other candidate beats on both time and filament (both measured). */
export function nonDominated(points: ({ timeS: number; grams: number } | null)[]): Set<number> {
  const out = new Set<number>();
  points.forEach((p, i) => {
    if (!p) return;
    const dominated = points.some((q, j) => q && j !== i && q.timeS <= p.timeS && q.grams <= p.grams && (q.timeS < p.timeS || q.grams < p.grams));
    if (!dominated) out.add(i);
  });
  return out;
}

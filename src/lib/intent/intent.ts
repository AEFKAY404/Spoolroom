/**
 * Print Intent (Experience & Learn): a stated goal mapped to fixed, documented setting changes —
 * never inferred, never AI. Each rule reads only the printer's limits and the current settings,
 * so the same inputs always give the same plan. Values stay inside the printer profile's ranges and
 * are checked like any other change before they can be applied. Nothing here promises strength or
 * print success.
 */
import { FIELD_BY_ID, type PrintSettings, type SettingId } from "@/lib/slicing/settings/schema";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { validateSettings, type SettingIssue, type SettingsSupport } from "@/lib/slicing/settings/validate";

export type IntentId = "decorative" | "functional" | "prototype" | "fine-detail" | "flexible" | "economy";

export interface IntentChange { id: SettingId; to: PrintSettings[SettingId]; why: string }
export interface Intent {
  id: IntentId;
  title: string;
  goal: string;
  tradeoffs: string[];
  limits: string;
  /** Settings this intent deliberately leaves alone (shown as unchanged). */
  keeps: SettingId[];
  rules: (s: PrintSettings, p: SlicingPrinterProfile) => IntentChange[] | { unavailable: string };
}

const clampLayer = (h: number, p: SlicingPrinterProfile) => Math.round(Math.min(p.layerHeight.max, p.nozzleMm * 0.75, Math.max(p.layerHeight.min, h)) * 100) / 100;
const slower = (v: number, f: number, floor: number) => Math.max(floor, Math.round(v * f));

export const INTENTS: Intent[] = [
  {
    id: "decorative", title: "Decorative model", goal: "A smooth, good-looking surface; strength matters less.",
    tradeoffs: ["Longer print: thinner layers.", "Less strength: fewer walls and little infill."], limits: "Surface finish also depends on the filament, cooling and the printer's mechanics.",
    keeps: ["materialType", "nozzleTemp", "supportEnabled", "adhesion"],
    rules: (s, p) => [
      { id: "layerHeight", to: clampLayer(0.12, p), why: "Thinner layers smooth curves and slopes." },
      { id: "wallLoops", to: 2, why: "Two walls are enough for a part that isn't loaded." },
      { id: "infillDensity", to: 10, why: "Infill only has to hold up the top surfaces." },
      { id: "topLayers", to: Math.max(s.topLayers, 6), why: "More top layers close fine layers without pillowing." },
      { id: "seamPosition", to: "back", why: "Hides the seam at the back of the part." },
    ],
  },
  {
    id: "functional", title: "Functional part", goal: "A tougher part for brackets, clips and fittings.",
    tradeoffs: ["More filament and time.", "Strength depends far more on orientation and material than on these settings alone."], limits: "Spoolroom can't predict mechanical strength; test functional parts before relying on them.",
    keeps: ["materialType", "layerHeight", "supportEnabled", "adhesion"],
    rules: (s) => [
      { id: "wallLoops", to: Math.max(s.wallLoops, 4), why: "Walls carry most of the load; four is a common choice for functional parts." },
      { id: "infillDensity", to: Math.max(s.infillDensity, 30), why: "Denser infill supports walls under load." },
      { id: "infillPattern", to: "gyroid", why: "Gyroid spreads load evenly in every direction." },
      { id: "topLayers", to: Math.max(s.topLayers, 5), why: "Thicker top and bottom skins." },
      { id: "bottomLayers", to: Math.max(s.bottomLayers, 4), why: "Thicker top and bottom skins." },
    ],
  },
  {
    id: "prototype", title: "Rapid prototype", goal: "Check fit and shape quickly.",
    tradeoffs: ["Visible layer lines.", "Weaker than a finished part."], limits: "Speeds are left at the profile's values: printing faster than the profile isn't something Spoolroom can check.",
    keeps: ["materialType", "outerWallSpeed", "infillSpeed", "supportEnabled", "adhesion"],
    rules: (_s, p) => [
      { id: "layerHeight", to: clampLayer(0.28, p), why: "Thicker layers: far fewer of them." },
      { id: "wallLoops", to: 2, why: "Two walls keep the shape." },
      { id: "infillDensity", to: 10, why: "Just enough to hold the top." },
      { id: "infillPattern", to: "grid", why: "A simple, fast pattern." },
    ],
  },
  {
    id: "fine-detail", title: "Fine-detail model", goal: "Small features, text and miniatures.",
    tradeoffs: ["Much longer print.", "Very small features may still be below what the nozzle can draw."], limits: "Detail is limited by the nozzle diameter; a smaller nozzle helps more than any setting.",
    keeps: ["materialType", "supportEnabled", "adhesion"],
    rules: (s, p) => [
      { id: "layerHeight", to: clampLayer(Math.max(0.08, p.layerHeight.min), p), why: "The printer's finest practical layers." },
      { id: "outerWallSpeed", to: slower(s.outerWallSpeed, 0.6, 15), why: "Slower outer walls trace small features more accurately." },
      { id: "seamPosition", to: "back", why: "Keeps the seam off the front." },
    ],
  },
  {
    id: "flexible", title: "Flexible print", goal: "TPU and other flexible filaments.",
    tradeoffs: ["Slow printing.", "Flexible filament needs a printer that can feed it (direct drive is easiest)."], limits: "Not every printer can feed flexible filament; check your printer's documentation.",
    keeps: ["layerHeight", "supportEnabled"],
    rules: (s, p) => {
      if (!p.materials.includes("TPU")) return { unavailable: `${p.name} has no flexible (TPU) material profile.` };
      return [
        { id: "materialType", to: "TPU", why: "Uses the printer's TPU material profile (its temperatures)." },
        { id: "outerWallSpeed", to: Math.min(s.outerWallSpeed, 25), why: "Flexible filament buckles if pushed fast." },
        { id: "innerWallSpeed", to: Math.min(s.innerWallSpeed, 30), why: "Flexible filament buckles if pushed fast." },
        { id: "infillSpeed", to: Math.min(s.infillSpeed, 30), why: "Flexible filament buckles if pushed fast." },
        { id: "retractionLength", to: Math.min(s.retractionLength, 1), why: "Short retractions avoid jams with soft filament." },
        { id: "wallLoops", to: 3, why: "Walls set how soft the part feels." },
        { id: "infillDensity", to: 15, why: "Low infill keeps it flexible." },
      ];
    },
  },
  {
    id: "economy", title: "Material economy", goal: "Use as little filament as reasonably possible.",
    tradeoffs: ["Weaker part.", "Top surfaces may need more layers to close."], limits: "Lab measures the actual saving for your model on the real engine.",
    keeps: ["materialType", "layerHeight", "supportEnabled"],
    rules: (s) => [
      { id: "infillDensity", to: 8, why: "Infill is usually the largest share of filament." },
      { id: "infillPattern", to: "lightning", why: "Lightning infill only supports the top surfaces." },
      { id: "wallLoops", to: 2, why: "Two walls instead of more." },
      { id: "topLayers", to: Math.max(s.topLayers, 4), why: "Enough top layers to close over sparse infill." },
    ],
  },
];

export interface IntentPlan {
  intent: Intent;
  unavailable: string | null;
  changes: { id: SettingId; label: string; from: string; to: string; why: string }[];
  unchanged: { id: SettingId; label: string; value: string }[];
  next: PrintSettings;
  issues: SettingIssue[];
}

const fmt = (id: SettingId, v: unknown) => {
  const f = FIELD_BY_ID.get(id);
  if (f?.kind === "enum") return f.options.find((o) => o.value === v)?.label ?? String(v);
  if (f?.kind === "bool") return v ? "on" : "off";
  return `${String(v)}${f && "unit" in f && f.unit ? ` ${f.unit}` : ""}`;
};

export function planIntent(intent: Intent, current: PrintSettings, printer: SlicingPrinterProfile, support: SettingsSupport): IntentPlan {
  const r = intent.rules(current, printer);
  if ("unavailable" in r) return { intent, unavailable: r.unavailable, changes: [], unchanged: [], next: current, issues: [] };
  const next = { ...current } as PrintSettings;
  const changes: IntentPlan["changes"] = [];
  for (const c of r) {
    // Enum values the engine doesn't offer here are skipped, never forced.
    const f = FIELD_BY_ID.get(c.id);
    if (f?.kind === "enum" && !f.options.some((o) => o.value === c.to)) continue;
    if (current[c.id] === c.to) continue;
    (next as unknown as Record<string, unknown>)[c.id] = c.to;
    changes.push({ id: c.id, label: f?.label ?? c.id, from: fmt(c.id, current[c.id]), to: fmt(c.id, c.to), why: c.why });
  }
  return {
    intent, unavailable: null, changes, next,
    unchanged: intent.keeps.filter((k) => !changes.some((c) => c.id === k)).map((k) => ({ id: k, label: FIELD_BY_ID.get(k)?.label ?? k, value: fmt(k, current[k]) })),
    issues: validateSettings(next, printer, support),
  };
}

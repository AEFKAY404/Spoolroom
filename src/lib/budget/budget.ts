/**
 * Spoolroom Budget (v2.4): where the filament of a slice goes, what it costs, and how it fits
 * the filament on hand. Estimates from the G-code's toolpath — never what a printer actually
 * used — and never accounting: nothing here deducts filament or records a print.
 */
import { FEATURE } from "@/lib/toolpath/features";
import type { ToolpathSummary } from "@/lib/toolpath/types";

export type BudgetPartId = "walls" | "infill" | "surfaces" | "supports" | "interfaces" | "adhesion" | "purge" | "unlabelled";
export const PART_LABEL: Record<BudgetPartId, string> = {
  walls: "Walls", infill: "Infill", surfaces: "Top & bottom surfaces", supports: "Supports", interfaces: "Support interfaces",
  adhesion: "Brim, skirt & raft", purge: "Purge & priming", unlabelled: "Unlabelled extrusion",
};
export const PART_COLOR: Record<BudgetPartId, string> = {
  walls: "#ff8a1f", infill: "#c2185b", surfaces: "#ef4444", supports: "#4ade80", interfaces: "#15803d", adhesion: "#0ea5e9", purge: "#f43f5e", unlabelled: "#9c9a93",
};
/** Parts that end up in the printed model (the rest is removed or wasted). */
export const MODEL_PARTS: BudgetPartId[] = ["walls", "infill", "surfaces"];

const PART_OF: Record<number, BudgetPartId> = {
  [FEATURE.outer_wall]: "walls", [FEATURE.inner_wall]: "walls", [FEATURE.overhang_wall]: "walls", [FEATURE.gap_fill]: "walls",
  [FEATURE.sparse_infill]: "infill", [FEATURE.solid_infill]: "infill", [FEATURE.bridge]: "infill",
  [FEATURE.top_surface]: "surfaces", [FEATURE.bottom_surface]: "surfaces", [FEATURE.skin]: "surfaces", [FEATURE.ironing]: "surfaces",
  [FEATURE.support]: "supports", [FEATURE.support_interface]: "interfaces",
  [FEATURE.skirt]: "adhesion", [FEATURE.brim]: "adhesion", [FEATURE.skirt_brim]: "adhesion", [FEATURE.raft]: "adhesion",
  [FEATURE.purge]: "purge", [FEATURE.wipe_tower]: "purge",
};

export interface BudgetPart { id: BudgetPartId; mm: number; share: number }

/** Filament per part from the toolpath (mm of filament), with shares of the total laid down. */
export function budgetParts(s: ToolpathSummary): { parts: BudgetPart[]; totalMm: number; modelMm: number } {
  const mm: Record<BudgetPartId, number> = { walls: 0, infill: 0, surfaces: 0, supports: 0, interfaces: 0, adhesion: 0, purge: 0, unlabelled: 0 };
  s.featureMm.forEach((v, id) => { if (v > 0) mm[PART_OF[id] ?? "unlabelled"] += v; });
  mm.purge += Math.max(0, s.stationaryMm);
  const totalMm = Object.values(mm).reduce((a, b) => a + b, 0);
  const parts = (Object.keys(mm) as BudgetPartId[]).filter((k) => mm[k] > 0).map((id) => ({ id, mm: mm[id], share: totalMm > 0 ? mm[id] / totalMm : 0 }));
  return { parts, totalMm, modelMm: MODEL_PARTS.reduce((a, k) => a + mm[k], 0) };
}

/** Grams of filament for a length (mm), diameter (mm) and density (g/cm³). */
export const gramsOf = (lengthMm: number, diameterMm: number, density: number) => (lengthMm * Math.PI * (diameterMm / 2) ** 2 * density) / 1000;

export interface BudgetInputs {
  currency: string;
  /** Price per kilogram (null: not entered). */
  pricePerKg: number | null;
  /** Filament on hand, grams (null: not entered). */
  availableG: number | null;
  /** A spending limit for this print or project, grams (null: none). */
  budgetG: number | null;
  /** Grams to keep in reserve on the spool (null: none). */
  reserveG: number | null;
}
export const DEFAULT_INPUTS: BudgetInputs = { currency: "EUR", pricePerKg: null, availableG: null, budgetG: null, reserveG: null };
export const CURRENCIES = ["EUR", "USD", "GBP", "INR", "JPY", "CNY", "AUD", "CAD", "CHF", "SEK", "PLN", "BRL"] as const;

/** Cleans stored inputs (local storage is untrusted). */
export function cleanInputs(raw: unknown): BudgetInputs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pos = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  return {
    currency: typeof r.currency === "string" && (CURRENCIES as readonly string[]).includes(r.currency) ? r.currency : DEFAULT_INPUTS.currency,
    pricePerKg: pos(r.pricePerKg, 100_000), availableG: pos(r.availableG, 1_000_000), budgetG: pos(r.budgetG, 1_000_000), reserveG: pos(r.reserveG, 1_000_000),
  };
}

export interface BudgetResult {
  grams: number;
  cost: number | null;
  /** On hand after this print (can be negative). */
  remainingG: number | null;
  /** Grams more than can be used (on hand minus the reserve); 0 when it fits. */
  shortfallG: number | null;
  /** Share of the budget used (1 = all of it). */
  budgetUse: number | null;
}

export function budgetResult(grams: number, i: BudgetInputs): BudgetResult {
  const usable = i.availableG === null ? null : i.availableG - (i.reserveG ?? 0);
  return {
    grams,
    cost: i.pricePerKg === null ? null : (grams / 1000) * i.pricePerKg,
    remainingG: i.availableG === null ? null : i.availableG - grams,
    shortfallG: usable === null ? null : Math.max(0, grams - usable),
    budgetUse: i.budgetG ? grams / i.budgetG : null,
  };
}

export function money(v: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: v < 10 ? 2 : 0 }).format(v);
  } catch {
    return `${v.toFixed(2)} ${currency}`;
  }
}

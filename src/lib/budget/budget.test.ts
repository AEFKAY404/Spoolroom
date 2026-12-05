import { describe, expect, it } from "vitest";
import { FEATURE, FEATURE_COUNT } from "@/lib/toolpath/features";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import { budgetParts, budgetResult, cleanInputs, gramsOf } from "./budget";

const summary = (mm: Record<string, number>, stationary = 0) => {
  const featureMm = new Array(FEATURE_COUNT).fill(0);
  for (const [k, v] of Object.entries(mm)) featureMm[FEATURE[k]] = v;
  return { featureMm, stationaryMm: stationary } as unknown as ToolpathSummary;
};

describe("budget", () => {
  it("splits filament into parts with shares; only walls, infill and surfaces count as model", () => {
    const { parts, totalMm, modelMm } = budgetParts(summary({ outer_wall: 300, inner_wall: 200, sparse_infill: 250, top_surface: 50, support: 150, support_interface: 25, brim: 25, unknown: 10 }, 5));
    expect(totalMm).toBe(1015);
    expect(modelMm).toBe(800);
    const by = Object.fromEntries(parts.map((p) => [p.id, p]));
    expect(by.walls.mm).toBe(500);
    expect(by.supports.mm).toBe(150);
    expect(by.interfaces.mm).toBe(25);
    expect(by.purge.mm).toBe(5);
    expect(by.unlabelled.mm).toBe(10);
    expect(parts.reduce((a, p) => a + p.share, 0)).toBeCloseTo(1, 9);
  });

  it("grams, cost, remaining filament, reserve shortfall and budget use", () => {
    expect(gramsOf(1000, 1.75, 1.24)).toBeCloseTo(2.9825, 3);
    const r = budgetResult(120, { currency: "EUR", pricePerKg: 25, availableG: 200, budgetG: 100, reserveG: 100 });
    expect(r.cost).toBeCloseTo(3, 9);
    expect(r.remainingG).toBe(80);
    expect(r.shortfallG).toBe(20);
    expect(r.budgetUse).toBeCloseTo(1.2, 9);
    expect(budgetResult(50, { currency: "EUR", pricePerKg: null, availableG: null, budgetG: null, reserveG: null })).toEqual({ grams: 50, cost: null, remainingG: null, shortfallG: null, budgetUse: null });
  });

  it("stored inputs are cleaned", () => {
    expect(cleanInputs({ currency: "XXX", pricePerKg: -1, availableG: "5", budgetG: 1e9, reserveG: 10 })).toEqual({ currency: "EUR", pricePerKg: null, availableG: null, budgetG: null, reserveG: 10 });
  });
});

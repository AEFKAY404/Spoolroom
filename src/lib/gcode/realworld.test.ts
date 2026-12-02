import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findFixtures, validateFixture } from "./realworld";

const DIR = fileURLToPath(new URL("../../../tests/fixtures/gcode/real", import.meta.url));
const files = existsSync(DIR) ? findFixtures(DIR) : [];

describe("real-world slicer exports", () => {
  it("has real fixtures to validate", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file.split("/").slice(-2).join("/")}`, () => {
      const r = validateFixture(file);
      const a = r.analysis;
      // Single-material prints must never need manual review.
      expect(a.requiresReview).toBe(false);
      expect(a.toolCount).toBe(1);
      expect(["high", "medium"]).toContain(a.confidence);
      // The extrusion state machine must agree with the slicer's own filament length.
      if (r.extrusionVsSlicerLengthPct !== undefined) expect(Math.abs(r.extrusionVsSlicerLengthPct)).toBeLessThan(1);
      // Slicer weight must be consistent with its length at the fixture's real density
      // (looser bound: the slicer's filament profile density may differ slightly).
      if (r.recalcVsSlicerWeightPct !== undefined) expect(Math.abs(r.recalcVsSlicerWeightPct)).toBeLessThan(3);
      // A weight that a person read off the slicer UI must match what we parse.
      if (r.observedWeightDeltaPct !== undefined) expect(Math.abs(r.observedWeightDeltaPct)).toBeLessThan(1);
      expect(a.durationS ?? r.meta.observed?.durationS).toBeGreaterThan(0);
      expect(a.layerHeightMm).toBeGreaterThan(0);
      // Size must describe the part, not the purge line.
      if (a.dimensionsMm) expect(a.dimensionsMm.y).toBeLessThan(150);
      if ((r.meta.features ?? []).includes("supports")) expect(a.supports).toMatch(/enabled/);
    });
  }
});

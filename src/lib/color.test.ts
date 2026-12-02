import { describe, expect, it } from "vitest";
import { contrastRatio, ensureContrast } from "./color";

describe("material colour contrast", () => {
  it("keeps colours that already stand out", () => {
    expect(ensureContrast("#ff4f12", "#101010")).toEqual({ hex: "#ff4f12", adjusted: false });
  });
  it("lifts black filament on a dark canvas and darkens white filament on a light one", () => {
    const dark = ensureContrast("#26262b", "#101010");
    expect(dark.adjusted).toBe(true);
    expect(contrastRatio(dark.hex, "#101010")).toBeGreaterThanOrEqual(2.2);
    const light = ensureContrast("#f2f1ec", "#e6e4de");
    expect(light.adjusted).toBe(true);
    expect(contrastRatio(light.hex, "#e6e4de")).toBeGreaterThanOrEqual(2.2);
  });
});

import { describe, expect, it } from "vitest";
import { bottomShell, infillWords, topShell, wallThicknessMm } from "./derived";
import { defaultSettings } from "./presets";

const k = 1 - Math.PI / 4; // OrcaSlicer rounded-rectangle overlap factor

describe("wall thickness (OrcaSlicer perimeter spacing)", () => {
  it("one wall is the outer line width", () => {
    expect(wallThicknessMm({ wallLoops: 1, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.2 })).toBeCloseTo(0.42, 6);
  });
  it("adds the overlapping spacing of each inner wall", () => {
    const s = { wallLoops: 3, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.2 };
    const outerSp = 0.42 - 0.2 * k, innerSp = 0.45 - 0.2 * k;
    expect(wallThicknessMm(s)).toBeCloseTo(0.21 + (outerSp + innerSp) / 2 + innerSp + 0.225, 6);
    // ≈ 1.24 mm, less than the naive 0.42 + 2 × 0.45 = 1.32 mm
    expect(wallThicknessMm(s)).toBeCloseTo(1.235, 2);
  });
  it("grows with layer height less overlap and with more walls", () => {
    const a = wallThicknessMm({ wallLoops: 2, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.28 });
    const b = wallThicknessMm({ wallLoops: 2, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.12 });
    expect(b).toBeGreaterThan(a);
    expect(wallThicknessMm({ wallLoops: 4, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.2 }))
      .toBeCloseTo(wallThicknessMm({ wallLoops: 3, outerWallWidth: 0.42, innerWallWidth: 0.45, layerHeight: 0.2 }) + 0.45 - 0.2 * k, 6);
  });
});

describe("shells (OrcaSlicer discover_vertical_shells)", () => {
  it("top: the count, raised by the minimum thickness", () => {
    expect(topShell({ topLayers: 5, topThickness: 0.8, layerHeight: 0.2 })).toEqual({ layers: 5, mm: 1, raised: false });
    const fine = topShell({ topLayers: 5, topThickness: 0.8, layerHeight: 0.12 });
    expect(fine.layers).toBe(7);
    expect(fine.raised).toBe(true);
    expect(fine.mm).toBeCloseTo(0.84, 6);
    // exact multiples don't add a layer (EPSILON in the engine's comparison)
    expect(topShell({ topLayers: 3, topThickness: 0.8, layerHeight: 0.2 }).layers).toBe(4);
  });
  it("a count of 0 turns the shell off whatever the minimum thickness", () => {
    expect(topShell({ topLayers: 0, topThickness: 0.8, layerHeight: 0.2 })).toEqual({ layers: 0, mm: 0, raised: false });
    expect(bottomShell({ bottomLayers: 0, bottomThickness: 1, layerHeight: 0.2, firstLayerHeight: 0.24 }).layers).toBe(0);
  });
  it("bottom on the plate includes the first layer", () => {
    const b = bottomShell({ bottomLayers: 5, bottomThickness: 0, layerHeight: 0.2, firstLayerHeight: 0.24 });
    expect(b.layers).toBe(5);
    expect(b.mm).toBeCloseTo(0.24 + 4 * 0.2, 6);
    const raised = bottomShell({ bottomLayers: 2, bottomThickness: 1, layerHeight: 0.2, firstLayerHeight: 0.24 });
    expect(raised.layers).toBe(5); // 0.24 + 4 × 0.2 = 1.04 ≥ 1
    expect(raised.raised).toBe(true);
  });
  it("the SV06 presets", () => {
    const std = defaultSettings("PLA", "standard");
    expect(topShell(std)).toEqual({ layers: 5, mm: 1, raised: false });
    const fine = defaultSettings("PLA", "fine");
    expect(topShell(fine).layers).toBe(7);
    expect(topShell(fine).raised).toBe(false);
  });
});

describe("infill words", () => {
  it("covers the whole range", () => {
    expect(infillWords(0)).toMatch(/^Hollow/);
    expect(infillWords(15)).toMatch(/^Standard/);
    expect(infillWords(40)).toMatch(/^Strong/);
    expect(infillWords(100)).toBe("Solid");
  });
});

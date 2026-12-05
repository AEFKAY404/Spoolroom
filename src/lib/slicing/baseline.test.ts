import { describe, expect, it } from "vitest";
import { compareWithBaseline, freezeBaseline, geometryKey, type Baseline } from "./baseline";
import { defaultSettings } from "./settings/presets";

const T = { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };
const base = (): Baseline => freezeBaseline({
  id: "b1", at: "2026-12-05T00:00:00Z", plateId: "p1", plateName: "Plate 1",
  geometryKey: geometryKey([{ assetSha: "abc", assetId: "a1", transform: T, visible: true }]),
  printer: { id: "sv06", name: "Sovol SV06", nozzleMm: 0.4 }, material: "PLA", settings: defaultSettings(),
  engine: { id: "orcawasm", version: "2.4.2", build: "x" }, calibration: null,
  stats: { durationS: 3600, filamentMm: 10000, grams: 30, layers: 100, supportG: 5 }, checks: { failed: 0, warned: 1, total: 18 },
  file: new File(["G1"], "a.gcode"),
});

describe("comparison baseline", () => {
  it("is immutable", () => {
    const b = base();
    expect(() => { (b.settings as { infillDensity: number }).infillDensity = 50; }).toThrow();
    expect(() => { (b.stats as { grams: number }).grams = 1; }).toThrow();
    expect(Object.isFrozen(b)).toBe(true);
  });

  it("absolute and relative differences, changed settings, and caveats when the comparison means less", () => {
    const b = base();
    const cur = {
      plateId: "p1", geometryKey: b.geometryKey, printerId: "sv06", material: "PLA", engineVersion: "2.4.2", calibration: null,
      settings: { ...defaultSettings(), infillDensity: 30 }, stats: { durationS: 4500, filamentMm: 12000, grams: 36, layers: 100, supportG: null },
    };
    const c = compareWithBaseline(b, cur);
    const time = c.rows.find((r) => r.key === "durationS")!;
    expect(time.diff).toBe(900);
    expect(time.pct).toBeCloseTo(0.25, 9);
    expect(c.rows.find((r) => r.key === "supportG")!.diff).toBeNull();
    expect(c.changes.map((x) => x.id)).toEqual(["infillDensity"]);
    expect(c.caveats).toEqual([]);
    const moved = compareWithBaseline(b, { ...cur, geometryKey: geometryKey([{ assetSha: "abc", assetId: "a1", transform: { ...T, position: [5, 0, 0] }, visible: true }]), material: "PETG" });
    expect(moved.caveats.join(" ")).toMatch(/models changed/);
    expect(moved.caveats.join(" ")).toMatch(/material changed/);
  });
});

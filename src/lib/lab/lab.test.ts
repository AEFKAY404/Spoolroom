import { describe, expect, it } from "vitest";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import { FEATURE } from "@/lib/toolpath/features";
import { buildCandidates, featureFilament, LAB_PARAMS, nonDominated, sweep } from "./lab";

const param = (id: string) => LAB_PARAMS.find((p) => p.id === id)!;

describe("Spoolroom Lab", () => {
  it("sweeps values in either direction, capped", () => {
    expect(sweep(10, 40, 10)).toEqual([10, 20, 30, 40]);
    expect(sweep(0.28, 0.12, 0.08)).toEqual([0.28, 0.2, 0.12]);
    expect(sweep(0, 100, 1).length).toBe(12);
    expect(sweep(1, 2, 0)).toEqual([]);
  });

  it("each candidate changes only its parameter, is frozen, and is validated", () => {
    const base = defaultSettings();
    const cands = buildCandidates(param("infillDensity"), [10, 15, 30], base, SV06_SLICING, ORCA_SETTINGS_SUPPORT);
    expect(cands.map((c) => c.settings.infillDensity)).toEqual([10, 15, 30]);
    expect(cands.find((c) => c.isCurrent)?.value).toBe(base.infillDensity);
    for (const c of cands) {
      const { infillDensity: _a, ...restC } = c.settings;
      const { infillDensity: _b, ...restB } = base;
      void _a; void _b;
      expect(restC).toEqual(restB);
      expect(Object.isFrozen(c.settings)).toBe(true);
    }
    const speed = buildCandidates(param("speed"), [50], base, SV06_SLICING, ORCA_SETTINGS_SUPPORT);
    expect(speed[0].settings.outerWallSpeed).toBe(Math.round(base.outerWallSpeed / 2));
    expect(buildCandidates(param("infillDensity"), [150], base, SV06_SLICING, ORCA_SETTINGS_SUPPORT)[0].invalid).toMatch(/between/);
    const sup = buildCandidates(param("supports"), ["off", "tree"], base, SV06_SLICING, ORCA_SETTINGS_SUPPORT);
    expect(sup.map((c) => [c.settings.supportEnabled, c.settings.supportType])).toEqual([[false, base.supportType], [true, "tree"]]);
  });

  it("filament per feature from G-code (relative and absolute extrusion)", () => {
    const rel = ["M83", ";TYPE:Outer wall", "G1 X10 Y0 E1.5", ";TYPE:Support", "G1 X20 Y0 E0.5", "G1 E-0.8", "G1 E0.8"].join("\n");
    const f = featureFilament(rel);
    expect(f[FEATURE.outer_wall]).toBeCloseTo(1.5, 9);
    expect(f[FEATURE.support]).toBeCloseTo(0.5, 9);
    const abs = ["M82", "G92 E0", ";TYPE:Support", "G1 X1 Y1 E2", "G1 X2 Y1 E3"].join("\n");
    expect(featureFilament(abs)[FEATURE.support]).toBeCloseTo(3, 9);
  });

  it("non-dominated candidates on measured time and filament", () => {
    const set = nonDominated([{ timeS: 100, grams: 10 }, { timeS: 90, grams: 12 }, { timeS: 110, grams: 11 }, null, { timeS: 100, grams: 10 }]);
    expect([...set].sort()).toEqual([0, 1, 4]);
  });
});

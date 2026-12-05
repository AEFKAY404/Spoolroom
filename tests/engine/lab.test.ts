/**
 * Spoolroom Lab (v2.4) on the real engine: candidates differ only in their parameter, and the
 * measurements Lab reports from the G-code move the way the setting says.
 */
import { describe, expect, it } from "vitest";
import { analyzeText } from "@/lib/gcode";
import { buildCandidates, featureFilament, LAB_PARAMS } from "@/lib/lab/lab";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import { FEATURE } from "@/lib/toolpath/features";
import { ENGINE_PRESENT, engineHost, model, onPlate, request } from "./engine";

const run = async (file: string, id: string, values: (number | string)[]) => {
  const param = LAB_PARAMS.find((p) => p.id === id)!;
  const cands = buildCandidates(param, values, defaultSettings(), SV06_SLICING, ORCA_SETTINGS_SUPPORT);
  const out: { mm: number; timeS: number; supportMm: number; layers: number }[] = [];
  for (const c of cands) {
    const r = await (await engineHost()).slice({ ...request([onPlate(model(file), 110, 110)]), settings: c.settings as typeof c.settings & object });
    const text = new TextDecoder().decode(r.gcode);
    const a = analyzeText(text);
    const f = featureFilament(text);
    out.push({ mm: a.filamentLengthMm!, timeS: a.durationS!, supportMm: f[FEATURE.support] + f[FEATURE.support_interface], layers: a.layerCount! });
  }
  return out;
};

describe.skipIf(!ENGINE_PRESENT)("Spoolroom Lab on the engine", () => {
  it("infill density: more infill, more filament and time; same layers", async () => {
    const [a, b, c] = await run("cube20-binary.stl", "infillDensity", [10, 25, 40]);
    expect(b.mm).toBeGreaterThan(a.mm);
    expect(c.mm).toBeGreaterThan(b.mm);
    expect(c.timeS).toBeGreaterThan(a.timeS);
    expect(new Set([a.layers, b.layers, c.layers]).size).toBe(1);
  }, 300_000);

  it("supports: none without, some with; layer height: fewer layers when thicker", async () => {
    const [off, on] = await run("tee_overhang.stl", "supports", ["off", "normal"]);
    expect(off.supportMm).toBe(0);
    expect(on.supportMm).toBeGreaterThan(0);
    const [fine, coarse] = await run("cube20-binary.stl", "layerHeight", [0.12, 0.24]);
    expect(coarse.layers).toBeLessThan(fine.layers);
  }, 300_000);
});

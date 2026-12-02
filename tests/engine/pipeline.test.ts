/**
 * Real-engine pipeline tests: the plate reaches the engine exactly as prepared (multiple objects,
 * transforms, shared geometry), the output passes Spoolroom's G-code validation and analysis,
 * cancellation stops a running slice and leaves the engine usable, and failures are reported.
 */
import { describe, expect, it } from "vitest";
import { analyzeText } from "@/lib/gcode/analyzer";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import { ENGINE_PRESENT, engineHost, model, onPlate, request, slice } from "./engine";

/** Bounds of the extrusions on one layer band, split into islands along X. */
function printedXRanges(text: string, zMin: number, zMax: number) {
  let z = 0, x = 0, y = 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const l of text.split("\n")) {
    if (!/^G1 /.test(l)) continue;
    const g = (k: string) => { const m = new RegExp(`\\b${k}(-?[\\d.]+)`).exec(l); return m ? Number(m[1]) : undefined; };
    z = g("Z") ?? z; x = g("X") ?? x; y = g("Y") ?? y;
    const e = g("E");
    if (e !== undefined && e > 0 && z >= zMin && z <= zMax) { xs.push(x); ys.push(y); }
  }
  return { xs, ys };
}

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm pipeline", () => {
  it("slices two independent objects where they were placed, sharing one mesh", async () => {
    const cube = model("cube20-binary.stl");
    const a = onPlate(cube, 60, 60, {}, "a");
    const b = onPlate(cube, 160, 150, {}, "b");
    const { text, result, analysis } = await slice([a, b], { adhesion: "none" });
    const { xs, ys } = printedXRanges(text, 5, 15);
    const left = xs.filter((v) => v < 110), right = xs.filter((v) => v >= 110);
    expect(Math.min(...left)).toBeCloseTo(50, 0);
    expect(Math.max(...left)).toBeCloseTo(70, 0);
    expect(Math.min(...right)).toBeCloseTo(150, 0);
    expect(Math.max(...right)).toBeCloseTo(170, 0);
    expect(Math.min(...ys)).toBeCloseTo(50, 0);
    expect(Math.max(...ys)).toBeCloseTo(160, 0);
    expect(analysis.layerCount).toBe(1 + Math.round((20 - 0.24) / 0.2));
    expect(result.engineReported.filamentLengthMm).toBeGreaterThan(0);
  });

  it("applies rotation and scale exactly once", async () => {
    const cube = model("cube20-binary.stl");
    // 50 % in X, 45° about Z: a 10 × 20 box rotated — its footprint diagonal is (10+20)/√2 ≈ 21.2 mm.
    const o = onPlate(cube, 110, 110, { rotationDeg: [0, 0, 45], scale: [0.5, 1, 1.5] });
    const { text, analysis } = await slice([o], { adhesion: "none" });
    expect(analysis.dimensionsMm!.z).toBeCloseTo(30, 1);
    const { xs } = printedXRanges(text, 10, 20);
    // Path centres sit half a wall inside the corners: 21.2 − 2 × 0.21 × √2 ≈ 20.6 mm.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(20.3);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(21.8);
    const mid = (Math.max(...xs) + Math.min(...xs)) / 2;
    expect(mid).toBeCloseTo(110, 0);
  });

  it("output passes Spoolroom's validation and analysis (SV06 start/end G-code, features)", async () => {
    const tee = model("tee_overhang.stl");
    const { text, analysis } = await slice([onPlate(tee, 110, 110)], { supportEnabled: true, adhesion: "brim" });
    const v = validateGeneratedGcode(text, SV06_SLICING, { ...defaultSettings(), supportEnabled: true, adhesion: "brim" });
    expect(v.checks.filter((c) => c.status !== "pass")).toEqual([]);
    expect(v.blocking).toBe(false);
    expect(analysis.slicer).toBe("orcaslicer");
    expect(analysis.confidence).toBe("high");
    expect(text).toMatch(/^G28/m);
    expect(text).toMatch(/^M420 S1/m);
  });

  it("validation flags out-of-bounds, firmware-changing and multi-tool output", () => {
    const bad = ["M83", "G28", "M190 S60", "M109 S220", ";LAYER_CHANGE", ";Z:0.2", "G1 X300 Y10 Z0.2 E1", "M500", "T1", "M104 S0", "M140 S0"].join("\n");
    const v = validateGeneratedGcode(bad, SV06_SLICING, defaultSettings());
    const failed = v.checks.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["print-bounds", "forbidden", "tool-changes"]));
    expect(v.blocking).toBe(true);
  });

  it("cancellation stops a running slice and the engine slices again afterwards", async () => {
    const h = await engineHost();
    const torus = model("plate_60x40x3.stl");
    const big = [onPlate(model("cylinder30x40.stl"), 60, 60, { scale: [2, 2, 5] }, "c"), onPlate(torus, 150, 150, {}, "p")];
    const ac = new AbortController();
    let progressed = 0;
    const p = h.slice(request(big, { layerHeight: 0.08, firstLayerHeight: 0.2, wallLoops: 6, infillDensity: 40, infillPattern: "gyroid" }), {
      signal: ac.signal,
      onProgress: () => { if (++progressed === 3) ac.abort(); },
    });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    const again = await h.slice(request([onPlate(model("cube20-binary.stl"), 110, 110)]));
    expect(analyzeText(new TextDecoder().decode(again.gcode)).layerCount).toBeGreaterThan(90);
  });

  it("never sends a non-finite value (the engine itself would accept NaN), and reports engine rejections", async () => {
    const h = await engineHost();
    const r = request([onPlate(model("cube20-binary.stl"), 110, 110)]);
    await expect(h.slice({ ...r, settings: { ...r.settings, layerHeight: Number.NaN } })).rejects.toThrow(/non-finite/);
    // An enum value the engine doesn't know is rejected by the engine with a clear error.
    await expect(h.slice({ ...r, settings: { ...r.settings, seamPosition: "sideways" as never } })).rejects.toThrow(/rejected/);
    // And the engine still works afterwards.
    expect((await h.slice(r)).gcode.length).toBeGreaterThan(1000);
  });
});

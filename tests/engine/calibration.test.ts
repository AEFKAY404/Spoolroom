/**
 * Guided calibration (v2.3) on the real engine: each test's steps reach the G-code exactly once,
 * at the first layer above their height, and the output passes Spoolroom's validation.
 */
import { describe, expect, it } from "vitest";
import { buildCalibration, CALIBRATIONS, type CalibrationKind } from "@/lib/calibration/calibration";
import { analyzeMesh } from "@/lib/mesh/analysis";
import type { MeshAsset } from "@/lib/mesh/types";
import { validateCalibration } from "@/lib/slicing/contract";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { defaultSettings, MATERIAL_PRESETS, SV06_SLICING } from "@/lib/slicing/settings/presets";
import { ENGINE_PRESENT, engineHost, onPlate, request } from "./engine";

const SV06 = { maxSpeed: SV06_SLICING.maxSpeedXY, layerMax: SV06_SLICING.layerHeight.max, nozzle: SV06_SLICING.nozzleMm };

const asset = (positions: Float32Array, id: string): MeshAsset => {
  const { analysis, hull } = analyzeMesh(positions);
  return { id, name: id, format: "generated", fileName: id, sha256: `calibration:${id}`, unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
};

describe("calibration models", () => {
  it.each<CalibrationKind>(["temperature", "flow", "maxflow"])("%s: a closed solid as tall as its segments", (kind) => {
    const s = defaultSettings();
    const def = CALIBRATIONS.find((c) => c.kind === kind)!;
    const t = buildCalibration(kind, def.defaults(s, MATERIAL_PRESETS.PLA.nozzleRange, SV06), s, SV06);
    const { analysis } = analyzeMesh(t.positions);
    expect(analysis.closed).toBe(true);
    expect(analysis.inverted).toBe(false);
    expect(analysis.volumeMm3).toBeGreaterThan(0);
    expect(analysis.size[2]).toBeCloseTo(t.segments.at(-1)!.z1, 3);
    expect(t.steps.every((st, i) => i === 0 || st.z > t.steps[i - 1].z)).toBe(true);
  });
});

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm: calibration steps in the G-code", () => {
  it.each<CalibrationKind>(["temperature", "flow", "maxflow"])("%s", async (kind) => {
    const base = defaultSettings();
    const def = CALIBRATIONS.find((c) => c.kind === kind)!;
    const t = buildCalibration(kind, def.defaults(base, MATERIAL_PRESETS.PLA.nozzleRange, SV06), base, SV06);
    const req = { ...request([onPlate(asset(t.positions, kind), 110, 110)], t.overrides), calibration: { kind, steps: t.steps } };
    expect(validateCalibration(req)).toEqual([]);
    const r = await (await engineHost()).slice(req);
    const text = new TextDecoder().decode(r.gcode);
    const v = validateGeneratedGcode(text, SV06_SLICING, req.settings, req.calibration);
    expect(v.checks.find((c) => c.id === "calibration")?.status).toBe("pass");
    expect(v.checks.filter((c) => c.status === "fail")).toEqual([]);
    // The printer's own layer-change template is kept; the steps follow it.
    expect(text).toMatch(/^;AFTER_LAYER_CHANGE\n;[\d.]+$/m);
    for (const st of t.steps) expect(text.split("\n").filter((l) => l.trim() === `${st.command} S${st.value}`).length).toBeGreaterThanOrEqual(1);
  }, 300_000);

  it("refuses out-of-range steps before slicing", () => {
    const base = defaultSettings();
    const t = buildCalibration("temperature", { start: 230, end: 200, step: 10 }, base, SV06);
    const req = (steps: typeof t.steps, over = {}) => ({ ...request([onPlate(asset(t.positions, "t"), 110, 110)], { ...t.overrides, ...over }), calibration: { kind: "temperature" as const, steps } });
    expect(validateCalibration(req([{ z: 10, command: "M104", value: 320 }])).map((i) => i.code)).toContain("calibration_temp");
    expect(validateCalibration(req([{ z: 500, command: "M104", value: 210 }])).map((i) => i.code)).toContain("calibration_height");
    expect(validateCalibration(req(t.steps, { adaptiveLayers: true })).map((i) => i.code)).toContain("calibration_layers");
    expect(validateCalibration(req([{ z: 10, command: "M221", value: 300 }])).map((i) => i.code)).toContain("calibration_flow");
  });
});

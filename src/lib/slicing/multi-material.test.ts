import { describe, expect, it } from "vitest";
import { colorChangeEngineInput, colorChangeIssues, filamentSegments, materialCapability, MAX_COLOR_CHANGES } from "./multi-material";
import { SV06_SLICING, type SlicingPrinterProfile } from "./settings/presets";

const sv06 = SV06_SLICING as SlicingPrinterProfile;

describe("multi-material (v2.7.1)", () => {
  it("names the capability mode from the printer's own filament-change template", () => {
    expect(materialCapability(sv06)).toMatchObject({ mode: "manual", command: "M600" });
    expect(materialCapability({ ...sv06, filamentChange: undefined }).mode).toBe("single");
    expect(materialCapability({ ...sv06, filamentChange: { kind: "unverified", commands: ["TOOL_CHANGE_START"] } }).mode).toBe("unsupported");
  });
  it("accepts increasing heights above the first layer only, on a manual-change printer", () => {
    const ok = [{ z: 5, color: "#2F80ED" }, { z: 9, color: "#22A55E" }];
    expect(colorChangeIssues(ok, sv06, 0.24)).toEqual([]);
    expect(colorChangeIssues([{ z: 0.2, color: "#2F80ED" }], sv06, 0.24)).not.toEqual([]);
    expect(colorChangeIssues([{ z: 9, color: "#2F80ED" }, { z: 5, color: "#22A55E" }], sv06, 0.24)).not.toEqual([]);
    expect(colorChangeIssues([{ z: 5, color: "blue" }], sv06, 0.24)).not.toEqual([]);
    expect(colorChangeIssues([{ z: 500, color: "#2F80ED" }], sv06, 0.24)).not.toEqual([]);
    expect(colorChangeIssues(Array.from({ length: MAX_COLOR_CHANGES + 1 }, (_, i) => ({ z: 1 + i, color: "#2F80ED" })), sv06, 0.24)).not.toEqual([]);
    expect(colorChangeIssues(ok, { ...sv06, filamentChange: undefined }, 0.24)).not.toEqual([]);
  });
  it("sends one filament per colour with identical values, manual changes, no tower and no purge", () => {
    const { native, plate } = colorChangeEngineInput([{ z: 5, color: "#2f80ed" }], "#e5484d", { nozzle_temperature: "210", filament_flow_ratio: "0.98", layer_height: "0.2" }, 1.75);
    expect(native).toMatchObject({ nozzle_temperature: ["210", "210"], filament_flow_ratio: ["0.98", "0.98"], filament_diameter: ["1.75", "1.75"], filament_colour: ["#E5484D", "#2F80ED"], manual_filament_change: "1", enable_prime_tower: "0", flush_volumes_matrix: [0, 0, 0, 0] });
    expect(native).not.toHaveProperty("layer_height");
    expect(plate).toEqual({ colorChanges: [{ z: 5, slot: 2, color: "#2F80ED" }] });
  });
  it("measures filament per colour from the G-code in either extrusion mode", () => {
    const rel = ["M83", "G1 X0 E1 ; start purge", "; MANUAL_TOOL_CHANGE T0", ";Z:0.2", "G1 X1 E1", "G1 X2 E-1", "G1 X3 E1", ";Z:0.4", "M600", "; MANUAL_TOOL_CHANGE T1", "G1 X4 E3"].join("\n");
    const r = filamentSegments(rel);
    expect(r.segments.map((s) => [s.fromZ, s.lengthMm])).toEqual([[0, 2], [0.4, 3]]);
    expect(r).toMatchObject({ pauses: 1, tLines: 0 });
    const abs = ["M82", "G92 E0", ";Z:0.2", "G1 X1 E2", ";Z:0.4", "PAUSE", "; MANUAL_TOOL_CHANGE T1", "G92 E0", "G1 X2 E5"].join("\n");
    expect(filamentSegments(abs, "PAUSE").segments.map((s) => s.lengthMm)).toEqual([2, 5]);
  });
});

describe("materialUse (v2.7.2)", () => {
  it("splits extrusion by tool and feature and counts changes after the start", async () => {
    const { materialUse } = await import("./multi-material");
    const g = ["T0", "M83", "G1 E5 ; start purge", ";LAYER_CHANGE", ";Z:0.2", ";TYPE:Outer wall", "G1 X1 E2", "T1", ";TYPE:Prime tower", "G1 X2 E3", ";TYPE:Support", "G1 X3 E1", "T0", ";TYPE:Inner wall", "G1 X4 E1.5", "G1 E-0.5", "G1 E0.5"].join("\n");
    const u = materialUse(g, 2);
    expect(u.toolChanges).toBe(2);
    expect(u.slots[0]).toEqual({ modelMm: 3.5, supportMm: 0, towerMm: 0 });
    expect(u.slots[1]).toEqual({ modelMm: 0, supportMm: 1, towerMm: 3 });
  });
});

import { describe, expect, it } from "vitest";
import { perToolValues, toolArchitecture } from "./classify";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";

describe("several tools (v2.7.2)", () => {
  const base = { nozzle_diameter: ["0.4", "0.4"], single_extruder_multi_material: "0", change_filament_gcode: "" };
  it("keeps physical tool heads and single-nozzle changers apart and fails closed", () => {
    expect(toolArchitecture(base, "IDEX").arch).toEqual({ kind: "multi-extruder", count: 2 });
    expect(toolArchitecture({ ...base, single_extruder_multi_material: "1" }, "MMU").arch).toEqual({ kind: "changer", count: 2 });
    expect(toolArchitecture(base, "IDEX copy mode").reason).toMatch(/duplication/);
    expect(toolArchitecture({ ...base, change_filament_gcode: "TOOL_CHANGE_START T=[next_extruder]" }, "box").reason).toMatch(/isn't a plain tool change/);
    expect(toolArchitecture({ ...base, change_filament_gcode: "M600" }, "dual").reason).toMatch(/M600/);
    expect(toolArchitecture({ nozzle_diameter: ["0.4"] }, "single")).toEqual({ arch: { kind: "single" }, reason: null });
  });
  it("normalises per-extruder options to the tool count as desktop OrcaSlicer does", () => {
    expect(perToolValues({ retraction_length: ["0.8"], extruder_offset: ["0x0", "0x0", "0x0", "0x0", "0x0"], z_hop: "0.2" }, 4)).toEqual({
      retraction_length: ["0.8", "0.8", "0.8", "0.8"], extruder_offset: ["0x0", "0x0", "0x0", "0x0"], z_hop: ["0.2", "0.2", "0.2", "0.2"],
    });
  });
  it("checks each tool's heating and tool numbers", () => {
    const p = { ...(SV06_SLICING as SlicingPrinterProfile), tools: { kind: "multi-extruder" as const, count: 2 } };
    const s = defaultSettings("PLA");
    const ok = ["G28", "M83", "M109 S210 T0", "M109 S220 T1", "T0", ";LAYER_CHANGE", ";Z:0.2", "G1 X10 Y10 E1", "T1", "G1 X20 Y10 E1"].join("\n");
    const v = validateGeneratedGcode(ok, p, s, undefined, undefined, { temps: [{ first: 210, print: 210 }, { first: 220, print: 220 }] });
    expect(v.checks.find((c) => c.id === "heating")?.status).toBe("pass");
    expect(v.checks.find((c) => c.id === "material-temps")?.status).toBe("pass");
    const cold = ok.replace("M109 S220 T1", "M104 S220 T1");
    expect(validateGeneratedGcode(cold, p, s).checks.find((c) => c.id === "heating")?.status).toBe("fail");
    const wrongTemp = validateGeneratedGcode(ok, p, s, undefined, undefined, { temps: [{ first: 210, print: 210 }, { first: 240, print: 240 }] });
    expect(wrongTemp.checks.find((c) => c.id === "material-temps")?.status).toBe("fail");
    expect(validateGeneratedGcode(ok.replace("T1\nG1 X20", "T3\nG1 X20"), p, s).checks.find((c) => c.id === "tool-changes")?.status).toBe("fail");
  });
  it("blocks overflowed extrusion values (finite numbers no real move has)", () => {
    const p = SV06_SLICING as SlicingPrinterProfile;
    const s = defaultSettings("PLA");
    const g = (e: string) => ["G28", "M83", "M109 S210", ";LAYER_CHANGE", ";Z:0.2", `G1 X10 Y10 E${e}`].join("\n");
    expect(validateGeneratedGcode(g("0.5"), p, s).checks.find((c) => c.id === "numbers")?.status).toBe("pass");
    expect(validateGeneratedGcode(g("-92233720368547.75808"), p, s).checks.find((c) => c.id === "numbers")?.status).toBe("fail");
  });
});

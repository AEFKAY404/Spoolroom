import { describe, expect, it } from "vitest";
import { filamentChangeOf } from "./classify";

describe("filament change support (v2.7.1)", () => {
  it("accepts the printer's own M600 or PAUSE with extrusion-only priming", () => {
    expect(filamentChangeOf("M600")).toMatchObject({ kind: "manual", command: "M600" });
    expect(filamentChangeOf("M600\\nG1 E0.4 F1500 ; prime after color change")).toMatchObject({ kind: "manual", command: "M600" });
    expect(filamentChangeOf("PAUSE\nG1 E1.0 F300")).toMatchObject({ kind: "manual", command: "PAUSE" });
  });
  it("has nothing to offer without a template", () => {
    expect(filamentChangeOf("")).toEqual({ kind: "none" });
    expect(filamentChangeOf("; just a comment\n")).toEqual({ kind: "none" });
  });
  it("fails closed on moves, vendor macros, parameters and template logic", () => {
    expect(filamentChangeOf("G2 Z{z_after_toolchange + 0.4} I0.86 J0.86 P1 F10000\nG1 X215 Y110 F30000").kind).toBe("unverified");
    expect(filamentChangeOf("TOOL_CHANGE_START F=[current_extruder] T=[next_extruder]").kind).toBe("unverified");
    expect(filamentChangeOf("CHANGE_FILAMENT").kind).toBe("unverified");
    expect(filamentChangeOf("M600 T1").kind).toBe("unverified");
    expect(filamentChangeOf("M600\nM600").kind).toBe("unverified");
    expect(filamentChangeOf("M600\nG1 X10 E2").kind).toBe("unverified");
    expect(filamentChangeOf("T[next_extruder]").kind).toBe("unverified");
  });
});

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { analyzeText } from "./analyzer";
import { inspectFile, splitChecks } from "./inspect";

const load = (p: string) => gunzipSync(readFileSync(`tests/fixtures/gcode/real/${p}`)).toString("utf8");
const fact = (i: ReturnType<typeof inspectFile>, key: string) => i.facts.find((f) => f.key === key)!;

describe("G-code inspector", () => {
  it("PrusaSlicer: the slicer's own numbers are labelled as embedded", () => {
    const text = load("prusaslicer/cad-bracket-pla.gcode.gz");
    const i = inspectFile(text, analyzeText(text), null);
    expect(i.slicer?.name).toMatch(/PrusaSlicer/);
    expect(fact(i, "time").evidence).toBe("embedded");
    expect(fact(i, "filament").evidence).toBe("embedded");
    expect(fact(i, "material")).toMatchObject({ value: "PLA", evidence: "embedded" });
    expect(i.embeddedSettings).toBeGreaterThan(100);
  });

  it("OrcaSlicer: recognised, with its configuration embedded", () => {
    const text = load("orcaslicer/cad-bracket-pla.gcode.gz");
    const i = inspectFile(text, analyzeText(text), null);
    expect(i.slicer?.name).toMatch(/Orca/);
    expect(fact(i, "layer-height").evidence).toBe("embedded");
  });

  it("a bare file: derived values and estimates, never invented metadata", () => {
    const text = ["G28", "M104 S205", "M109 S205", "M83", "G1 Z0.2 F600", "G1 X10 Y10 E0.5 F1200", "G1 X20 Y10 E0.5", "M104 S0"].join("\n");
    const i = inspectFile(text, analyzeText(text), null);
    expect(i.slicer).toBeNull();
    expect(fact(i, "slicer").evidence).toBe("missing");
    expect(fact(i, "printer").evidence).toBe("missing");
    expect(fact(i, "nozzle")).toMatchObject({ value: "205 °C", evidence: "derived" });
    expect(fact(i, "filament").evidence).toBe("derived");
  });

  it("checks: generic only without a printer; missing start-up steps become unknowns, not failures", () => {
    const checks = [
      { id: "homing", label: "Homes", status: "fail" as const, detail: "No homing command (G28)." },
      { id: "print-bounds", label: "Bounds", status: "fail" as const, detail: "x" },
      { id: "integrity", label: "Intact", status: "pass" as const, detail: "" },
    ];
    const none = splitChecks(checks, false);
    expect(none.printer).toEqual([]);
    expect(none.generic.find((c) => c.id === "homing")?.status).toBe("warn");
    const chosen = splitChecks(checks, true);
    expect(chosen.printer.map((c) => c.id)).toEqual(["print-bounds"]);
    expect(chosen.generic.find((c) => c.id === "homing")?.status).toBe("fail");
  });
});

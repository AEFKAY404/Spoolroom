import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importModel } from "@/lib/mesh/import";
import { meshHealth } from "@/lib/mesh/health";
import { box } from "@/lib/mesh/primitives";
import { classOfCheck, classOfObservation, itemsFromChecks, locateObservation, overhangBox } from "./preflight";

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 0, 1];

describe("preflight classes", () => {
  it("separates safety failures, defects, risks, notes and what can't be told", () => {
    expect(classOfObservation({ id: "plate-outside_xy", kind: "geometry", severity: "error", text: "" })).toBe("safety");
    expect(classOfObservation({ id: "zero", kind: "geometry", severity: "error", text: "" })).toBe("safety");
    expect(classOfObservation({ id: "open", kind: "geometry", severity: "warn", text: "" })).toBe("defect");
    expect(classOfObservation({ id: "components", kind: "geometry", severity: "info", text: "" })).toBe("info");
    expect(classOfObservation({ id: "overhang", kind: "estimate", severity: "warn", text: "" })).toBe("risk");
    expect(classOfCheck({ id: "temps-limit", label: "", status: "fail", detail: "" })).toBe("safety");
    expect(classOfCheck({ id: "homing", label: "", status: "warn", detail: "Homing is left to the printer's PRINT_START macro" })).toBe("unknown");
    expect(classOfCheck({ id: "layer-gaps", label: "", status: "warn", detail: "1 layer(s)…" })).toBe("risk");
    expect(classOfCheck({ id: "end", label: "", status: "pass", detail: "" })).toBeNull();
    const items = itemsFromChecks([
      { id: "layer-gaps", label: "No layers printed in mid-air", status: "warn", detail: "x", at: { z: 25.6 } },
      { id: "print-bounds", label: "Inside", status: "fail", detail: "y", at: { x: 300, y: 10, z: 0.2 } },
    ]);
    expect(items.map((i) => i.cls)).toEqual(["safety", "risk"]);
    expect(items[0].where).toEqual({ kind: "gcode", z: 0.2, point: [300, 10, 0.2] });
    expect(items[1].where).toEqual({ kind: "gcode", z: 25.6, point: null });
    expect(items[1].suggest).toMatch(/supports/);
  });
});

describe("preflight locations", () => {
  it("locates open edges in printer coordinates", () => {
    const r = importModel(new Uint8Array(readFileSync("tests/fixtures/models/defects/open-cube.stl")), "open-cube.stl", { displayTriangles: 1e6, maxTriangles: 1e6, maxFileBytes: 1e8 });
    const part = r.parts[0];
    const h = meshHealth(part.positions, part.analysis);
    expect(h.openEdgeSegments.length / 6).toBe(part.analysis.openEdges);
    const w = locateObservation("open", h, I);
    expect(w?.kind).toBe("segments");
    if (w?.kind === "segments") expect(w.box.min[0]).toBeGreaterThanOrEqual(part.analysis.bounds.min[0] + 10 - 1e-4);
  });

  it("an overhang box covers only downward faces above the first layer", () => {
    // A 20 mm cube: its bottom lies on the plate (no overhang); lifted 5 mm, the bottom overhangs.
    const cube = box(20, 20, 20);
    expect(overhangBox(cube, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 10, 1], 45)).toBeNull();
    // The cube on a 2 mm pillar: its bottom (10 mm up) overhangs; the pillar's foot is on the plate.
    const top = cube.slice();
    for (let i = 2; i < top.length; i += 3) top[i] += 15;
    const lifted = new Float32Array([...top, ...box(2, 2, 10)]);
    const b = overhangBox(lifted, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1], 45)!;
    expect(b.min[2]).toBeCloseTo(10, 3);
    expect(b.max[2] - b.min[2]).toBeLessThan(0.01);
    expect(b.max[0] - b.min[0]).toBeCloseTo(20, 3);
  });

  it("explains without pointing when the geometry doesn't say where", () => {
    expect(locateObservation("nonmanifold", null, I)).toBeNull();
    expect(locateObservation("plate-too_tall", null, I)).toEqual({ kind: "object" });
  });
});

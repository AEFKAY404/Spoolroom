import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importModel } from "@/lib/mesh/import";
import { checkSlicingSupport } from "@/studio/slicing/support";
import { defaultSettings } from "./settings/presets";
import { exportUnlocked, PROFILE_VALIDATION, stageSettings, VALIDATION_STAGES, validationFileName, validationStageFor, validationStatus } from "./validation";

const ident = { scale: [1, 1, 1], rotationDeg: [0, 0, 0] };

describe("physical-validation export gate", () => {
  it("keeps every profile unvalidated until supervised prints are reported", () => {
    expect(PROFILE_VALIDATION["sovol-sv06:PLA"]).toBe("unvalidated");
    expect(exportUnlocked("sovol-sv06", "PLA")).toBe(false);
    expect(exportUnlocked("sovol-sv06", "PETG")).toBe(false);
    expect(validationStatus("unknown-printer", "PLA")).toBe("unvalidated");
  });

  it("the published validation models are exactly the reviewed files", () => {
    for (const s of VALIDATION_STAGES) {
      const bytes = new Uint8Array(readFileSync(join(process.cwd(), "public", s.file)));
      expect(importModel(bytes, s.fileName, { displayTriangles: 1e6, maxTriangles: 1e6, maxFileBytes: 1e8 }).sha256).toBe(s.sha256);
    }
  });

  it("recognises a stage only for the exact model, unscaled, with exactly the reviewed settings", () => {
    const [first, cube] = VALIDATION_STAGES;
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], stageSettings(cube), "standard", "sovol-sv06")?.id).toBe("calibration-cube");
    expect(validationStageFor([{ sha256: first.sha256, ...ident }], stageSettings(first), "standard", "sovol-sv06")?.id).toBe("first-layer");
    // Spool-derived physical values may differ.
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], { ...stageSettings(cube), filamentDiameter: 1.73, density: 1.25 }, "standard", "sovol-sv06")).not.toBeNull();
    // Anything else doesn't qualify.
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], { ...stageSettings(cube), infillDensity: 20 }, "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], { ...stageSettings(cube), nozzleTempFirstLayer: 230 }, "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], defaultSettings("PETG"), "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], stageSettings(cube), "fine", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, scale: [1.01, 1.01, 1.01], rotationDeg: [0, 0, 0] }], stageSettings(cube), "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, scale: [1, 1, 1], rotationDeg: [0, 0, 45] }], stageSettings(cube), "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }, { sha256: cube.sha256, ...ident }], stageSettings(cube), "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: "0".repeat(64), ...ident }], stageSettings(cube), "standard", "sovol-sv06")).toBeNull();
    expect(validationStageFor([{ sha256: cube.sha256, ...ident }], stageSettings(cube), "standard", "other-printer")).toBeNull();
  });

  it("names validation downloads as such", () => {
    expect(validationFileName(VALIDATION_STAGES[1], "ab".repeat(32))).toBe("spoolroom-validation-2-calibration-cube_sv06-pla_abababababab.gcode");
  });
});

describe("slicing browser support", () => {
  const ok = { wasm: true, worker: true, secure: true, isolated: true, sharedMemory: true, deviceMemory: 8, chromium: true, mobile: false };
  it("desktop Chromium: supported", () => {
    expect(checkSlicingSupport({ device: "desktop" }, ok)).toEqual({ ok: true });
  });
  it("other desktop browsers that pass the capability checks: allowed, but marked untested", () => {
    const r = checkSlicingSupport({ device: "desktop" }, { ...ok, chromium: false });
    expect(r.ok && r.untested).toMatch(/hasn't been tested/);
  });
  it("phones: disabled before anything is downloaded; tablets (v2.9) slice with the usual checks, labelled untested", () => {
    expect(checkSlicingSupport({ device: "phone" }, ok)).toMatchObject({ ok: false, code: "phone" });
    expect(checkSlicingSupport({ device: "desktop" }, { ...ok, mobile: true })).toMatchObject({ ok: false, code: "phone" });
    expect(checkSlicingSupport({ device: "tablet" }, { ...ok, mobile: true })).toMatchObject({ ok: true, untested: expect.stringMatching(/tablets/) });
    expect(checkSlicingSupport({ device: "tablet" }, { ...ok, mobile: true, deviceMemory: 2 })).toMatchObject({ ok: false, code: "low_memory" });
    expect(checkSlicingSupport({ device: "tablet" }, { ...ok, mobile: true, isolated: false })).toMatchObject({ ok: false, code: "not_isolated" });
  });
  it("missing capabilities give an explanation instead of a hang", () => {
    expect(checkSlicingSupport({ device: "desktop" }, { ...ok, sharedMemory: false })).toMatchObject({ ok: false, code: "no_shared_memory" });
    expect(checkSlicingSupport({ device: "desktop" }, { ...ok, isolated: false })).toMatchObject({ ok: false, code: "not_isolated", canReload: true });
    expect(checkSlicingSupport({ device: "desktop" }, { ...ok, wasm: false })).toMatchObject({ ok: false, code: "no_wasm" });
  });
});

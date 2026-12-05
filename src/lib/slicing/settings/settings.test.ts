import { describe, expect, it } from "vitest";
import { SOVOL_SV06, type PrinterProfile } from "@/lib/printers/profile";
import { ORCA_SETTINGS_SUPPORT } from "../engines/orcawasm/mapping";
import { defaultSettings, MATERIAL_PRESETS, matchSlicingPrinter, materialFromName, QUALITY_PRESETS, SV06_SLICING } from "./presets";
import { FIELDS, SECTIONS, type PrintSettings } from "./schema";
import { hasErrors, validateSettings, volumetricFlow } from "./validate";

const v = (over: Partial<PrintSettings>) => validateSettings({ ...defaultSettings(), ...over }, SV06_SLICING, ORCA_SETTINGS_SUPPORT);
const codes = (over: Partial<PrintSettings>, sev: "error" | "warning" = "error") => v(over).filter((i) => i.severity === sev).map((i) => `${i.field}:${i.code}`);

describe("settings schema", () => {
  it("every field has a section, unit or options, and a default inside its range", () => {
    const d = defaultSettings();
    for (const f of FIELDS) {
      expect(SECTIONS.some((s) => s.id === f.section)).toBe(true);
      const val = d[f.id];
      if (f.kind === "number") {
        expect(typeof val).toBe("number");
        expect(val as number).toBeGreaterThanOrEqual(f.min);
        expect(val as number).toBeLessThanOrEqual(f.max);
      } else if (f.kind === "enum") expect(f.options.map((o) => o.value)).toContain(val);
      else expect(typeof val).toBe("boolean");
    }
  });

  it("every built-in preset combination validates without errors on the SV06", () => {
    expect(SV06_SLICING.materials).toEqual(["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA"]);
    for (const m of SV06_SLICING.materials) {
      for (const q of Object.keys(QUALITY_PRESETS) as (keyof typeof QUALITY_PRESETS)[]) {
        const issues = validateSettings(defaultSettings(m, q), SV06_SLICING, ORCA_SETTINGS_SUPPORT);
        expect(issues.filter((i) => i.severity === "error"), `${m}/${q}`).toEqual([]);
      }
    }
    // PA and PC exist only for registry printers whose vendor ships a tuned profile.
    for (const m of ["PA", "PC"] as const) {
      expect(validateSettings(defaultSettings(m), SV06_SLICING, ORCA_SETTINGS_SUPPORT).map((i) => i.code)).toContain("material_unavailable");
      expect(MATERIAL_PRESETS[m].engineBase).toBeNull();
    }
  });

  it("the OrcaWasm adapter maps every field in the schema", () => {
    expect([...ORCA_SETTINGS_SUPPORT.supported].sort()).toEqual(FIELDS.map((f) => f.id).sort());
  });
});

describe("settings validation", () => {
  it("variable layer height with organic tree supports is refused before slicing (the engine rejects it); other styles pass", () => {
    const codes = (over: Partial<PrintSettings>) => v({ adaptiveLayers: true, supportEnabled: true, supportType: "tree", ...over }).map((i) => i.code);
    expect(codes({ treeSupportStyle: "organic" })).toContain("adaptive_organic");
    expect(codes({ treeSupportStyle: "default" })).toContain("adaptive_organic");
    expect(codes({ treeSupportStyle: "tree_slim" })).not.toContain("adaptive_organic");
    expect(v({ adaptiveLayers: true, supportEnabled: true, supportType: "normal" }).map((i) => i.code)).not.toContain("adaptive_organic");
  });

  it("rejects out-of-range, wrong-type and unknown values (untrusted presets)", () => {
    expect(codes({ infillDensity: 120 })).toContain("infillDensity:range");
    expect(codes({ wallLoops: 2.5 })).toContain("wallLoops:integer");
    expect(codes({ layerHeight: "0.2" as unknown as number })).toContain("layerHeight:type");
    expect(codes({ infillPattern: "spiral" as never })).toContain("infillPattern:option");
    expect(hasErrors(validateSettings({ ...defaultSettings(), version: 99 as never }, SV06_SLICING))).toBe(true);
  });

  it("enforces the printer's limits and the nozzle relationship", () => {
    expect(codes({ nozzleTemp: 305 })).toContain("nozzleTemp:printer_limit");
    expect(codes({ bedTempFirstLayer: 105 })).toContain("bedTempFirstLayer:printer_limit");
    expect(codes({ layerHeight: 0.3, firstLayerHeight: 0.3 })).toEqual([]);
    // 0.32 mm is the nozzle limit, but it makes the 0.38 mm top-surface/support lines too narrow.
    expect(codes({ layerHeight: 0.32 })).toEqual(["topSurfaceWidth:width_vs_layer", "supportWidth:width_vs_layer"]);
    expect(codes({ layerHeight: 0.33 })).toContain("layerHeight:layer_vs_nozzle");
    expect(codes({ acceleration: 1500 })).toContain("acceleration:printer_limit");
    expect(codes({ filamentDiameter: 2.85 })).toContain("filamentDiameter:filament_diameter");
    expect(codes({ lineWidth: 0.25, layerHeight: 0.24 })).toContain("lineWidth:width_vs_layer");
    expect(codes({ fanMin: 90, fanMax: 50 })).toContain("fanMin:fan_order");
  });

  it("warns (doesn't block) on profile windows, material ranges, speed limits and flow", () => {
    expect(codes({ layerHeight: 0.28 }, "warning")).toContain("layerHeight:layer_profile_window");
    expect(codes({ nozzleTemp: 250 }, "warning")).toContain("nozzleTemp:material_range");
    expect(codes({ travelSpeed: 150 }, "warning")).toContain("travelSpeed:printer_speed_limit");
    expect(codes({ infillSpeed: 80, layerHeight: 0.24, maxVolumetricSpeed: 5 }, "warning")).toContain("infillSpeed:volumetric");
    expect(codes({ topLayers: 0, topThickness: 0 }, "warning")).toContain("topLayers:open_top");
  });

  it("computes volumetric flow", () => {
    expect(volumetricFlow(0.44, 0.2, 60)).toBeCloseTo(5.28, 2);
  });
});

describe("presets", () => {
  it("keeps upstream values except where the SV06 limit applies (ABS/ASA first-layer bed)", () => {
    expect(MATERIAL_PRESETS.PLA.values.nozzleTemp).toBe(220);
    expect(MATERIAL_PRESETS.ABS.values.bedTempFirstLayer).toBe(100);
    expect(MATERIAL_PRESETS.ABS.notes.join(" ")).toMatch(/105 °C/);
  });

  it("takes diameter and density from the spool, not the material preset", () => {
    const s = defaultSettings("PETG", "standard", { material: "PETG", diameterMm: 1.75, density: 1.29 });
    expect(s.density).toBe(1.29);
    expect(s.nozzleTemp).toBe(255);
  });

  it("matches spool names to materials conservatively", () => {
    expect(materialFromName("eSUN PLA+ Black")).toBe("PLA+");
    expect(materialFromName("PLA Basic")).toBe("PLA");
    expect(materialFromName("PETG HF")).toBe("PETG");
    expect(materialFromName("TPU 95A")).toBe("TPU");
    expect(materialFromName("ASA")).toBe("ASA");
    expect(materialFromName("Nylon CF")).toBeNull();
  });

  it("matches the SV06 slicing profile, never the SV06 Plus, and flags disagreements", () => {
    expect(matchSlicingPrinter(SOVOL_SV06)).toEqual({ profile: SV06_SLICING, conflicts: [] });
    const plus: PrinterProfile = { ...SOVOL_SV06, name: "SV06 Plus", model: "Sovol SV06 Plus", bedX: 300, bedY: 300, maxZ: 340 };
    expect(matchSlicingPrinter(plus).profile).toBeNull();
    const odd: PrinterProfile = { ...SOVOL_SV06, nozzleMm: 0.6, maxZ: 240 };
    expect(matchSlicingPrinter(odd).conflicts).toHaveLength(2);
    expect(matchSlicingPrinter({ ...SOVOL_SV06, model: "Prusa MK4", name: "MK4" }).profile).toBeNull();
  });
});

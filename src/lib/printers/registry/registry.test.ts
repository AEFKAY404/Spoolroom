import { describe, expect, it } from "vitest";
import { compatible, evalCondition } from "../../../../scripts/profiles/lib/compat";
import { simplePolygon } from "../../../../scripts/profiles/import";
import { points, rings, templateFacts } from "../../../../scripts/profiles/lib/classify";
import { catalogSettings } from "@/lib/slicing/engines/orcawasm/mapping";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { validateSettings } from "@/lib/slicing/settings/validate";
import { cleanPrinterPrefs } from "@/studio/slicing/catalog-printer";
import { filterEntries, groupEntries } from "@/studio/slicing/printer-selector";
import { deriveSettings, effectiveProcess, mergeChain } from "./derive";
import { catalogPrinter, type PrinterInputs } from "./printer";
import type { CatalogEntry } from "./types";

const machine = {
  printer_model: "Test K1", nozzle_diameter: ["0.4"], gcode_flavor: "klipper", printable_area: ["0x0", "220x0", "220x220", "0x220"],
  retraction_length: ["0.8"], retraction_speed: ["30"], z_hop: ["0.2"], use_relative_e_distances: "1",
};
const process = {
  layer_height: "0.2", initial_layer_print_height: "0.2", line_width: "0.42", outer_wall_line_width: "0.42", inner_wall_line_width: "0.45",
  sparse_infill_line_width: "0.45", top_surface_line_width: "0.42", support_line_width: "0", wall_loops: "2", top_shell_layers: "4", bottom_shell_layers: "3",
  sparse_infill_density: "15%", sparse_infill_pattern: "crosshatch", outer_wall_speed: "200", inner_wall_speed: "300", sparse_infill_speed: "270",
  top_surface_speed: "100%", initial_layer_speed: "50", travel_speed: "500", default_acceleration: "5000", brim_type: "auto_brim", skirt_loops: "0",
  seam_position: "aligned", support_type: "normal(auto)", support_base_pattern: "default",
};
const filament = { nozzle_temperature: ["220"], nozzle_temperature_initial_layer: ["220"], hot_plate_temp: ["60"], hot_plate_temp_initial_layer: ["60"], filament_density: ["1.24"], filament_diameter: ["1.75"], filament_retraction_length: ["nil"], filament_max_volumetric_speed: ["21"] };

function inputs(over: Partial<PrinterInputs> = {}): PrinterInputs {
  return {
    catalogVersion: "test",
    variant: {
      id: "test-k1-0.4", name: "Test K1 (0.4 nozzle)", displayName: "Test K1", model: "Test K1", nozzle: 0.4, bed: { x0: 0, y0: 0, x1: 220, y1: 220 }, maxZ: 250, firmware: "klipper",
      excluded: [[[200, 200], [220, 200], [220, 220], [200, 220]]], filamentDiameter: 1.75, materials: ["PLA"],
      safety: { templateCommands: ["G28", "G90", "M83", "M104", "M109", "M140", "M190", "G1", "G92", "PRINT_START"], templateMoves: { x0: 0, y0: 0, x1: 0, y1: 0 }, maxSpeedXY: 600, maxAccel: 20000, layerHeight: { min: 0.08, max: 0.32 }, bedType: "Textured PEI Plate", relativeE: true, startMacro: null },
    },
    process: { id: "p", name: "0.20mm Standard @Test", chain: ["a"] },
    filament: { id: "f", name: "Generic PLA @Test", material: "PLA", chain: ["b"], nozzleRange: [190, 240], templateCommands: [] },
    machineChain: ["c"],
    configs: { machine, process, filament },
    ...over,
  };
}

describe("preset compatibility (desktop rules)", () => {
  it("evaluates the condition grammar and refuses what it can't parse", () => {
    expect(evalCondition('printer_model=~/.*K1.*/ and nozzle_diameter[0]==0.4', machine)).toEqual({ ok: true });
    expect(evalCondition("nozzle_diameter[0]==0.6", machine)).toEqual({ ok: false });
    expect(evalCondition('printer_model!~/K1/', machine)).toEqual({ ok: false });
    const r = evalCondition("nozzle_diameter[0]>0.3", machine);
    expect(r.ok).toBe(false);
    expect("unsupported" in r && r.unsupported).toBeTruthy();
  });
  it("lets compatible_printers win over the condition", () => {
    expect(compatible({ compatible_printers: ["Other"], compatible_printers_condition: "" }, "Test K1 (0.4 nozzle)", machine)).toEqual({ ok: false });
    expect(compatible({ compatible_printers: ["Test K1 (0.4 nozzle)"] }, "Test K1 (0.4 nozzle)", machine)).toEqual({ ok: true });
    expect(compatible({}, "x", machine)).toEqual({ ok: true });
  });
});

describe("resolving presets", () => {
  it("merges inheritance chains base-first and drops preset identity keys", () => {
    expect(mergeChain([{ name: "base", a: "1", b: "1" }, { inherits: "base", b: "2" }])).toEqual({ a: "1", b: "2" });
  });
  it("reads profiles as the engine does (obsolete percentages, ignored keys, negative ironing angle)", () => {
    expect(effectiveProcess({ top_surface_speed: "100%", silent_mode: "1", ironing_angle: "-1", wall_loops: "3" })).toEqual({ top_surface_speed: "100", ironing_angle: "0", wall_loops: "3" });
    expect(effectiveProcess({ resolution: "0" }).resolution).toBe("0.001");
    expect(effectiveProcess({ resolution: "0.0125" }).resolution).toBe("0.0125");
  });
  it("derives the panel's settings and flags values it can't represent", () => {
    const d = deriveSettings(machine, process, filament, "PLA", "Textured PEI Plate");
    expect(d.settings).toMatchObject({ layerHeight: 0.2, wallLoops: 2, infillDensity: 15, infillPattern: "crosshatch", outerWallSpeed: 200, topSurfaceSpeed: 100, retractionLength: 0.8, maxVolumetricSpeed: 21 });
    expect(d.foreign.adhesion).toMatch(/automatic brim/);
    expect(d.foreign.supportWidth).toMatch(/automatically/);
    // Textured PEI has no temperature key in this filament: the default applies, not another surface's value.
    expect(d.settings.bedTemp).toBe(60);
  });
});

describe("catalog printer profiles", () => {
  const { printer, derived } = catalogPrinter(inputs());
  it("never uses SV06 defaults and records provenance", () => {
    expect(printer.id).toBe("catalog:test-k1-0.4|p|f");
    expect(printer.flavor).toBe("klipper");
    expect(printer.engineProfile.orcawasm).toBe("catalog");
    expect(printer.maxNozzleTempC).toBe(240);
    expect(printer.provenance).toMatch(/OrcaSlicer v2\.4\.2/);
  });
  it("sends only corrections and the groups the person changed", () => {
    const base = derived.settings;
    expect(catalogSettings(base, printer.catalog!)).toEqual({ use_relative_e_distances: "1", curr_bed_type: "Textured PEI Plate", adaptive_layer_height: "0", adaptive_layer_height_quality: "0.5" });
    const changed = catalogSettings({ ...base, infillDensity: 30, retractionLength: 1 }, printer.catalog!);
    expect(changed).toMatchObject({ sparse_infill_density: "30%", retraction_length: "1", filament_retraction_length: "1" });
    expect(Object.keys(changed)).not.toContain("wall_loops");
    expect(catalogSettings({ ...base, ironingType: "top", fuzzySkin: "external" }, printer.catalog!)).toMatchObject({ ironing_type: "top", fuzzy_skin: "external" });
    // A setting whose profile value isn't representable is applied once the person sets it, even to the shown value.
    const touched = catalogPrinter(inputs({ touched: ["adhesion"] })).printer;
    expect(catalogSettings(base, touched.catalog!)).toMatchObject({ brim_type: "no_brim", skirt_loops: "0" });
  });
  it("accepts the presets' own values and still enforces limits", () => {
    expect(validateSettings(derived.settings, printer).filter((i) => i.severity === "error")).toEqual([]);
    expect(validateSettings({ ...derived.settings, nozzleTemp: 260 }, printer).map((i) => i.code)).toContain("printer_limit");
    expect(validateSettings({ ...derived.settings, materialType: "PC" }, printer).map((i) => i.code)).toContain("material_unavailable");
  });
});

describe("G-code safety checks for catalog printers", () => {
  const { printer, derived } = catalogPrinter(inputs());
  const gcode = (body: string[]) => ["; HEADER_BLOCK_START", "; HEADER_BLOCK_END", "G90", "M83", "M140 S60", "M104 S220", "M190 S60", "M109 S220", "G28", "G92 E0", ";LAYER_CHANGE", ";Z:0.2", "G1 Z0.2 F600", ...body, "M104 S0", "M140 S0", ""].join("\n");
  const fails = (t: string) => validateGeneratedGcode(t, printer, derived.settings).checks.filter((c) => c.status === "fail").map((c) => c.id);
  it("passes a plain print", () => {
    expect(fails(gcode(["G1 X50 Y50 F3000", "G1 X60 Y50 E0.5 F1800", "G1 X60 Y60 E0.5"]))).toEqual([]);
  });
  it("blocks commands nobody reviewed, extrusion in an excluded area and moves off the bed", () => {
    expect(fails(gcode(["M500", "G1 X60 Y50 E0.5"]))).not.toEqual([]);
    expect(fails(gcode(["SET_GCODE_OFFSET Z=1", "G1 X60 Y50 E0.5"]))).toContain("unknown");
    expect(fails(gcode(["G1 X205 Y205 F3000", "G1 X210 Y210 E0.5"]))).toContain("excluded-area");
    expect(fails(gcode(["G1 X60 Y50 E0.5", "G1 X260 Y50 F3000"])).length).toBeGreaterThan(0);
  });
});

describe("importer shape checks", () => {
  it("recognises simple polygons", () => {
    expect(simplePolygon([[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(true);
    expect(simplePolygon([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]])).toBe(true);
    expect(simplePolygon([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(false);
    expect(simplePolygon([[25, 245], [25, 240], [115, 240], [115, 245], [208, 245], [208, 240], [245, 240], [245, 245], [208, 245]])).toBe(false);
  });
  it("reads bed outlines written as one string or as several rings in one list", () => {
    expect(points(["0x0,11x0,11x16,0x16"])).toEqual([[0, 0], [11, 0], [11, 16], [0, 16]]);
    // Kobra 3: the whole bed, then the printable inside (a 2 mm frame).
    const frame = points(["0x0", "255x0", "255x255", "0x255", "0x0", "2x2", "2x253", "253x253", "253x2", "2x2"])!;
    expect(rings(frame).map((r) => r.length)).toEqual([4, 4]);
    // Kobra 3 Max: two side strips and zero-area padding.
    const strips = points(["0x0", "3x0", "3x420", "0x420", "0x0", "423x0", "423x0", "426x0", "426x420", "423x420", "423x0", "0x0", "0x0"])!;
    expect(rings(strips)).toEqual([[[0, 0], [3, 0], [3, 420], [0, 420]], [[423, 0], [426, 0], [426, 420], [423, 420]]]);
  });
  it("records the temperatures a machine's own templates set, not placeholders", () => {
    const t = templateFacts({ machine_start_gcode: "M104 S250 ; clean\nM109 S[nozzle_temperature_initial_layer]\nM140 S60" }, ["machine_start_gcode"]);
    expect([t.nozzleC, t.bedC]).toEqual([250, 60]);
    const flush = templateFacts({ machine_start_gcode: "M109 S{max(250, min(290, nozzle_temperature_initial_layer[0] + 15))} C2 W1" }, ["machine_start_gcode"]);
    expect(flush.nozzleC).toBe(250);
  });
  it("reads template commands, macros and non-command lines", () => {
    const t = templateFacts({ machine_start_gcode: "PRINT_START BED=[bed_temperature_initial_layer_single]\nT[initial_tool]\nG1 X5 Y-2 F3000", layer_change_gcode: "[layer_num] @ [layer_z]mm" }, ["machine_start_gcode", "layer_change_gcode"]);
    expect(t.startMacro).toBe("PRINT_START");
    expect(t.commands).toEqual(expect.arrayContaining(["PRINT_START", "T0", "G1"]));
    expect(t.textLines).toHaveLength(1);
    expect(t.moves).toEqual({ x0: 5, y0: -2, x1: 5, y1: -2 });
  });
});

describe("printer selector and stored choices", () => {
  const e = (id: string, over: Partial<CatalogEntry>): CatalogEntry => ({ id, name: id, displayName: id, vendor: "V", model: id, modelId: id, nozzle: 0.4, volume: [220, 220, 250], firmware: "marlin", status: "experimental", reasons: [], materials: ["PLA"], popular: false, ...over });
  const all = [e("k1", { vendor: "Creality", firmware: "klipper", popular: true, volume: [220, 220, 250] }), e("mk4", { vendor: "Prusa", volume: [250, 210, 220] }), e("big", { vendor: "Creality", volume: [350, 350, 400], nozzle: 0.6 }), e("x", { status: "unsupported", reasons: ["no"] })];
  const f = { q: "", vendor: null, popular: false, recent: null, nozzle: "any", size: 0, firmware: "any" as const, status: "available" as const };
  it("filters locally", () => {
    expect(filterEntries(all, f).map((x) => x.id)).toEqual(["k1", "mk4", "big"]);
    expect(filterEntries(all, { ...f, status: "all" })).toHaveLength(4);
    expect(filterEntries(all, { ...f, q: "creality k1" }).map((x) => x.id)).toEqual(["k1"]);
    expect(filterEntries(all, { ...f, firmware: "klipper" }).map((x) => x.id)).toEqual(["k1"]);
    expect(filterEntries(all, { ...f, size: 300 }).map((x) => x.id)).toEqual(["big"]);
    expect(filterEntries(all, { ...f, nozzle: "0.6" }).map((x) => x.id)).toEqual(["big"]);
    expect(filterEntries(all, { ...f, popular: true }).map((x) => x.id)).toEqual(["k1"]);
    expect(filterEntries(all, { ...f, recent: ["mk4"] }).map((x) => x.id)).toEqual(["mk4"]);
  });
  it("groups nozzle variants by model, keeping distinct hardware apart", () => {
    const k = (id: string, nozzle: number, volume: [number, number, number] = [220, 220, 250]) => e(id, { vendor: "Creality", displayName: "Creality K1", model: "Creality K1", firmware: "klipper", nozzle, volume });
    const g = groupEntries([k("k1-0.6", 0.6), k("k1-0.4", 0.4), k("k1-big", 0.4, [300, 300, 300]), e("mk4", { vendor: "Prusa" })]);
    expect(g.map((x) => x.variants.map((v) => v.id))).toEqual([["k1-0.4", "k1-0.6"], ["k1-big"], ["mk4"]]);
  });
  it("keeps only well-formed stored choices", () => {
    expect(cleanPrinterPrefs({ v: 1, selected: "k1", recent: ["k1", 4, ""], choices: { k1: { process: "p", material: "PLA" }, bad: { material: "UNOBTAINIUM" } } })).toMatchObject({ selected: "k1", recent: ["k1"], choices: { k1: { process: "p", material: "PLA" }, bad: {} } });
    expect(cleanPrinterPrefs({ v: 2, selected: "k1" }).selected).toBeNull();
    expect(cleanPrinterPrefs("junk").selected).toBeNull();
  });
});

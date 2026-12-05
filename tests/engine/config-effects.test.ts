/**
 * Configuration-effect tests against the real OrcaWasm engine (docs/PRINT_CONFIGURATION.md).
 *
 * 1. Echo: every native key the adapter sends is applied by the engine — the value in the
 *    G-code's config block equals the value Spoolroom asked for. (OrcaWasm silently ignores
 *    unknown keys, so this is what catches a setting that would otherwise do nothing — the
 *    failure seen with Cura in Phase 2A.)
 * 2. Effect: representative changes alter the generated toolpaths in the expected direction.
 */
import { describe, expect, it } from "vitest";
import { toOrcaSettings } from "@/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { shape } from "@/lib/mesh/primitives";
import { analyzeMesh } from "@/lib/mesh/analysis";
import type { MeshAsset } from "@/lib/mesh/types";
import { ENGINE_PRESENT, model, onPlate, slice } from "./engine";

const same = (got: string | undefined, want: string) => {
  if (got === undefined) return false;
  const a = got.split(",")[0].trim().replace(/%$/, "");
  const b = want.replace(/%$/, "");
  return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Math.abs(Number(a) - Number(b)) < 1e-6 : a === b;
};
/**
 * Keys the engine applies but doesn't print in its config block, with the test that proves
 * their effect instead.
 */
const NOT_ECHOED: Record<string, string> = {
  adaptive_layer_height: "OrcaWasm bridge session option — the adaptive-layer test checks variable Z steps; the layer-height test checks exact counts with it off",
  adaptive_layer_height_quality: "OrcaWasm bridge session option — checked with adaptive layers on",
};
const typeCount = (text: string, t: string) => text.split("\n").filter((l) => l === `;TYPE:${t}`).length;
const cube = () => [onPlate(model("cube20-binary.stl"), 110, 110)];

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm: every mapped setting is applied", () => {
  it.each<[string, Partial<PrintSettings>]>([
    ["defaults (PLA standard)", {}],
    ["non-defaults", {
      materialType: "PETG", nozzleTemp: 245, nozzleTempFirstLayer: 250, bedTemp: 75, bedTempFirstLayer: 80, flowRatio: 0.95, maxVolumetricSpeed: 9, density: 1.27,
      layerHeight: 0.16, firstLayerHeight: 0.2, lineWidth: 0.45, outerWallWidth: 0.4, innerWallWidth: 0.46, infillWidth: 0.48, topSurfaceWidth: 0.4, supportWidth: 0.4, seamPosition: "back",
      wallLoops: 4, topLayers: 6, bottomLayers: 4, topThickness: 1, bottomThickness: 0.6, infillDensity: 30, infillPattern: "gyroid", infillOverlap: 15,
      outerWallSpeed: 30, innerWallSpeed: 45, infillSpeed: 55, topSurfaceSpeed: 28, firstLayerSpeed: 18, travelSpeed: 120, supportSpeed: 35, acceleration: 800,
      supportEnabled: true, supportType: "tree", supportBuildPlateOnly: true, supportThreshold: 35, supportPattern: "honeycomb", supportSpacing: 2.5, supportInterfaceLayers: 2, supportZDistance: 0.2, supportXYDistance: 0.5,
      adhesion: "brim", brimWidth: 6, fanMin: 30, fanMax: 90, noCoolingFirstLayers: 2, overhangFan: 70, retractionLength: 0.8, retractionSpeed: 35, zHop: 0.3, avoidCrossingWalls: true,
      supportPlacement: "enforcers", treeSupportStyle: "organic", supportInterfacePattern: "concentric", supportInterfaceSpacing: 0.3, supportBottomInterfaceLayers: 2,
      supportBottomZDistance: 0.25, supportExpansion: 1, treeBranchAngle: 30, treeBranchDistance: 3, treeBranchDiameter: 4, treeDiameterGrowth: 3, treeBrimWidth: 4,
    }],
    ["extended non-defaults (v2.2)", {
      wallGenerator: "classic", seamGap: 5, scarfSeam: "external", onlyOneWallTop: true, detectThinWall: false, ironingType: "topmost", ironingFlow: 12, ironingSpacing: 0.15, ironingSpeed: 25,
      bridgeFlow: 0.9, bridgeAngle: 30, xyContourCompensation: 0.05, xyHoleCompensation: 0.1, elephantFootCompensation: 0.15, resolution: 0.02,
      topSurfacePattern: "concentric", bottomSurfacePattern: "rectilinear", internalSolidPattern: "alignedrectilinear", infillDirection: 30, wallSequence: "outer wall/inner wall", infillCombination: true,
      infillPattern: "lightning", smallPerimeterSpeed: 40, bridgeSpeed: 20, gapFillSpeed: 25, internalSolidSpeed: 60,
      outerWallAccel: 500, innerWallAccel: 800, topSurfaceAccel: 600, travelAccel: 1000, firstLayerAccel: 400,
      adhesion: "brim", brimType: "brim_ears", brimObjectGap: 0.2, skirtHeight: 3, raftContactDistance: 0.15, raftExpansion: 2,
      slowDownForCooling: false, minLayerTime: 6, minPrintSpeed: 15, fullFanSpeedLayer: 4,
      deretractionSpeed: 25, zHop: 0.4, zHopType: "Spiral Lift", wipe: false, wipeDistance: 2, retractOnLayerChange: false, reduceInfillRetraction: false,
      fuzzySkin: "external", fuzzySkinThickness: 0.25, fuzzySkinPointDistance: 0.5,
    }],
    ["extended alternatives (v2.2)", { infillPattern: "adaptivecubic", adhesion: "skirt", skirtHeight: 2, materialType: "PETG" }],
    ["infill patterns (v2.2)", { infillPattern: "3dhoneycomb" }],
    ["infill patterns (v2.2) 2", { infillPattern: "tri-hexagon", adhesion: "raft", raftContactDistance: 0.2 }],
    ["infill patterns (v2.2) 3", { infillPattern: "concentric" }],
  ])("%s", async (_name, over) => {
    const settings = { ...defaultSettings(), ...over };
    const { config } = await slice(cube(), over);
    const sent = toOrcaSettings(settings, SV06_SLICING);
    const wrong = Object.entries(sent).filter(([k, v]) => !(k in NOT_ECHOED) && !same(config.get(k), v)).map(([k, v]) => `${k}: sent ${v}, engine used ${config.get(k) ?? "(missing)"}`);
    expect(wrong).toEqual([]);
  });
});

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm: settings change the output", () => {
  it("infill density: 30 % uses more filament than 15 %", async () => {
    const a = await slice(cube(), { infillDensity: 15 });
    const b = await slice(cube(), { infillDensity: 30 });
    expect(b.analysis.filamentLengthMm!).toBeGreaterThan(a.analysis.filamentLengthMm! * 1.05);
  });

  it("walls: four walls use more filament than two", async () => {
    const a = await slice(cube(), { wallLoops: 2 });
    const b = await slice(cube(), { wallLoops: 4 });
    expect(b.analysis.filamentLengthMm!).toBeGreaterThan(a.analysis.filamentLengthMm!);
    expect(typeCount(b.text, "Inner wall")).toBeGreaterThanOrEqual(typeCount(a.text, "Inner wall"));
  });

  it("layer height: 0.16 mm gives more layers than 0.28 mm", async () => {
    const a = await slice(cube(), { layerHeight: 0.16, firstLayerHeight: 0.2 });
    const b = await slice(cube(), { layerHeight: 0.28, firstLayerHeight: 0.2 });
    expect(a.analysis.layerCount).toBe(1 + Math.round((20 - 0.2) / 0.16));
    expect(b.analysis.layerCount).toBe(1 + Math.round((20 - 0.2) / 0.28));
  });

  it("supports: an overhanging model gets support, and it is counted as filament", async () => {
    const tee = [onPlate(model("tee_overhang.stl"), 110, 110)];
    const off = await slice(tee, { supportEnabled: false });
    const on = await slice(tee, { supportEnabled: true });
    expect(typeCount(off.text, "Support")).toBe(0);
    expect(typeCount(on.text, "Support")).toBeGreaterThan(0);
    expect(on.analysis.filamentLengthMm!).toBeGreaterThan(off.analysis.filamentLengthMm!);
  });

  it("adhesion: none, skirt, brim and raft each produce what they say", async () => {
    const none = await slice(cube(), { adhesion: "none" });
    const skirt = await slice(cube(), { adhesion: "skirt", skirtLoops: 3 });
    const brim = await slice(cube(), { adhesion: "brim", brimWidth: 8 });
    const raft = await slice(cube(), { adhesion: "raft", raftLayers: 3 });
    expect(typeCount(none.text, "Skirt") + typeCount(none.text, "Brim")).toBe(0);
    expect(typeCount(skirt.text, "Skirt")).toBeGreaterThan(0);
    expect(typeCount(brim.text, "Brim")).toBeGreaterThan(0);
    expect(raft.analysis.layerCount!).toBeGreaterThan(none.analysis.layerCount!);
    for (const r of [skirt, brim, raft]) expect(r.analysis.filamentLengthMm!).toBeGreaterThan(none.analysis.filamentLengthMm!);
  });

  it("temperatures reach the printer commands", async () => {
    const { text } = await slice(cube(), { nozzleTemp: 215, nozzleTempFirstLayer: 225, bedTemp: 58, bedTempFirstLayer: 62 });
    expect(text).toMatch(/^M190 S62\b/m);
    expect(text).toMatch(/^M109 S225\b/m);
    expect(text).toMatch(/^M104 S215\b/m);
    expect(text).toMatch(/^M140 S58\b/m);
  });

  it("speeds: the outer wall is commanded at the set speed", async () => {
    const { text } = await slice(cube(), { outerWallSpeed: 22 });
    const block = text.split(";TYPE:Outer wall").slice(2, 4).join("\n");
    expect(block).toMatch(/F1320\b/);
  });

  it("retraction length and z hop appear in travel moves", async () => {
    const { text } = await slice(cube(), { retractionLength: 0.8, zHop: 0.4 });
    expect(text).toMatch(/^G1 E-0?\.8\b/m);
    expect(text.split("\n").filter((l) => /^G1 Z/.test(l)).length).toBeGreaterThan(100);
  });

  it("flow ratio scales extrusion", async () => {
    const a = await slice(cube(), { flowRatio: 1 });
    const b = await slice(cube(), { flowRatio: 0.9 });
    expect(b.analysis.filamentLengthMm! / a.analysis.filamentLengthMm!).toBeCloseTo(0.9, 1);
  });

  it("infill pattern changes the toolpaths", async () => {
    const a = await slice(cube(), { infillPattern: "grid", infillDensity: 25 });
    const b = await slice(cube(), { infillPattern: "gyroid", infillDensity: 25 });
    expect(a.text.length).not.toBe(b.text.length);
  });
});

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm: extended settings change the output (v2.2)", () => {
  /** Layer heights after the first layer: the ;HEIGHT: right after each layer's ;Z: (other ;HEIGHT: lines are bridges). */
  const heights = (text: string) => [...text.matchAll(/^;LAYER_CHANGE\n;Z:[\d.]+\n;HEIGHT:([\d.]+)$/gm)].slice(1).map((m) => Math.round(Number(m[1]) * 1000) / 1000);
  const suzanne = () => [onPlate(model("realworld/blender-suzanne-subsurf2-binary.stl"), 110, 110)];
  const ball = () => {
    const positions = shape("sphere", 30);
    const { analysis, hull } = analyzeMesh(positions);
    const asset: MeshAsset = { id: "sphere", name: "Sphere", format: "generated", fileName: "sphere", sha256: "shape:sphere:30", unit: "mm", positions, preview: null, hull, sourceOffset: [0, 0, 0], analysis, warnings: [] };
    return [onPlate(asset, 110, 110)];
  };

  it("SV06 defaults leave the G-code as it was: extended keys equal the engine's own profile values", async () => {
    // Sent explicitly now; the defaults are the values the reviewed SV06 chain already resolved to.
    const { config } = await slice(cube(), {});
    expect(config.get("slow_down_layer_time")).toBe("4");
    expect(config.get("deretraction_speed")).toBe("30");
    expect(config.get("internal_solid_infill_speed")).toBe("40");
    const petg = await slice(cube(), defaultSettings("PETG"));
    expect(petg.config.get("slow_down_layer_time")).toBe("8");
  });

  it("automatic variable layer height: varying Z steps within the layer limits", async () => {
    const fixed = await slice(ball(), {});
    // Fixed layers: 0.2 mm throughout (the engine may shorten the last layer or two to meet the top).
    expect(heights(fixed.text).filter((h) => h !== 0.2).length).toBeLessThanOrEqual(2);
    const adaptive = await slice(ball(), { adaptiveLayers: true, adaptiveQuality: 0.2 });
    const d = heights(adaptive.text);
    expect(new Set(d).size).toBeGreaterThan(5);
    expect(Math.min(...d)).toBeGreaterThanOrEqual(SV06_SLICING.layerHeight.min - 1e-6);
    expect(Math.max(...d)).toBeLessThanOrEqual(SV06_SLICING.layerHeight.max + 1e-6);
    const coarse = await slice(ball(), { adaptiveLayers: true, adaptiveQuality: 0.9 });
    expect(coarse.analysis.layerCount!).toBeLessThan(adaptive.analysis.layerCount!);
  });

  it("ironing adds ironing toolpaths on top surfaces", async () => {
    const a = await slice(cube(), {});
    const b = await slice(cube(), { ironingType: "top" });
    expect(typeCount(a.text, "Ironing")).toBe(0);
    expect(typeCount(b.text, "Ironing")).toBeGreaterThan(0);
  });

  it("fuzzy skin jitters the outer wall (more points per layer)", async () => {
    const lines = (t: string) => t.split("\n").filter((l) => l.startsWith("G1 ")).length;
    const a = await slice(cube(), {});
    const b = await slice(cube(), { fuzzySkin: "external", fuzzySkinPointDistance: 0.3 });
    expect(lines(b.text)).toBeGreaterThan(lines(a.text) * 1.5);
  });

  it("spiral vase: no infill and no inner walls, Z rises continuously", async () => {
    const cyl = [onPlate(model("cylinder30x40.stl"), 110, 110)];
    const b = await slice(cyl, { spiralVase: true });
    expect(typeCount(b.text, "Sparse infill")).toBe(0);
    expect(typeCount(b.text, "Inner wall")).toBe(0);
    expect(b.text).toMatch(/^G1 Z[\d.]+ X[\d.]+ Y[\d.]+ E/m);
    const v = validateGeneratedGcode(b.text, SV06_SLICING, { ...defaultSettings(), spiralVase: true });
    expect(v.checks.filter((c) => c.status !== "pass")).toEqual([]);
  });

  it("adaptive layers, ironing, fuzzy skin and brim ears pass Spoolroom's G-code validation", async () => {
    const over: Partial<PrintSettings> = { adaptiveLayers: true, ironingType: "top", fuzzySkin: "external", adhesion: "brim", brimType: "brim_ears" };
    const { text } = await slice(ball(), over);
    const v = validateGeneratedGcode(text, SV06_SLICING, { ...defaultSettings(), ...over });
    expect(v.checks.filter((c) => c.status !== "pass")).toEqual([]);
    // The open Suzanne fixture (168 open edges, self-intersections) slices empty between Z 21.4 and
    // 25.6 with fixed and variable layers alike: the check warns in both; supports fill the gap.
    const gapOf = async (over: Partial<PrintSettings>) => {
      const r = await slice(suzanne(), over);
      return validateGeneratedGcode(r.text, SV06_SLICING, { ...defaultSettings(), ...over }).checks.find((c) => c.id === "layer-gaps")!.status;
    };
    expect(await gapOf({})).toBe("warn");
    expect(await gapOf({ adaptiveLayers: true, adaptiveQuality: 0.2 })).toBe("warn");
    expect(await gapOf({ adaptiveLayers: true, supportEnabled: true })).toBe("pass");
  });

  it("brim ears: much less brim than a full outer brim", async () => {
    const full = await slice(cube(), { adhesion: "brim", brimWidth: 5 });
    const ears = await slice(cube(), { adhesion: "brim", brimWidth: 5, brimType: "brim_ears" });
    expect(ears.analysis.filamentLengthMm!).toBeLessThan(full.analysis.filamentLengthMm!);
  });
});


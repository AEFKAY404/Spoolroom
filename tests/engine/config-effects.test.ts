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
  adaptive_layer_height: "OrcaWasm bridge session option — the layer-height test asserts exact layer counts, which adaptive layers would change",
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

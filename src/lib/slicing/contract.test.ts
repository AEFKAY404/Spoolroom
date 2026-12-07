import { describe, expect, it } from "vitest";
import { importModel } from "@/lib/mesh/import";
import { writeBinaryStl } from "@/lib/mesh/stl";
import type { MeshAsset } from "@/lib/mesh/types";
import { SLICING_CONTRACT_VERSION, settingsHash, sliceObjectFrom, validateSliceRequest, type SliceRequest } from "./contract";
import { orcaCapabilities } from "./engines/orcawasm/host";
import { nativeOverrides, orcaProject, rowMajor, stlBytes, toOrcaSettings } from "./engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING } from "./settings/presets";

const CAPS = orcaCapabilities("browser-worker");

function cube(size = 20): MeshAsset {
  const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]].map((p) => p.map((c) => c * size));
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]];
  const pos = new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i])));
  const r = importModel(writeBinaryStl(pos), "cube.stl", { displayTriangles: 1_000_000, maxTriangles: 2_000_000, maxFileBytes: 1 << 30 });
  return { id: "m1", fileName: r.fileName, sha256: r.sha256, ...r.parts[0] } as MeshAsset;
}
const at = (asset: MeshAsset, p: [number, number, number], rot: [number, number, number] = [0, 0, 0], s = 1) =>
  sliceObjectFrom(asset, { position: p, rotationDeg: rot, scale: [s, s, s] }, "a", "Cube");

function request(objects: SliceRequest["objects"], over: Partial<SliceRequest["settings"]> = {}): SliceRequest {
  return { contractVersion: SLICING_CONTRACT_VERSION, printer: SV06_SLICING, settings: { ...defaultSettings(), ...over }, objects };
}
const errors = (r: SliceRequest, isolated = true) => validateSliceRequest(r, CAPS, { crossOriginIsolated: isolated }).filter((i) => i.severity === "error").map((i) => i.code);

describe("slicing contract", () => {
  it("accepts a valid SV06 request built from the full mesh", () => {
    const asset = cube();
    const o = at(asset, [110, 110, 10]);
    expect(o.positions).toBe(asset.positions);
    expect(errors(request([o]))).toEqual([]);
  });

  it("refuses a decimated display copy instead of slicing it", () => {
    const asset = cube();
    const o = { ...at(asset, [110, 110, 10]), positions: asset.positions.slice(0, 9 * 6) };
    expect(errors(request([o]))).toEqual(["mesh_mismatch"]);
  });

  it("checks placement with the exact transformed mesh: outside, below, floating, too tall", () => {
    const asset = cube();
    expect(errors(request([at(asset, [5, 110, 10], [0, 0, 45])]))).toEqual(["outside_plate"]);
    expect(errors(request([at(asset, [110, 110, 5])]))).toEqual(["below_plate"]);
    expect(errors(request([at(asset, [110, 110, 15])]))).toEqual(["floating"]);
    expect(errors(request([at(asset, [110, 110, 140], [0, 0, 0], 14)]))).toEqual(["outside_plate", "too_tall"]);
  });

  it("places on offset beds in the printer's own coordinates, and keeps the skirt or brim on the bed", () => {
    const asset = cube();
    // A CR-10 V3–style bed: the printable rectangle runs from 5, 5 to 305, 305.
    const offset = { ...SV06_SLICING, bedX: 300, bedY: 300, bedMin: [5, 5] as [number, number] };
    const req = (o: SliceRequest["objects"][number], over = {}) => ({ ...request([o], over), printer: offset });
    expect(errors(req(at(asset, [155, 155, 10])))).toEqual([]);
    expect(errors(req(at(asset, [12, 155, 10]), { adhesion: "none" }))).toEqual(["outside_plate"]); // 2–22: left of x 5
    // Fully on the bed, but a 10 mm skirt (5 mm away, 3 loops) would print past the edge.
    expect(errors(req(at(asset, [20, 155, 10]), { adhesion: "skirt", skirtDistance: 5, skirtLoops: 3 }))).toEqual(["adhesion_outside"]);
    expect(errors(req(at(asset, [20, 155, 10]), { adhesion: "none" }))).toEqual([]);
  });

  it("needs cross-origin isolation for OrcaWasm, and refuses unsupported option values", () => {
    const o = at(cube(), [110, 110, 10]);
    expect(errors(request([o]), false)).toEqual(["cross_origin_isolation"]);
    const caps = { ...CAPS, settings: { ...CAPS.settings, options: { ...CAPS.settings.options, infillPattern: ["grid"] } } };
    expect(validateSliceRequest(request([o], { infillPattern: "gyroid" }), caps, { crossOriginIsolated: true }).map((i) => i.code)).toContain("unsupported_option");
  });

  it("hashes settings without geometry or placement, independent of key order", () => {
    const a = request([at(cube(), [110, 110, 10])]);
    const b = request([]);
    b.settings = Object.fromEntries(Object.entries(b.settings).reverse()) as SliceRequest["settings"];
    expect(settingsHash(a, CAPS.engine)).toBe(settingsHash(b, CAPS.engine));
    expect(settingsHash(a, CAPS.engine)).toMatch(/^[0-9a-f]{64}$/);
    expect(settingsHash(request([], { infillDensity: 25 }), CAPS.engine)).not.toBe(settingsHash(a, CAPS.engine));
  });
});

describe("OrcaWasm adapter mapping", () => {
  it("sends each distinct mesh once and one instance per object, with row-major placements", () => {
    const asset = cube();
    const a = at(asset, [60, 60, 10]);
    const b = { ...at(asset, [160, 160, 10]), id: "b" };
    const { blob, manifest } = orcaProject([a, b]);
    expect(manifest.meshes).toHaveLength(1);
    expect(manifest.instances).toHaveLength(2);
    expect(blob.length).toBe(84 + 12 * 50);
    expect(manifest.instances[1].transform.matrix.slice(0, 4)).toEqual([1, 0, 0, 160]);
    expect(rowMajor(a.matrix)[11]).toBe(10);
  });

  it("writes binary STL the engine reads", () => {
    const bytes = stlBytes(cube().positions);
    expect(new DataView(bytes.buffer).getUint32(80, true)).toBe(12);
  });

  it("maps adhesion to exactly one native mechanism", () => {
    const s = defaultSettings();
    const m = (adhesion: typeof s.adhesion) => toOrcaSettings({ ...s, adhesion }, SV06_SLICING);
    expect([m("none").skirt_loops, m("none").brim_type, m("none").raft_layers]).toEqual(["0", "no_brim", "0"]);
    expect([m("skirt").skirt_loops, m("skirt").brim_type, m("skirt").raft_layers]).toEqual(["2", "no_brim", "0"]);
    expect([m("brim").skirt_loops, m("brim").brim_type]).toEqual(["0", "outer_only"]);
    expect(m("raft").raft_layers).toBe("3");
  });

  it("refuses to send non-finite numbers", () => {
    expect(() => toOrcaSettings({ ...defaultSettings(), infillDensity: Number.POSITIVE_INFINITY }, SV06_SLICING)).toThrow(/non-finite/);
  });
});

describe("engine model contract 1 (v2.6)", () => {
  const s = defaultSettings();
  it("maps object and region settings to native diffs within their scope, and refuses others", () => {
    expect(nativeOverrides(s, { wallLoops: 5, infillDensity: 40 }, SV06_SLICING, "region")).toEqual({ wall_loops: "5", sparse_infill_density: "40%" });
    expect(nativeOverrides(s, { wallLoops: s.wallLoops }, SV06_SLICING, "object")).toEqual({});
    expect(() => nativeOverrides(s, { nozzleTemp: 230 }, SV06_SLICING, "object")).toThrow(/can't be changed/);
    expect(() => nativeOverrides(s, { layerHeight: 0.1 }, SV06_SLICING, "region")).toThrow(/can't be changed/);
  });

  it("sends volumes, settings, ranges, profiles and paint; painted geometry gets its own mesh", () => {
    const asset = cube();
    const a = { ...at(asset, [110, 110, 10]), overrides: { wallLoops: 4 }, ranges: [{ min: 10, max: 20, overrides: { infillDensity: 50 } }], paint: { support: new Uint8Array(12).fill(1), seam: new Uint8Array(12) } };
    const neg = { ...at(asset, [110, 110, 10]), id: "n", role: "negative-volume" as const, parentId: "a" };
    const mod = { ...at(asset, [110, 110, 10]), id: "m", role: "modifier" as const, parentId: "a", overrides: { infillDensity: 80 } };
    const { blob, manifest } = orcaProject([a, neg, mod], { settings: s, printer: SV06_SLICING });
    expect(manifest.meshes).toHaveLength(2);
    expect(manifest.meshes[0].faceAttributes).toEqual([{ semantic: "support", domain: "triangle", format: "u8", dataRange: { offset: 84 + 12 * 50, length: 12 } }]);
    expect(blob[84 + 12 * 50]).toBe(1);
    expect(manifest.objects[0]).toMatchObject({ config: { wall_loops: "4" }, layerRanges: [{ min: 10, max: 20, config: { sparse_infill_density: "50%" } }] });
    expect(manifest.modifierVolumes.map((v) => [v.role, v.meshId, v.config])).toEqual([["negative-volume", "mesh-1", undefined], ["modifier", "mesh-1", { sparse_infill_density: "80%" }]]);
  });

  it("validates paint, ranges and layer profiles before any engine runs, and needs the engine contract", () => {
    const asset = cube();
    const o = at(asset, [110, 110, 10]);
    const caps = { ...CAPS, input: { ...CAPS.input, modelContract: "supported" as const } };
    const errs = (x: typeof o) => validateSliceRequest(request([x]), caps, { crossOriginIsolated: true }).filter((i) => i.severity === "error").map((i) => i.code);
    expect(errs({ ...o, paint: { support: new Uint8Array(11) } })).toEqual(["paint_mismatch"]);
    expect(errs({ ...o, ranges: [{ min: 0, max: 10, overrides: {} }, { min: 5, max: 15, overrides: {} }] })).toEqual(["height_range"]);
    expect(errs({ ...o, layerProfile: [0, s.firstLayerHeight, 20, 0.2] })).toEqual([]);
    expect(errs({ ...o, layerProfile: [0, s.firstLayerHeight, 10, 0.2] })).toEqual(["layer_profile"]);
    expect(errs({ ...o, layerProfile: [0, s.firstLayerHeight, 20, 0.5] })).toEqual(["layer_profile"]);
    const older = { ...CAPS, input: { ...CAPS.input, modelContract: "unsupported" as const } };
    const olderErrs = (x: typeof o) => validateSliceRequest(request([x]), older, { crossOriginIsolated: true }).filter((i) => i.severity === "error").map((i) => i.code);
    expect(olderErrs({ ...o, overrides: { wallLoops: 4 } })).toContain("model_contract_unsupported");
    expect(olderErrs(o)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { zipStore } from "@/lib/files/zip-write";
import { box } from "@/lib/mesh/primitives";
import { migrate, packProject, ProjectError, unpackProject, validateProject, type PackInput } from "./format";

const cube = box(20, 20, 20);
const T = { position: [100, 100, 10] as [number, number, number], rotationDeg: [0, 0, 45] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
const input = (): PackInput => ({
  project: {
    app: "2.5.0", name: "Brackets", created: "2026-12-05T00:00:00Z", modified: "2026-12-05T00:00:00Z",
    workspace: {
      plates: [{ id: "p1", name: "Plate 1" }, { id: "p2", name: "Plate 2" }], activePlate: "p2",
      objects: [
        { id: "o1", name: "Cube", assetId: "a1", format: "generated", plateId: "p1", transform: T, visible: true, locked: true },
        { id: "o2", name: "Cube copy", assetId: "a1", format: "generated", plateId: "p2", transform: { ...T, scale: [2, 2, 2] }, visible: false, locked: false },
        { id: "v1", name: "Blocker", assetId: "a1", format: "generated", plateId: "p1", transform: T, visible: true, locked: false, role: "support-blocker", parentId: "o1" },
      ],
    },
    assets: [{ id: "a1", name: "Cube", format: "generated", fileName: "Cube (generated)", sha256: "shape:cube:20", unit: "mm", sourceOffset: [0, 0, 0], triangles: cube.length / 9, path: "geometry/0.f32" }],
    printer: { kind: "catalog", id: "prusa-mk4-0.4-nozzle", process: "p", material: "PETG" },
    settings: { quality: "standard", overrides: { infillDensity: 35, adaptiveLayers: true } },
  },
  geometry: new Map([["geometry/0.f32", cube]]),
});

describe("project format", () => {
  it("round-trips plates, objects, locks, volumes, printer and settings; geometry is stored once, bit-exact", () => {
    const bytes = packProject(input());
    const { project, geometry } = unpackProject(bytes);
    expect(project.workspace.plates.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(project.workspace.activePlate).toBe("p2");
    expect(project.workspace.objects.find((o) => o.id === "o1")).toMatchObject({ locked: true, transform: T });
    expect(project.workspace.objects.find((o) => o.id === "o2")).toMatchObject({ visible: false });
    expect(project.workspace.objects.find((o) => o.id === "v1")).toMatchObject({ role: "support-blocker", parentId: "o1" });
    expect(project.printer).toEqual({ kind: "catalog", id: "prusa-mk4-0.4-nozzle", process: "p", material: "PETG" });
    expect(project.settings.overrides).toEqual({ infillDensity: 35, adaptiveLayers: true });
    expect([...geometry.get("geometry/0.f32")!]).toEqual([...cube]);
    expect(bytes.byteLength).toBeLessThan(cube.byteLength + 8000);
  });

  it("refuses newer schemas, other files and broken references", () => {
    expect(() => migrate({ format: "spoolroom-project", schema: 6 })).toThrow(/newer Spoolroom/);
    expect(() => migrate({ format: "something-else", schema: 1 })).toThrow(ProjectError);
    const p = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project }));
    p.workspace.objects[0].assetId = "missing";
    expect(() => validateProject(p)).toThrow(/object/);
    const q = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project }));
    q.workspace.objects[2].parentId = "nobody";
    expect(() => validateProject(q)).toThrow(/volume/);
    const r = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project }));
    r.assets[0].path = "../../etc/passwd";
    expect(() => validateProject(r)).toThrow(/model/);
  });

  it("rejects geometry that doesn't match, non-finite coordinates and non-project archives", () => {
    const bad = input();
    bad.project.assets[0].triangles += 1;
    expect(() => unpackProject(packProject(bad))).toThrow(/declared size/);
    const nan = input();
    const g = cube.slice();
    g[5] = NaN;
    nan.geometry.set("geometry/0.f32", g);
    expect(() => unpackProject(packProject(nan))).toThrow(/invalid coordinates/);
    expect(() => unpackProject(zipStore([{ name: "a.txt", data: new Uint8Array([1]) }]))).toThrow(/no project.json/);
    expect(() => unpackProject(new Uint8Array([1, 2, 3]))).toThrow(ProjectError);
  });

  it("keeps the extensions slot empty and ignores unknown content", () => {
    const p = { format: "spoolroom-project", schema: 1, ...input().project, extensions: { painting: { evil: true } }, script: "alert(1)" };
    const v = validateProject(p);
    expect(v.extensions).toEqual({});
    expect((v as unknown as Record<string, unknown>).script).toBeUndefined();
  });
});

describe("project schema 2 (v2.6)", () => {
  it("round-trips the model hierarchy, settings, height ranges, layer profile and painting; v2.5 files still open", () => {
    const i = input();
    const tris = cube.length / 9;
    const paint = new Uint8Array(tris).map((_, k) => k % 3);
    const objs = i.project.workspace.objects;
    objs[0] = { ...objs[0], overrides: { wallLoops: 4, nozzleTemp: 260 } as Record<string, number>, ranges: [{ min: 5, max: 10, overrides: { infillDensity: 60 } }], layerProfile: [0, 0.2, 20, 0.2], paint: { support: "paint/o1-support.u8" } };
    objs.push({ id: "m1", name: "Modifier", assetId: "a1", format: "generated", plateId: "p1", transform: T, visible: true, locked: false, role: "modifier", parentId: "o1", overrides: { infillDensity: 80 } });
    objs.push({ id: "n1", name: "Hole", assetId: "a1", format: "generated", plateId: "p1", transform: T, visible: true, locked: false, role: "negative-volume", parentId: "o1" });
    const { project, paint: pt } = unpackProject(packProject({ ...i, paint: new Map([["paint/o1-support.u8", paint]]) }));
    expect(project.schema).toBe(5);
    const o1 = project.workspace.objects.find((o) => o.id === "o1")!;
    // Machine-wide settings never pass at object scope.
    expect(o1).toMatchObject({ overrides: { wallLoops: 4 }, ranges: [{ min: 5, max: 10, overrides: { infillDensity: 60 } }], layerProfile: [0, 0.2, 20, 0.2] });
    expect(o1.overrides).not.toHaveProperty("nozzleTemp");
    expect([...pt.get("paint/o1-support.u8")!]).toEqual([...paint]);
    expect(project.workspace.objects.find((o) => o.id === "m1")).toMatchObject({ role: "modifier", overrides: { infillDensity: 80 } });
    expect(project.workspace.objects.find((o) => o.id === "n1")).toMatchObject({ role: "negative-volume", parentId: "o1" });
    // A schema-1 file (v2.5) opens as it was.
    const v1 = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project, extensions: {} }));
    expect(validateProject(v1).workspace.objects.map((o) => o.id)).toEqual(["o1", "o2", "v1"]);
  });

  it("refuses painting that doesn't match its model", () => {
    const i = input();
    i.project.workspace.objects[0] = { ...i.project.workspace.objects[0], paint: { seam: "paint/x.u8" } };
    expect(() => unpackProject(packProject({ ...i, paint: new Map([["paint/x.u8", new Uint8Array(5)]]) }))).toThrow(/doesn't match/);
    expect(() => unpackProject(packProject({ ...i, paint: new Map([["paint/x.u8", new Uint8Array(cube.length / 9).fill(7)]]) }))).toThrow(/doesn't match/);
  });
});

describe("project schema 3 (v2.7.1)", () => {
  it("keeps a plate's colour changes; refuses invalid ones; older projects have none", () => {
    const i = input();
    const colors = { start: "#E5484D", startLabel: "Red PLA", changes: [{ z: 5.04, color: "#2F80ED", label: "Blue" }, { z: 12.04, color: "#22A55E" }] };
    i.project.workspace.plates[0] = { ...i.project.workspace.plates[0], colors };
    const { project } = unpackProject(packProject(i));
    expect(project.workspace.plates[0].colors).toEqual(colors);
    const bad = (c: unknown) => { const p = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 3, ...input().project })); p.workspace.plates[0].colors = c; return () => validateProject(p); };
    expect(bad({ start: "red", changes: [{ z: 5, color: "#2F80ED" }] })).toThrow(/colour changes/);
    expect(bad({ start: "#E5484D", changes: [{ z: 5, color: "#2F80ED" }, { z: 4, color: "#22A55E" }] })).toThrow(/colour changes/);
    expect(bad({ start: "#E5484D", changes: [] })).toThrow(/colour changes/);
    const v2 = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 2, ...input().project }));
    expect(validateProject(v2).workspace.plates[0].colors).toBeUndefined();
  });
});

describe("project schema 4 (v2.7.2)", () => {
  it("keeps a plate's materials, object / part slots and material painting; refuses invalid ones; schema 3 opens unchanged", () => {
    const i = input();
    const tris = cube.length / 9;
    const materials = { slots: [{ color: "#E5484D", material: "PLA", nozzleTemp: 210, nozzleTempFirstLayer: 215, label: "Red" }, { color: "#2F80ED", material: "PETG", nozzleTemp: 240, nozzleTempFirstLayer: 245 }],
      purge: { primeTower: true, towerWidth: 30, flushMultiplier: 0.75, flushIntoInfill: true, flushIntoSupport: false, tower: { placement: "fixed" as const, x: 150, y: 150 } } };
    i.project.workspace.plates[0] = { ...i.project.workspace.plates[0], materials };
    const mat = new Uint8Array(tris).map((_, k) => k % 3);
    i.project.workspace.objects[0] = { ...i.project.workspace.objects[0], slot: 2, paint: { material: "paint/o1-material.u8" } };
    const { project, paint } = unpackProject(packProject({ ...i, paint: new Map([["paint/o1-material.u8", mat]]) }));
    expect(project.workspace.plates[0].materials).toEqual(materials);
    expect(project.workspace.objects[0]).toMatchObject({ slot: 2, paint: { material: "paint/o1-material.u8" } });
    expect([...paint.get("paint/o1-material.u8")!]).toEqual([...mat]);
    const bad = (m: unknown) => { const p = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 4, ...input().project })); p.workspace.plates[0].materials = m; return () => validateProject(p); };
    expect(bad({ slots: [], purge: {} })).toThrow(/materials/);
    expect(bad({ slots: [{ color: "red", material: "PLA", nozzleTemp: 210, nozzleTempFirstLayer: 210 }], purge: {} })).toThrow(/materials/);
    expect(bad({ slots: [{ color: "#E5484D", material: "PLA", nozzleTemp: 900, nozzleTempFirstLayer: 210 }], purge: {} })).toThrow(/materials/);
    expect(bad({ slots: [{ color: "#E5484D", material: "PLA", nozzleTemp: 210, nozzleTempFirstLayer: 210 }], purge: { flushMultiplier: 9 } })).toThrow(/materials/);
    const v3 = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 3, ...input().project }));
    expect(validateProject(v3).workspace.plates[0].materials).toBeUndefined();
  });
});

describe("project schema 5 (v2.11)", () => {
  it("round-trips geometry provenance, connector configuration and text definitions; drops malformed metadata", () => {
    const i = input();
    const objs = i.project.workspace.objects;
    const text = { text: "Spoolroom", font: "inter" as const, size: 10, thickness: 1.2, spacing: 0, align: "center" as const, mode: "emboss" as const, rotationDeg: 0 };
    const connectors = [{ kind: "round-pin" as const, size: 5, length: 6, clearance: 0.2, u: -10, v: 0, rotationDeg: 0 }];
    objs[0] = { ...objs[0], provenance: { op: "connectors", from: ["Box"], detail: "2 × round pin", connectors }, text };
    const { project } = unpackProject(packProject(i));
    expect(project.schema).toBe(5);
    expect(project.workspace.objects[0]).toMatchObject({ provenance: { op: "connectors", from: ["Box"], connectors }, text });
    const bad = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 5, ...i.project }));
    bad.workspace.objects[0].provenance = { op: "teleport", from: ["x"] };
    bad.workspace.objects[0].text = { ...text, font: "comic-sans" };
    const v = validateProject(bad);
    expect(v.workspace.objects[0].provenance).toBeUndefined();
    expect(v.workspace.objects[0].text).toBeUndefined();
  });
});

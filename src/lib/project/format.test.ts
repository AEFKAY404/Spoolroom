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
    expect(() => migrate({ format: "spoolroom-project", schema: 2 })).toThrow(/newer Spoolroom/);
    expect(() => migrate({ format: "something-else", schema: 1 })).toThrow(ProjectError);
    const p = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project }));
    p.workspace.objects[0].assetId = "missing";
    expect(() => validateProject(p)).toThrow(/object/);
    const q = JSON.parse(JSON.stringify({ format: "spoolroom-project", schema: 1, ...input().project }));
    q.workspace.objects[2].parentId = "nobody";
    expect(() => validateProject(q)).toThrow(/support volume/);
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

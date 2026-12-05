import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type MeshBudget, importModel } from "@/lib/mesh/import";
import { transformedBounds } from "@/lib/mesh/transform";
import { SOVOL_SV06 } from "@/lib/printers/profile";
import { PrepareStore } from "./store";
import { cutMesh } from "@/lib/mesh/edit";
import { plateOf } from "../scene/workspace";

const BUDGET: MeshBudget = { displayTriangles: 3e6, maxTriangles: 1e7, maxFileBytes: 5e8 };
const load = (n: string) => importModel(new Uint8Array(readFileSync(`tests/fixtures/models/${n}`)), n, BUDGET);

function setup() {
  const added: string[] = [];
  const removed: string[] = [];
  const store = new PrepareStore(SOVOL_SV06, { added: (a) => added.push(a.id), removed: (id) => removed.push(id) }, () => {
    throw new Error("no workers in unit tests");
  });
  return { store, added, removed };
}

describe("Prepare workspace store", () => {
  it("imports onto the plate: lowest point at Z = 0, inside the SV06 area, nothing resized", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const s = store.getSnapshot();
    expect(s.meshes).toHaveLength(1);
    const b = s.bounds.get(s.meshes[0].id)!;
    expect(b.min[2]).toBeCloseTo(0, 5);
    expect(b.max[0] - b.min[0]).toBeCloseTo(20, 4);
    expect(b.min[0]).toBeGreaterThanOrEqual(0);
    expect(b.max[0]).toBeLessThanOrEqual(220);
    expect(s.meshes[0].transform.scale).toEqual([1, 1, 1]);
    expect(s.issues.filter((i) => i.severity !== "info")).toEqual([]);
    expect(s.selected.map((m) => m.id)).toEqual([s.meshes[0].id]); // new objects are selected
  });

  it("several imports go into free space instead of on top of each other", () => {
    const { store } = setup();
    store.adopt(load("cylinder30x40.stl"));
    store.adopt(load("cube20-binary.stl"));
    store.adopt(load("plate_60x40x3.stl"));
    const s = store.getSnapshot();
    expect(s.meshes).toHaveLength(3);
    expect(s.issues.some((i) => i.code === "bbox_overlap")).toBe(false);
  });

  it("duplicates share geometry; deleting one copy keeps it; geometry is freed only when nothing (not even undo) needs it", () => {
    const { store, added, removed } = setup();
    store.adopt(load("cube20-binary.stl"));
    store.duplicate(3);
    const s = store.getSnapshot();
    expect(s.meshes).toHaveLength(4);
    expect(new Set(s.meshes.map((m) => m.assetId)).size).toBe(1);
    expect(added).toHaveLength(1);
    expect(new Set(s.meshes.map((m) => m.name)).size).toBe(4); // unique names
    store.select(s.meshes[1].id);
    store.deleteSelected();
    expect(removed).toEqual([]); // still used by three copies
    store.selectAll();
    store.deleteSelected();
    expect(store.getSnapshot().meshes).toHaveLength(0);
    expect(removed).toEqual([]); // undo could bring them back
    store.undo();
    expect(store.getSnapshot().meshes).toHaveLength(3);
    store.clear(); // history gone: nothing references the asset any more
    expect(removed).toHaveLength(1);
    expect(store.assets.size).toBe(0);
  });

  it("a drag gesture with many intermediate positions is one undo step; undo/redo restore exact transforms", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const id = store.getSnapshot().meshes[0].id;
    const t0 = store.entity(id)!.transform;
    store.beginGesture([id]);
    for (let i = 1; i <= 20; i++) store.updateGesture(new Map([[id, { ...t0, position: [t0.position[0] + i, t0.position[1], t0.position[2]] }]]));
    store.endGesture("Move");
    expect(store.entity(id)!.transform.position[0]).toBeCloseTo(t0.position[0] + 20);
    expect(store.getSnapshot().undoLabel).toBe("Move");
    store.undo();
    expect(store.entity(id)!.transform).toEqual(t0);
    expect(store.getSnapshot().undoLabel).toBe(`Import cube20-binary.stl`);
    store.redo();
    expect(store.entity(id)!.transform.position[0]).toBeCloseTo(t0.position[0] + 20);
  });

  it("rotate keeps the object grounded; drop, place-on-face, reset and fit work on the selection", () => {
    const { store } = setup();
    store.adopt(load("tee_overhang.stl"));
    const id = store.getSnapshot().meshes[0].id;
    store.rotateBy(0, 90);
    let b = store.getSnapshot().bounds.get(id)!;
    expect(b.min[2]).toBeCloseTo(0, 4);
    store.placeOnFace(id, [0, 0, 1]); // top face down
    b = store.getSnapshot().bounds.get(id)!;
    expect(b.min[2]).toBeCloseTo(0, 4);
    store.resetTransform("all");
    expect(store.entity(id)!.transform.rotationDeg).toEqual([0, 0, 0]);
    // Make it far too big, then fit: never enlarges, ends inside the volume.
    const e = store.entity(id)!;
    store.setTransforms(new Map([[id, { ...e.transform, scale: [10, 10, 10] }]]));
    store.fitToVolume();
    b = store.getSnapshot().bounds.get(id)!;
    expect(b.max[2]).toBeLessThanOrEqual(250);
    expect(b.max[0] - b.min[0]).toBeLessThanOrEqual(220);
  });

  it("validates the plate: outside XY, too tall, below the plate, floating, possible overlap — and never fixes them itself", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    store.adopt(load("cube20-binary.stl"));
    const [a, b] = store.getSnapshot().meshes;
    store.setTransforms(new Map([
      [a.id, { ...a.transform, position: [215, 100, 30] }], // past X max, floating
      [b.id, { ...b.transform, position: [215, 105, 120], scale: [1, 1, 15] }], // overlaps a, too tall, below plate
    ]));
    const codes = store.getSnapshot().issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["outside_xy", "floating", "too_tall", "below_plate", "bbox_overlap"]));
    expect(store.getSnapshot().issues.find((i) => i.code === "bbox_overlap")!.message).toMatch(/may overlap/);
    expect(store.entity(a.id)!.transform.position).toEqual([215, 100, 30]); // unchanged
  });

  it("arranges deterministically and reports what doesn't fit instead of overlapping or removing it", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    store.duplicate(5);
    store.arrange(6);
    const s1 = store.getSnapshot();
    expect(s1.issues.filter((i) => i.severity === "error" || i.code === "bbox_overlap")).toEqual([]);
    const positions = s1.meshes.map((m) => m.transform.position.join());
    store.undo();
    store.arrange(6);
    expect(store.getSnapshot().meshes.map((m) => m.transform.position.join())).toEqual(positions); // deterministic
    // A 300 mm object can't go on a 220 mm plate: reported, left alone.
    store.adopt(load("plate_60x40x3.stl"));
    const big = store.getSnapshot().meshes.at(-1)!;
    store.select(big.id);
    store.setTransforms(new Map([[big.id, { ...big.transform, scale: [5, 1, 1] }]]));
    const before = store.entity(big.id)!.transform;
    store.arrange(6);
    const s = store.getSnapshot();
    expect(s.notice?.tone).toBe("warn");
    expect(s.notice?.text).toMatch(/don't fit on the plate/);
    expect(store.entity(big.id)!.transform).toEqual(before);
    expect(s.meshes).toHaveLength(7);
  });

  it("bounds after rotation are exact (from the mesh's vertices)", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const id = store.getSnapshot().meshes[0].id;
    store.select(id);
    store.rotateBy(2, 45);
    const b = store.getSnapshot().bounds.get(id)!;
    expect(b.max[0] - b.min[0]).toBeCloseTo(20 * Math.SQRT2, 3);
    const a = store.assets.get(store.entity(id)!.assetId)!;
    expect(transformedBounds(a.hull, store.entity(id)!.transform)).toEqual(b);
  });

  it("rename and visibility are undoable; hidden objects are reported, not checked", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const id = store.getSnapshot().meshes[0].id;
    store.rename(id, "Calibration cube");
    store.setVisible(id, false);
    expect(store.getSnapshot().issues.map((i) => i.code)).toEqual(["hidden"]);
    store.undo();
    store.undo();
    expect(store.entity(id)!.name).toBe("cube20-binary");
    expect(store.entity(id)!.visible).toBe(true);
  });

  it("v2.0 plates: overflow onto new plates, isolation per plate, move between plates, undo as one step", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const cube = store.getSnapshot().meshes[0];
    store.select(cube.id);
    // Five 100 mm blocks: about four fit on a 220 mm plate.
    store.setTransforms(new Map([[cube.id, { ...cube.transform, scale: [5, 5, 1] }]]));
    store.duplicate(4);
    store.arrange(6, false, { overflow: true });
    const s = store.getSnapshot();
    expect(s.state.plates.length).toBeGreaterThan(1);
    expect(s.allMeshes).toHaveLength(5);
    expect(s.meshes.length).toBeLessThan(5); // the active plate shows only its own objects
    expect(s.issues.filter((i) => i.severity === "error" || i.code === "bbox_overlap")).toEqual([]);
    const second = s.state.plates[1].id;
    store.setActivePlate(second);
    const s2 = store.getSnapshot();
    expect(s2.meshes.every((m) => plateOf(s2.state, m) === second)).toBe(true);
    expect(s2.issues.filter((i) => i.severity === "error")).toEqual([]);
    // Selection never reaches another plate's objects.
    store.selectAll();
    expect(store.getSnapshot().selected.every((m) => plateOf(s2.state, m) === second)).toBe(true);
    // Undo removes the new plates in one step.
    store.undo();
    expect(store.getSnapshot().state.plates).toHaveLength(1);
    expect(store.getSnapshot().allMeshes).toHaveLength(5);
  });

  it("v2.0 cut: one object becomes two closed pieces on the plate; undo restores it", () => {
    const { store } = setup();
    store.adopt(load("cube20-binary.stl"));
    const e = store.getSnapshot().meshes[0];
    const a = store.assets.get(e.assetId)!;
    const r = cutMesh(a.positions, [0, 0, 1], 2);
    const ids = store.replaceWithPieces(e.id, [{ piece: r.below!, name: "Cube A", layFlat: [0, 0, 1] }, { piece: r.above!, name: "Cube B", layFlat: [0, 0, -1] }], "Cut", "cut");
    const s = store.getSnapshot();
    expect(s.meshes.map((m) => m.name).sort()).toEqual(["Cube A", "Cube B"]);
    expect(ids).toHaveLength(2);
    for (const m of s.meshes) {
      const b = s.bounds.get(m.id)!;
      expect(b.min[2]).toBeCloseTo(0, 4);
      expect(store.assets.get(m.assetId)!.analysis.closed).toBe(true);
    }
    // Laid on its cut face, the lower piece (12 mm tall) stands upside down at 12 mm.
    const lower = s.meshes.find((m) => m.name === "Cube A")!;
    expect(s.bounds.get(lower.id)!.max[2]).toBeCloseTo(12, 3);
    expect(s.issues.filter((i) => i.code === "bbox_overlap")).toEqual([]);
    store.undo();
    expect(store.getSnapshot().meshes.map((m) => m.id)).toEqual([e.id]);
  });

  it("v2.1 support volumes: follow their object, are never printable, cascade on delete, go to the engine as modifiers", async () => {
    const { buildSliceRequest, plateSignature } = await import("../slicing/plate");
    const { defaultSettings, SV06_SLICING } = await import("@/lib/slicing/settings/presets");
    const { store } = setup();
    store.adopt(load("tee_overhang.stl"));
    const obj = store.getSnapshot().meshes[0];
    const vid = store.addSupportVolume(obj.id, "support-blocker", "cube")!;
    let s = store.getSnapshot();
    expect(s.meshes.map((m) => m.id)).toEqual([obj.id]); // not a printable object
    expect(s.volumes.map((v) => v.id)).toEqual([vid]);
    expect(s.issues.filter((i) => i.ids.includes(vid))).toEqual([]);
    const v0 = store.entity(vid)!.transform;
    // Moving the object carries the volume along (one undo step for both).
    store.setTransforms(new Map([[obj.id, { ...obj.transform, position: [obj.transform.position[0] + 30, obj.transform.position[1], obj.transform.position[2]] }]]), "Move");
    expect(store.entity(vid)!.transform.position[0]).toBeCloseTo(v0.position[0] + 30, 6);
    store.undo();
    expect(store.entity(vid)!.transform.position[0]).toBeCloseTo(v0.position[0], 6);
    // Slicing input: the volume is a modifier of its object, not a printed object.
    s = store.getSnapshot();
    const req = buildSliceRequest(s.meshes, store.assets, defaultSettings(), SV06_SLICING, s.volumes).request;
    expect(req.objects.filter((o) => !o.role)).toHaveLength(1);
    expect(req.objects.find((o) => o.role)).toMatchObject({ role: "support-blocker", parentId: obj.id });
    const sig = (vols: typeof s.volumes) => plateSignature(s.meshes, store.assets, defaultSettings(), "p", vols);
    expect(sig(s.volumes)).not.toBe(sig([]));
    store.setVolumeRole(vid, "support-enforcer");
    expect(store.entity(vid)!.role).toBe("support-enforcer");
    // Deleting the object deletes its volume; undo restores both.
    store.select(obj.id);
    store.deleteSelected();
    expect(store.getSnapshot().volumes).toHaveLength(0);
    store.undo();
    expect(store.getSnapshot().volumes).toHaveLength(1);
  });
});

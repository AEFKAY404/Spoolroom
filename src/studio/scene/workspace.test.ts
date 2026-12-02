import { describe, expect, it } from "vitest";
import { IDENTITY, History, WORKSPACE_MODES, addEntity, emptyWorkspace, removeEntity, select, setTransform, type MeshEntity } from "./workspace";

const mesh = (id: string, locked = false): MeshEntity => ({
  id, name: id, kind: "mesh", format: "stl", assetId: `asset-${id}`, visible: true, locked, transform: IDENTITY, sizeMm: [20, 20, 20],
});

describe("workspace model (Phase 2 groundwork)", () => {
  it("Prepare and Preview are available; Print is not", () => {
    expect(WORKSPACE_MODES.filter((m) => m.available).map((m) => m.id)).toEqual(["prepare", "preview"]);
  });

  it("undo/redo round-trips add, transform and remove", () => {
    const h = new History();
    let s = emptyWorkspace();
    s = h.run(s, addEntity(mesh("a")));
    s = h.run(s, addEntity(mesh("b")));
    const moved = { ...IDENTITY, position: [10, 5, 0] as [number, number, number] };
    s = h.run(s, setTransform(s, "a", moved));
    s = h.run(s, removeEntity(s, "b"));
    expect(s.entities.map((e) => e.id)).toEqual(["a"]);
    expect((s.entities[0] as MeshEntity).transform.position).toEqual([10, 5, 0]);

    s = h.undo(s);
    expect(s.entities.map((e) => e.id)).toEqual(["a", "b"]);
    s = h.undo(s);
    expect((s.entities[0] as MeshEntity).transform).toEqual(IDENTITY);
    s = h.redo(s);
    expect((s.entities[0] as MeshEntity).transform.position).toEqual([10, 5, 0]);
    expect(h.canRedo).toBe(true);
    s = h.run(s, addEntity(mesh("c")));
    expect(h.canRedo).toBe(false);
  });

  it("locked entities are neither transformed nor selectable", () => {
    const h = new History();
    let s = h.run(emptyWorkspace(), addEntity(mesh("a", true)));
    s = h.run(s, setTransform(s, "a", { ...IDENTITY, scale: [2, 2, 2] }));
    expect((s.entities[0] as MeshEntity).transform).toEqual(IDENTITY);
    expect(select(s, "a").selection).toEqual([]);
  });

  it("selection supports additive toggling and clears on removal", () => {
    const h = new History();
    let s = h.run(emptyWorkspace(), addEntity(mesh("a")));
    s = h.run(s, addEntity(mesh("b")));
    s = select(s, "a");
    s = select(s, "b", true);
    expect(s.selection).toEqual(["a", "b"]);
    s = select(s, "a", true);
    expect(s.selection).toEqual(["b"]);
    s = h.run(s, removeEntity(s, "b"));
    expect(s.selection).toEqual([]);
  });

  it("history is bounded", () => {
    const h = new History(3);
    let s = emptyWorkspace();
    for (let i = 0; i < 5; i++) s = h.run(s, addEntity(mesh(`m${i}`)));
    for (let i = 0; i < 5; i++) s = h.undo(s);
    expect(s.entities.map((e) => e.id)).toEqual(["m0", "m1"]);
  });
});

import { describe, expect, it } from "vitest";
import { Autosave, memoryBackend, ProjectLibrary, type Backend } from "./library";

describe("autosave", () => {
  it("stores geometry once, then only the description; drops geometry no longer used", async () => {
    const b = memoryBackend();
    const a = new Autosave(b);
    const g1 = new Float32Array(9).fill(1), g2 = new Float32Array(18).fill(2);
    expect(await a.write({ v: 1 }, new Map([["a1", g1]]))).toEqual({ wroteAssets: 1 });
    expect(await a.write({ v: 2 }, new Map([["a1", g1]]))).toEqual({ wroteAssets: 0 });
    expect(await a.write({ v: 3 }, new Map([["a2", g2]]))).toEqual({ wroteAssets: 1 });
    expect([...b.data.assets.keys()]).toEqual(["a2"]);
    const r = await new Autosave(b).read();
    expect(r?.project).toEqual({ v: 3 });
    expect([...r!.geometry.get("a2")!]).toEqual([...g2]);
  });

  it("a failed write leaves the previous autosave intact (all or nothing)", async () => {
    const b = memoryBackend();
    const a = new Autosave(b);
    await a.write({ v: 1 }, new Map([["a1", new Float32Array(9)]]));
    const failing: Backend = { ...b, batch: async () => { throw new Error("quota"); } };
    await expect(new Autosave(failing).write({ v: 2 }, new Map([["a9", new Float32Array(9)]]))).rejects.toThrow();
    expect((await new Autosave(b).read())?.project).toEqual({ v: 1 });
  });

  it("an incomplete record (missing geometry) isn't offered; discard removes everything", async () => {
    const b = memoryBackend();
    const a = new Autosave(b);
    await a.write({ v: 1 }, new Map([["a1", new Float32Array(9)]]));
    b.data.assets.delete("a1");
    expect(await a.read()).toBeNull();
    await a.discard();
    expect(b.data.autosave.size + b.data.assets.size).toBe(0);
  });
});

describe("project library", () => {
  it("lists newest first, renames, loads and deletes", async () => {
    const lib = new ProjectLibrary(memoryBackend());
    await lib.save({ id: "p1", name: "A", modified: "2026-12-01", plates: 1, objects: 2, bytes: 0 }, new Uint8Array([1, 2]));
    await lib.save({ id: "p2", name: "B", modified: "2026-12-03", plates: 2, objects: 1, bytes: 0 }, new Uint8Array([3]));
    expect((await lib.list()).map((p) => p.id)).toEqual(["p2", "p1"]);
    expect((await lib.list())[1].bytes).toBe(2);
    await lib.rename("p1", "Renamed");
    expect((await lib.list())[1].name).toBe("Renamed");
    expect([...(await lib.load("p1"))!]).toEqual([1, 2]);
    await lib.remove("p1");
    expect((await lib.list()).map((p) => p.id)).toEqual(["p2"]);
  });
});

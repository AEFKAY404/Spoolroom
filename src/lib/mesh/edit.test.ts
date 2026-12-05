import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeMesh } from "./analysis";
import { cutMesh, mirrorMesh, splitComponents } from "./edit";
import { linearOf } from "./overhang";
import { packFootprints, type PackItem } from "./pack";
import { box, cylinder, shape, sphere } from "./primitives";
import { parseStl } from "./stl";

const closedVol = (p: Float32Array) => {
  const a = analyzeMesh(p).analysis;
  return { closed: a.closed, inverted: a.inverted, vol: a.volumeMm3 };
};
const shifted = (p: Float32Array, dx: number, dy = 0, dz = 0) => p.map((v, i) => v + [dx, dy, dz][i % 3]);

describe("primitives", () => {
  it("are closed, outward and the right size", () => {
    for (const k of ["cube", "cylinder", "sphere", "cone"] as const) {
      const a = analyzeMesh(shape(k, 20)).analysis;
      expect(a, k).toMatchObject({ closed: true, inverted: false });
      expect(a.size.map((v) => Math.round(v))).toEqual([20, 20, 20]);
    }
    expect(closedVol(box(10, 20, 30)).vol).toBeCloseTo(6000, 3);
  });
});

describe("plane cut", () => {
  it("cuts a cube into two closed pieces whose volumes add up, with caps on both", () => {
    const r = cutMesh(box(20, 20, 20), [0, 0, 1], 3);
    expect(r.problems).toEqual([]);
    expect(r.capLoops).toBe(1);
    const lo = closedVol(r.below!.positions), hi = closedVol(r.above!.positions);
    expect(lo).toMatchObject({ closed: true, inverted: false });
    expect(hi).toMatchObject({ closed: true, inverted: false });
    expect(lo.vol).toBeCloseTo(20 * 20 * 13, 0);
    expect(hi.vol).toBeCloseTo(20 * 20 * 7, 0);
    // Re-centred, with the offset to put it back where it was.
    expect(r.below!.offset[2]).toBeCloseTo(-3.5, 3);
  });

  it("caps a hollow section with its hole (a tube cut across)", () => {
    // Tube = outer cylinder minus inner, built as two shells with the inner one reversed.
    const outer = cylinder(10, 20, 48), inner = cylinder(6, 20, 48);
    const inv = new Float32Array(inner.length);
    for (let t = 0; t < inner.length; t += 9) { inv.set(inner.subarray(t, t + 3), t); inv.set(inner.subarray(t + 6, t + 9), t + 3); inv.set(inner.subarray(t + 3, t + 6), t + 6); }
    const tube = new Float32Array([...outer, ...inv]);
    const r = cutMesh(tube, [0, 0, 1], 0.5);
    expect(r.problems).toEqual([]);
    expect(r.capLoops).toBe(2);
    const lo = closedVol(r.below!.positions);
    expect(lo.closed).toBe(true);
    const ring = Math.PI * (100 - 36) * 10.5 * Math.cos(Math.PI / 48) ** 2;
    expect(lo.vol).toBeCloseTo(ring, -1);
  });

  it("cuts at an angle through a sphere and a real model without leaving holes", () => {
    const r = cutMesh(sphere(10), [1, 1, 1], 2);
    expect(closedVol(r.below!.positions).closed).toBe(true);
    expect(closedVol(r.above!.positions).closed).toBe(true);
    const bracket = parseStl(new Uint8Array(readFileSync("tests/fixtures/models/realworld/openscad-bracket-binary.stl")), "b").parts[0].positions;
    const before = analyzeMesh(bracket).analysis;
    const c = cutMesh(bracket, [0.3, 0, 1], 0);
    const a = closedVol(c.below!.positions), b = closedVol(c.above!.positions);
    expect(a.closed && b.closed).toBe(true);
    expect(a.vol + b.vol).toBeCloseTo(before.volumeMm3, 0);
  });

  it("reports an open model's cut surface instead of pretending it's closed", () => {
    const open = box(20, 20, 20).slice(18); // no bottom face
    const r = cutMesh(open, [1, 0, 0], 0);
    expect(r.problems.join()).toMatch(/couldn't be closed/);
  });

  it("returns one side only when the plane misses the other", () => {
    const r = cutMesh(box(10, 10, 10), [0, 0, 1], 50);
    expect(r.above).toBeNull();
    expect(r.below).not.toBeNull();
  });
});

describe("split and mirror", () => {
  it("splits disconnected pieces and keeps their placement through the offsets", () => {
    const p = new Float32Array([...box(10, 10, 10), ...shifted(box(4, 4, 4), 20)]);
    const parts = splitComponents(p);
    expect(parts).toHaveLength(2);
    expect(parts[1].offset[0]).toBeCloseTo(20, 4);
    expect(parts.every((x) => x.analysis.closed)).toBe(true);
  });

  it("mirrors across a world axis, keeping faces outward", () => {
    const wedge = cutMesh(box(20, 20, 20), [1, 0, 1], 0).below!.positions;
    const m = mirrorMesh(wedge, linearOf([0, 0, 30], [1, 2, 1]), 0);
    const a = analyzeMesh(m).analysis;
    expect(a).toMatchObject({ closed: true, inverted: false });
    expect(a.volumeMm3).toBeCloseTo(analyzeMesh(wedge).analysis.volumeMm3, 2);
  });
});

describe("footprint packing", () => {
  const area = { x0: 0, y0: 0, x1: 200, y1: 200 };
  const item = (id: string, p: Float32Array, extra: Partial<PackItem> = {}): PackItem => ({ id, positions: p, lin: linearOf([0, 0, 0], [1, 1, 1]), locked: false, at: [0, 0], ...extra });
  const inside = (res: ReturnType<typeof packFootprints>, sizes: Record<string, number>) => {
    for (const [id, pl] of res.placed) {
      expect(pl.x - sizes[id] / 2).toBeGreaterThanOrEqual(area.x0 - 1e-6);
      expect(pl.x + sizes[id] / 2).toBeLessThanOrEqual(area.x1 + 1e-6);
      expect(pl.y + sizes[id] / 2).toBeLessThanOrEqual(area.y1 + 1e-6);
    }
  };

  it("places everything inside the plate without overlaps, and reports what doesn't fit", () => {
    const items = Array.from({ length: 12 }, (_, i) => item(`c${i}`, box(40, 40, 10)));
    const r = packFootprints(items, { area, excluded: [], spacing: 5, allowRotation: false });
    // 200 mm wide, 40 mm parts + 5 mm gaps → 4 per row, 4 rows: all 12 fit.
    expect(r.unplaced).toEqual([]);
    inside(r, Object.fromEntries(items.map((x) => [x.id, 40])));
    const pts = [...r.placed.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      expect(Math.abs(pts[i].x - pts[j].x) >= 44.9 || Math.abs(pts[i].y - pts[j].y) >= 44.9).toBe(true);
    }
    const big = packFootprints([item("huge", box(250, 20, 10))], { area, excluded: [], spacing: 5, allowRotation: false });
    expect(big.unplaced).toEqual(["huge"]);
  });

  it("round parts pack tighter than their boxes would, and rotation fits a long part diagonally", () => {
    const discs = Array.from({ length: 20 }, (_, i) => item(`d${i}`, cylinder(20, 5, 48)));
    const r = packFootprints(discs, { area, excluded: [], spacing: 2, allowRotation: false });
    expect(r.unplaced).toEqual([]);
    const rod = item("rod", box(250, 10, 10));
    const r2 = packFootprints([rod], { area, excluded: [], spacing: 2, allowRotation: true });
    expect(r2.placed.get("rod")?.rotZ).toBe(45);
  });

  it("keeps locked objects and excluded areas free", () => {
    const locked = item("L", box(100, 100, 10), { locked: true, at: [50, 50] });
    const r = packFootprints([locked, item("a", box(90, 90, 10))], { area, excluded: [[[150, 150], [200, 150], [200, 200], [150, 200]]], spacing: 2, allowRotation: false });
    const a = r.placed.get("a")!;
    expect(r.placed.has("L")).toBe(false);
    expect(a.x - 45 >= 100 || a.y - 45 >= 100).toBe(true);
    expect(a.x + 45 <= 150 || a.y + 45 <= 150).toBe(true);
  });
});

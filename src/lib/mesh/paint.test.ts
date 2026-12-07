import { describe, expect, it } from "vitest";
import { box } from "./primitives";
import { PaintSurface, toWorld } from "./paint";

/** A 20 mm cube at the origin plus a second, separate cube 1 mm behind it (along +Y). */
const cubes = () => {
  const a = box(20, 20, 20), b = toWorld(box(20, 20, 20), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 21, 0, 1]);
  const out = new Float32Array(a.length + b.length);
  out.set(a); out.set(b, a.length);
  return { surface: new PaintSurface(out), split: a.length / 9 };
};
const down: [number, number, number] = [0, 1, 0];

describe("paint brush", () => {
  it("hits the nearest camera-facing triangle", () => {
    const { surface } = cubes();
    const t = surface.hit([0, -50, 0], down);
    expect(t).toBeGreaterThanOrEqual(0);
    expect(surface.pointOn(t, [0, -50, 0], down)[1]).toBeCloseTo(-10);
  });

  it("covers only connected, camera-facing triangles: never the far side or the cube behind", () => {
    const { surface, split } = cubes();
    const t = surface.hit([0, -50, 0], down);
    const hit = surface.brush(t, [0, -10, 0], 100, down);
    // A huge brush still stops at the faces turned away and at the separate piece.
    expect(hit.every((x) => x < split)).toBe(true);
    const front = hit.filter((x) => { const k = x * 9; return [1, 4, 7].every((o) => Math.abs(box(20, 20, 20)[k + o] + 10) < 1e-6); });
    expect(front.length).toBe(2);
    expect(hit.length).toBeLessThan(split);
  });

  it("a small brush stays near the pointer", () => {
    const { surface } = cubes();
    const t = surface.hit([5, -50, 5], down);
    expect(surface.brush(t, [5, -10, 5], 1, down)).toEqual([t]);
  });
});

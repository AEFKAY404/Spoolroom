import { describe, expect, it } from "vitest";
import { box, sphere } from "@/lib/mesh/primitives";
import { layerProfileIssues } from "./contract";
import { adaptiveSamples, brushSamples, layerZs, smoothSamples, toProfile, uniformSamples } from "./layer-profile";

const L = { min: 0.08, max: 0.28, first: 0.2, height: 20 };
const printer = { layerHeight: { min: L.min, max: L.max } };
const lift = (p: Float32Array, dz: number) => p.map((v, i) => (i % 3 === 2 ? v + dz : v));

describe("layer-height profiles", () => {
  it("always produce a profile the engine accepts", () => {
    for (const s of [uniformSamples(L, 0.2), uniformSamples(L, 5), brushSamples(uniformSamples(L, 0.2), L, 10, 3, 0.08), smoothSamples(uniformSamples(L, 0.12), L)]) {
      expect(layerProfileIssues(toProfile(s, L), L.height, L.first, printer)).toEqual([]);
    }
  });

  it("are thin where a sphere's surface is flat and thick on its sides", () => {
    const s = adaptiveSamples(lift(sphere(10), 10), L, 0.3);
    const at = (z: number) => s[Math.round((z - L.first) / 0.2)];
    expect(at(19.6)).toBeLessThan(0.12);
    expect(at(10)).toBeGreaterThan(0.25);
    expect(layerProfileIssues(toProfile(s, L), L.height, L.first, printer)).toEqual([]);
  });

  it("are uniform on a box's vertical walls, and the brush only changes heights near its centre", () => {
    expect(new Set(adaptiveSamples(lift(box(20, 20, 20), 10), L, 0.5).slice(1, -1))).toEqual(new Set([L.max]));
    const b = brushSamples(uniformSamples(L, 0.2), L, 10, 1, 0.1);
    expect(b[0]).toBe(0.2);
    expect(Math.min(...b)).toBeCloseTo(0.1);
  });

  it("previews the layer steps", () => {
    const z = layerZs(toProfile(uniformSamples(L, 0.2), L), L);
    expect(z[0]).toBe(0.2);
    expect(z.at(-1)).toBe(20);
    expect(z.length).toBe(100);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeMesh } from "./analysis";
import { meshHealth, thinWalls } from "./health";
import { autoOrient } from "./orient";
import { linearOf, orientationStats } from "./overhang";
import { printability } from "./printability";
import { earClip, repairMesh } from "./repair";
import { parseStl } from "./stl";
import { matrixOf } from "./transform";
import type { Vec3 } from "./types";

/** Axis-aligned box as an outward-facing triangle soup. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = (i: number): Vec3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...v(a), ...v(b), ...v(c), ...v(a), ...v(c), ...v(d));
  return out;
}
const soup = (...parts: number[][]) => new Float32Array(parts.flat());
const health = (p: Float32Array) => {
  const { analysis } = analyzeMesh(p);
  return { analysis, health: meshHealth(p, analysis) };
};
const statsOf = (p: Float32Array, rot: Vec3 = [0, 0, 0], th = 45) => orientationStats(p, analyzeMesh(p).hull, linearOf(rot, [1, 1, 1]), th);

describe("orientation metrics", () => {
  it("linearOf matches the renderer's transform", () => {
    const r: Vec3 = [30, -50, 110], s: Vec3 = [1.5, 0.5, 2];
    const m = linearOf(r, s), e = matrixOf({ position: [0, 0, 0], rotationDeg: r, scale: s }).elements;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(m[i * 3 + j]).toBeCloseTo(e[j * 4 + i], 9);
  });

  it("a cube: full bottom contact, no overhang, stable; a T has its arms as overhangs", () => {
    const c = statsOf(soup(box(-10, -10, -10, 10, 10, 10)));
    expect(c.contactArea).toBeCloseTo(400, 3);
    expect(c.overhangArea).toBe(0);
    expect(c.stable).toBe(true);
    expect(c.height).toBeCloseTo(20, 5);
    // T: a 10×10×30 stem and a separate 50×10×10 bar shell on top: the bar's whole underside overhangs.
    const t = statsOf(soup(box(-5, -5, 0, 5, 5, 30), box(-25, -5, 30, 25, 5, 40)));
    expect(t.overhangArea).toBeCloseTo(500, 0);
    expect(t.supportVolume).toBeCloseTo(500 * 30, -1);
  });

  it("an undersurface counts as overhang only past the threshold (from vertical)", () => {
    // A plate tilted 30° about X: its underside leans 60° from vertical.
    const p = soup(box(-20, -20, 0, 20, 20, 2));
    expect(statsOf(p, [30, 0, 0], 70).overhangArea).toBe(0);
    expect(statsOf(p, [30, 0, 0], 45).overhangArea).toBeGreaterThan(1000);
  });
});

describe("auto orient", () => {
  it("lays a tall thin plate flat for height and contact, and keeps a cube as it is", () => {
    const plate = soup(box(-30, -2, -20, 30, 2, 20)); // standing 40 mm high on a 60×4 edge
    const { hull } = analyzeMesh(plate);
    const r = autoOrient(plate, hull, { rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, [220, 220, 250], 45);
    expect(r.current.stats.height).toBeCloseTo(40, 3);
    expect(r.best.height.stats.height).toBeCloseTo(4, 3);
    expect(r.best.contact.stats.contactArea).toBeCloseTo(2400, 0);
    const cube = soup(box(-10, -10, -10, 10, 10, 10));
    const rc = autoOrient(cube, analyzeMesh(cube).hull, { rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, [220, 220, 250], 45);
    expect(rc.best.balanced.rotationDeg).toEqual([0, 0, 0]);
  });

  it("turns a T upside down to remove its overhangs", () => {
    const t = soup(box(-5, -5, 0, 5, 5, 30), box(-25, -5, 30, 25, 5, 40));
    const r = autoOrient(t, analyzeMesh(t).hull, { rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, [220, 220, 250], 45);
    expect(r.current.stats.supportVolume).toBeGreaterThan(0);
    expect(r.best.supports.stats.supportVolume).toBeLessThan(r.current.stats.supportVolume * 0.1);
    expect(r.best.supports.fits).toBe(true);
  });

  it("never proposes an orientation that doesn't fit when one does", () => {
    const rod = soup(box(-150, -5, -5, 150, 5, 5)); // 300 mm long: fits a 220 bed only standing or diagonal… but not over 250 high
    const r = autoOrient(rod, analyzeMesh(rod).hull, { rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, [220, 220, 320], 45);
    expect(r.best.balanced.fits).toBe(true);
  });
});

describe("mesh health", () => {
  it("finds duplicate faces, self-intersections and separate pieces; a clean cube has none", () => {
    const clean = health(soup(box(0, 0, 0, 10, 10, 10)));
    expect(clean.health).toMatchObject({ duplicateFaces: 0, selfIntersections: 0, zeroVolume: false });
    const c = box(0, 0, 0, 10, 10, 10);
    const dup = health(soup(c, c.slice(0, 9)));
    expect(dup.health.duplicateFaces).toBe(1);
    const crossing = health(soup(box(0, 0, 0, 10, 10, 10), box(5, 5, 5, 15, 15, 15)));
    expect(crossing.health.selfIntersections).toBeGreaterThan(0);
    expect(crossing.analysis.components).toBe(2);
    const apart = health(soup(box(0, 0, 0, 10, 10, 10), box(20, 0, 0, 30, 10, 10)));
    expect(apart.health.selfIntersections).toBe(0);
    expect(apart.analysis.components).toBe(2);
  });

  it("measures wall thickness with inward rays; flags walls thinner than the nozzle", () => {
    const thin = health(soup(box(0, 0, 0, 40, 0.3, 20)));
    const tw = thinWalls(thin.health.thickness!, 0.4, 1);
    expect(tw.fraction).toBeGreaterThan(0.9);
    expect(tw.min).toBeCloseTo(0.3, 3);
    expect(thinWalls(health(soup(box(0, 0, 0, 20, 20, 20))).health.thickness!, 0.4, 1).fraction).toBe(0);
    // Scaled 2× it's 0.6 mm: no longer thinner than a 0.4 mm nozzle.
    expect(thinWalls(thin.health.thickness!, 0.4, 2).fraction).toBe(0);
  });

  it("flags zero volume", () => {
    const flat = new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0]);
    expect(health(flat).health.zeroVolume).toBe(true);
  });
});

describe("repair", () => {
  it("fills a missing face, flips a reversed one, removes degenerate and duplicate triangles, keeps the size", () => {
    const c = box(0, 0, 0, 20, 20, 20);
    const open = c.slice(9 * 2); // drop the bottom quad
    const flippedTri = [open[0], open[1], open[2], open[6], open[7], open[8], open[3], open[4], open[5]];
    const p = soup(flippedTri, open.slice(9), [1, 1, 1, 1, 1, 1, 2, 2, 2], open.slice(9, 18));
    const before = analyzeMesh(p).analysis;
    expect(before.openEdges).toBeGreaterThan(0);
    const r = repairMesh(p, before);
    expect(r.report.after).toMatchObject({ openEdges: 0, nonManifoldEdges: 0, flippedEdges: 0, closed: true, inverted: false });
    expect(r.report.after.volumeMm3).toBeCloseTo(8000, 1);
    expect(r.report.after.size).toEqual([20, 20, 20]);
    expect(r.report.counts).toMatchObject({ degenerate: 1, duplicates: 1, holesFilled: 1, holesLeft: 0 });
    expect(r.report.counts.flipped).toBeGreaterThan(0);
  });

  it("turns an inside-out cube outward and welds near-coincident corners within tolerance only", () => {
    const c = box(0, 0, 0, 10, 10, 10);
    const inv: number[] = [];
    for (let t = 0; t < c.length; t += 9) inv.push(...c.slice(t, t + 3), ...c.slice(t + 6, t + 9), ...c.slice(t + 3, t + 6));
    const r = repairMesh(soup(inv), analyzeMesh(soup(inv)).analysis);
    expect(r.report.after.inverted).toBe(false);
    const jitter = soup(c).map((v, i) => (i === 0 ? v + 0.00005 : v));
    const j = repairMesh(jitter, analyzeMesh(jitter).analysis);
    expect(j.report.counts.welded).toBeGreaterThan(0);
    expect(j.report.counts.maxMoveMm).toBeLessThan(0.0002);
    expect(j.report.after.closed).toBe(true);
  });

  it("leaves holes it can't fill reliably and says so", () => {
    // A long open tube: the end loops are fine, but a non-planar zig-zag loop isn't filled.
    const zig: [number, number, number][] = [];
    for (let i = 0; i < 8; i++) zig.push([Math.cos((i / 8) * 2 * Math.PI) * 10, Math.sin((i / 8) * 2 * Math.PI) * 10, i % 2 ? 9 : -9]);
    expect(earClip(zig)).toBeNull();
    const sq: [number, number, number][] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [5, 3, 0], [0, 10, 0]];
    expect(earClip(sq)).toHaveLength(3);
  });

  it("repairs a real open model's simple holes only (Suzanne: eyes are separate pieces)", () => {
    const parts = parseStl(new Uint8Array(readFileSync("tests/fixtures/models/realworld/blender-suzanne-ascii.stl")), "s").parts;
    const p = parts[0].positions;
    const before = analyzeMesh(p).analysis;
    const r = repairMesh(p, before);
    expect(r.report.after.openEdges).toBeLessThanOrEqual(before.openEdges);
    expect(r.report.after.size.map((v) => +v.toFixed(3))).toEqual(before.size.map((v) => +v.toFixed(3)));
  });
});

describe("printability", () => {
  it("separates geometry facts from estimates and links fixes", () => {
    const t = soup(box(-5, -5, 0, 5, 5, 30), box(-25, -5, 30, 25, 5, 40), box(40, 0, 0, 42, 2, 2));
    const { analysis, hull } = analyzeMesh(t);
    const obs = printability({
      name: "T", analysis, health: meshHealth(t, analysis), stats: orientationStats(t, hull, linearOf([0, 0, 0], [1, 1, 1]), 45),
      issues: [], nozzleMm: 0.4, scale: 1, thresholdDeg: 45, supports: false, canRepair: false,
    });
    const o = obs.find((x) => x.id === "overhang")!;
    expect(o).toMatchObject({ kind: "estimate", action: { id: "supports" } });
    expect(obs.find((x) => x.id === "components")).toMatchObject({ kind: "geometry" });
    expect(obs.some((x) => /score|guarantee/i.test(x.text))).toBe(false);
  });
});

import { readFileSync } from "node:fs";
import { parse } from "opentype.js";
import { beforeAll, describe, expect, it } from "vitest";
import { shape } from "@/lib/mesh/primitives";
import { SolidError, countParts, mapSoup, toSolid, toSoup } from "./bridge";
import { cutWithConnectors, layoutConnectors, planeFrame, type ConnectorSpec } from "./connectors";
import { loadKernel, type Kernel } from "./kernel";
import { booleanOp, simplifySolid } from "./ops";
import { checkText, placedText, textSection, textSolid } from "./text";

let k: Kernel;
beforeAll(async () => { k = await loadKernel(); });

const box = (w: number, d: number, h: number) => mapSoup(shape("cube", 1), [w, 0, 0, 0, d, 0, 0, 0, h]);
/** Watertight: every edge shared by exactly two triangles, in opposite directions. */
function watertight(soup: Float32Array) {
  const key = (i: number) => `${soup[i].toFixed(4)},${soup[i + 1].toFixed(4)},${soup[i + 2].toFixed(4)}`;
  const edges = new Map<string, number>();
  for (let t = 0; t < soup.length; t += 9) for (let e = 0; e < 3; e++) {
    const a = key(t + e * 3), b = key(t + ((e + 1) % 3) * 3);
    edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) ?? 0) + 1);
  }
  for (const [e, c] of edges) { const [a, b] = e.split("|"); if (c !== 1 || edges.get(`${b}|${a}`) !== 1) return false; }
  return true;
}

describe("solid bridge", () => {
  it("round-trips a closed mesh and refuses an open one", () => {
    const m = toSolid(k, box(20, 20, 20));
    expect(m.volume()).toBeCloseTo(8000, 1);
    expect(watertight(toSoup(m))).toBe(true);
    m.delete();
    const open = box(10, 10, 10).slice(9);
    expect(() => toSolid(k, open)).toThrow(SolidError);
    expect(() => toSolid(k, new Float32Array(9).fill(Number.NaN))).toThrow(/invalid numbers/);
  });
});

describe("cut connectors", () => {
  const pin = (u: number, v: number, extra: Partial<ConnectorSpec> = {}): ConnectorSpec => ({ kind: "round-pin", size: 5, length: 6, clearance: 0.2, u, v, rotationDeg: 0, ...extra });
  it("pins on one piece, matching sockets in the other, both watertight", () => {
    const solid = toSolid(k, box(40, 30, 40));
    const f = planeFrame([0, 0, 1], 0);
    const r = cutWithConnectors(k, solid, f, [pin(-10, 0), pin(10, 0)]);
    expect(r.report.issues).toEqual([]);
    const pinVol = Math.PI * 2.5 * 2.5 * 6, sockVol = Math.PI * 2.7 * 2.7 * 6.5;
    // Below: half the box + two pins (above the plane); above: half the box − two sockets.
    expect(r.below.volume()).toBeCloseTo(40 * 30 * 20 + 2 * pinVol, -1);
    expect(r.above.volume()).toBeCloseTo(40 * 30 * 20 - 2 * sockVol, -1);
    expect(watertight(toSoup(r.below)) && watertight(toSoup(r.above))).toBe(true);
    // Each pin sits inside its socket: the assembled pieces don't overlap.
    const clash = r.below.intersect(r.above);
    expect(clash.volume()).toBeLessThan(0.01);
    for (const m of [solid, r.above, r.below, clash]) m.delete();
  });
  it("angled cuts and square pins, dowels as separate parts", () => {
    const solid = toSolid(k, box(40, 40, 60));
    const f = planeFrame([0.3, 0, 1], 0);
    const r = cutWithConnectors(k, solid, f, [pin(0, -8, { kind: "square-pin" }), pin(0, 8, { kind: "dowel", length: 12 })]);
    expect(r.report).toMatchObject({ issues: [], dowels: 1, pins: 1, sockets: 3 });
    expect(r.dowels[0].volume()).toBeCloseTo(Math.PI * 6.25 * 12, -1);
    const clash = r.below.intersect(r.above);
    expect(clash.volume()).toBeLessThan(0.01);
    for (const m of [solid, r.above, r.below, clash, ...r.dowels]) m.delete();
  });
  it("reports connectors near the edge and overlapping ones", () => {
    const solid = toSolid(k, box(20, 20, 20));
    const r = cutWithConnectors(k, solid, planeFrame([0, 0, 1], 0), [pin(8, 0), pin(-2, 0), pin(0, 0)]);
    const problems = r.report.issues.map((i) => i.problem).sort();
    expect(problems).toContain("outside");
    expect(problems).toContain("overlap");
    for (const m of [solid, r.above, r.below]) m.delete();
  });
  it("lays out connectors inside the cut surface", () => {
    const solid = toSolid(k, box(60, 20, 30));
    const f = planeFrame([0, 0, 1], 0);
    const lay = layoutConnectors(k, solid, f, 2, { kind: "round-pin", size: 5, clearance: 0.2 });
    expect(lay.area).toBeCloseTo(1200, 0);
    expect(lay.points).toHaveLength(2);
    const r = cutWithConnectors(k, solid, f, lay.points.map(([u, v]) => pin(u, v)));
    expect(r.report.issues).toEqual([]);
    for (const m of [solid, r.above, r.below]) m.delete();
  });
  it("a dovetail key slides in: no overlap, both pieces whole", () => {
    const solid = toSolid(k, box(40, 30, 40));
    const r = cutWithConnectors(k, solid, planeFrame([0, 0, 1], 0), [{ kind: "dovetail", size: 8, length: 5, clearance: 0.25, u: 0, v: 0, rotationDeg: 0 }]);
    expect(r.report.issues).toEqual([]);
    expect(r.below.volume()).toBeGreaterThan(40 * 30 * 20);
    const clash = r.below.intersect(r.above);
    expect(clash.volume()).toBeLessThan(0.01);
    for (const m of [solid, r.above, r.below, clash]) m.delete();
  });
});

describe("booleans and simplification", () => {
  it("difference removes the overlap; no overlap is an error, not a silent no-op", () => {
    const a = toSolid(k, box(20, 20, 20));
    const hole = toSolid(k, mapSoup(shape("cylinder", 1), [6, 0, 0, 0, 6, 0, 0, 0, 40]));
    const { result, stats } = booleanOp(k, "difference", a, [hole]);
    expect(stats.volumeAfter).toBeLessThan(stats.volumeBefore);
    expect(stats.volumeAfter).toBeGreaterThan(8000 - Math.PI * 9 * 20 - 30);
    expect(watertight(toSoup(result))).toBe(true);
    const far = toSolid(k, mapSoup(box(5, 5, 5), [1, 0, 0, 0, 1, 0, 0, 0, 1], [100, 0, 0]));
    expect(() => booleanOp(k, "difference", a, [far])).toThrow(/don't overlap/);
    const u = booleanOp(k, "union", a, [far]);
    expect(u.stats.parts).toBe(2);
    for (const m of [a, hole, result, far, u.result]) m.delete();
  });
  it("simplification reports the triangle reduction and keeps the size", () => {
    const s = toSolid(k, shape("sphere", 30));
    const { result, stats } = simplifySolid(s, 0.2);
    expect(stats.after).toBeLessThan(stats.before);
    expect(stats.sizeChange).toBeLessThan(0.02);
    for (const m of [s, result]) m.delete();
  });
});

describe("text", () => {
  const font = (() => { const b = readFileSync("public/fonts/text-tool/inter-bold.woff"); return parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); })();
  it("becomes a watertight solid with holes in letters, sized as asked", () => {
    const cs = textSection(k, font, { text: "AB8", size: 10, spacing: 0, align: "center" })!;
    const solid = textSolid(k, cs, 1.2);
    const b = solid.boundingBox();
    expect(b.max[2] - b.min[2]).toBeCloseTo(1.2, 3);
    expect(b.max[0] - b.min[0]).toBeGreaterThan(15);
    // Three letters with 5 holes (A 1, B 2, 8 2): genus over the whole = holes − (parts − 1).
    expect(countParts(solid)).toBe(3);
    expect(solid.genus()).toBe(5 - 2);
    expect(watertight(toSoup(solid))).toBe(true);
    expect(checkText(cs, { thickness: 1.2, mode: "standalone" }, 0.42, 0.2).warnings).toEqual([]);
    const tiny = textSection(k, font, { text: "AB8", size: 2, spacing: 0, align: "center" })!;
    expect(checkText(tiny, { thickness: 0.2, mode: "emboss" }, 0.42, 0.2).warnings.length).toBe(2);
    for (const m of [cs, solid, tiny]) m.delete();
  });
  it("engraving removes material from the surface it is placed on", () => {
    const base = toSolid(k, mapSoup(box(60, 20, 10), [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 5]));
    const cs = textSection(k, font, { text: "HI", size: 10, spacing: 0, align: "center" })!;
    const cutter = placedText(k, cs, { thickness: 1, mode: "engrave", rotationDeg: 0 }, [0, 0, 10], [0, 0, 1], [1, 0, 0]);
    const { result } = booleanOp(k, "difference", base, [cutter]);
    expect(result.volume()).toBeLessThan(base.volume());
    expect(result.boundingBox().max[2]).toBeCloseTo(10, 3);
    for (const m of [base, cs, cutter, result]) m.delete();
  });
});

describe("kernel distribution", () => {
  it("serves exactly the installed Manifold wasm, under its versioned name", async () => {
    const { createHash } = await import("node:crypto");
    const { MANIFOLD_VERSION, MANIFOLD_WASM_URL } = await import("./kernel");
    const pkg = JSON.parse(readFileSync("node_modules/manifold-3d/package.json", "utf8")) as { version: string };
    expect(pkg.version).toBe(MANIFOLD_VERSION);
    const h = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
    expect(h(`public${MANIFOLD_WASM_URL}`)).toBe(h("node_modules/manifold-3d/manifold.wasm"));
  });
});

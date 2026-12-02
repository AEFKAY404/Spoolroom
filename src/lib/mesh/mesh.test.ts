import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "three/examples/jsm/libs/fflate.module.js";
import { describe, expect, it } from "vitest";
import { analyzeMesh, decimateForDisplay } from "./analysis";
import { type MeshBudget, importModel } from "./import";
import { parseObj } from "./obj";
import { MeshParseError, isBinaryStl, parseStl, writeBinaryStl } from "./stl";
import { parse3mf } from "./threemf";
import { IDENTITY_TRANSFORM, type Transform, applyTransform, dropToPlate, placeOnFace, transformedBounds } from "./transform";
import { boundsOf } from "./types";

const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/models/${n}`));
const BUDGET: MeshBudget = { displayTriangles: 3_000_000, maxTriangles: 10_000_000, maxFileBytes: 512 * 1048576 };
const near = (a: number[], b: number[], eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);

/** A closed, outward-wound box as a triangle soup. */
function box(sx: number, sy: number, sz: number): Float32Array {
  const v = [[0, 0, 0], [sx, 0, 0], [sx, sy, 0], [0, sy, 0], [0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Float32Array.from(f.flatMap((t) => t.flatMap((i) => v[i])));
}

describe("STL", () => {
  it("reads a binary STL written by PrusaSlicer and the ASCII original identically", () => {
    const bin = fx("cube20-binary.stl");
    const asc = fx("cube20-ascii.stl");
    expect(isBinaryStl(bin)).toBe(true);
    expect(isBinaryStl(asc)).toBe(false);
    const a = importModel(bin, "cube20-binary.stl", BUDGET).parts[0];
    const b = importModel(asc, "cube20-ascii.stl", BUDGET).parts[0];
    for (const p of [a, b]) {
      expect(p.analysis.triangles).toBe(12);
      expect(near(p.analysis.size, [20, 20, 20])).toBe(true);
      expect(p.analysis.closed).toBe(true);
      expect(p.analysis.volumeMm3).toBeCloseTo(8000, 1);
      expect(p.analysis.surfaceAreaMm2).toBeCloseTo(2400, 1);
      expect(p.analysis.components).toBe(1);
    }
    // Re-centred on the bounding-box centre; the original placement is kept as the offset.
    expect(near(boundsOf(a.positions).min, [-10, -10, -10])).toBe(true);
  });

  it("detects 'solid' in a binary header by size, and reports truncation", () => {
    const soup = box(10, 10, 10);
    const bin = writeBinaryStl(soup, "solid but actually binary");
    expect(parseStl(bin, "x").parts[0].positions.length).toBe(soup.length);
    const cut = bin.slice(0, bin.length - 50); // one triangle short
    const r = parseStl(cut, "x");
    expect(r.parts[0].positions.length / 9).toBe(11);
    expect(r.warnings[0]).toMatch(/declares 12 triangles but holds 11/);
  });

  it("rejects empty, non-model and triangle-less files", () => {
    expect(() => importModel(new Uint8Array(), "a.stl", BUDGET)).toThrow(MeshParseError);
    expect(() => importModel(new TextEncoder().encode("hello world"), "notes.txt", BUDGET)).toThrow(/Unsupported file type/);
    expect(() => importModel(new TextEncoder().encode("solid x\nendsolid x\n"), "e.stl", BUDGET)).toThrow(/no triangles/);
  });

  it("drops triangles with NaN/∞ coordinates and says so", () => {
    const soup = box(10, 10, 10);
    soup[0] = Number.NaN;
    const r = importModel(writeBinaryStl(soup), "nan.stl", BUDGET).parts[0];
    expect(r.analysis.triangles).toBe(11);
    expect(r.analysis.invalidTriangles).toBe(1);
    expect(r.warnings.join(" ")).toMatch(/invalid coordinates/);
    expect(r.analysis.closed).toBe(false); // a hole now
  });

  it("refuses models over the device's full-detail limit instead of silently simplifying", () => {
    expect(() => importModel(fx("cylinder30x40.stl"), "c.stl", { ...BUDGET, maxTriangles: 100 })).toThrow(/won't silently use a reduced copy/);
  });

  it("writes binary STL that re-imports with the same geometry (export parity)", () => {
    const soup = box(12, 7, 3);
    const back = parseStl(writeBinaryStl(soup), "x").parts[0].positions;
    expect(Array.from(back)).toEqual(Array.from(soup));
  });
});

describe("OBJ", () => {
  it("reads an OBJ written by PrusaSlicer", () => {
    const r = importModel(fx("tee-overhang.obj"), "tee.obj", BUDGET);
    expect(r.format).toBe("obj");
    const ref = importModel(fx("tee_overhang.stl"), "tee.stl", BUDGET).parts[0];
    expect(near(r.parts[0].analysis.size, ref.analysis.size)).toBe(true);
  });

  it("fan-triangulates polygons, accepts v/vt/vn and negative indices, ignores materials", () => {
    const obj = "mtllib a.mtl\no quad\nv 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nvt 0 0\nf 1/1/1 2/1/1 3/1/1 4/1/1\nf -4 -2 -1\n";
    const r = parseObj(new TextEncoder().encode(obj), "q");
    expect(r.parts[0].name).toBe("quad");
    expect(r.parts[0].positions.length / 9).toBe(3);
    expect(r.warnings.join()).toMatch(/Materials and textures/);
  });

  it("rejects point clouds and faces pointing at missing vertices", () => {
    expect(() => parseObj(new TextEncoder().encode("v 0 0 0\nv 1 0 0\n"), "p")).toThrow(/point cloud/);
    const r = parseObj(new TextEncoder().encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\nf 1 2 9\n"), "p");
    expect(r.warnings.join()).toMatch(/1 face/);
  });
});

describe("3MF (geometry only)", () => {
  it("reads a PrusaSlicer project: one part per build item, transforms baked, mm", () => {
    const r = importModel(fx("plate-cube-cylinder.3mf"), "plate.3mf", BUDGET);
    expect(r.format).toBe("3mf");
    const sizes = r.parts.map((p) => p.analysis.size.map((v) => Math.round(v)));
    expect(sizes).toEqual(expect.arrayContaining([[20, 20, 20], [30, 30, 40]].map((s) => expect.arrayContaining(s))));
    expect(r.warnings.join()).toMatch(/geometry only/);
  });

  const model = (inner: string, unit = "millimeter") =>
    `<?xml version="1.0" encoding="UTF-8"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">${inner}</model>`;
  const meshObj = (id: number) => {
    const s = box(10, 10, 10);
    const v: string[] = [];
    const t: string[] = [];
    for (let i = 0; i < s.length / 3; i++) v.push(`<vertex x="${s[i * 3]}" y="${s[i * 3 + 1]}" z="${s[i * 3 + 2]}"/>`);
    for (let i = 0; i < s.length / 9; i++) t.push(`<triangle v1="${i * 3}" v2="${i * 3 + 1}" v3="${i * 3 + 2}"/>`);
    return `<object id="${id}" type="model"><mesh><vertices>${v.join("")}</vertices><triangles>${t.join("")}</triangles></mesh></object>`;
  };
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;

  it("follows OrcaSlicer/Bambu-style p:path components into other model files, with units and transforms", () => {
    const pkg = zipSync({
      "_rels/.rels": strToU8(rels),
      "3D/Objects/object_1.model": strToU8(model(`<resources>${meshObj(1)}</resources><build/>`, "centimeter")),
      "3D/3dmodel.model": strToU8(model(`<resources><object id="2" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="2 0 0 0 1 0 0 0 1 5 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 0"/></build>`)),
    });
    const r = parse3mf(pkg, "orca");
    expect(r.parts).toHaveLength(1);
    const b = boundsOf(r.parts[0].positions);
    // 10 cm-units box scaled ×2 in X → 200 × 100 × 100 mm (units applied, transforms baked).
    expect(near([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]], [200, 100, 100])).toBe(true);
  });

  it("refuses unsafe packages: path traversal, decompression bombs, tampered data, missing model", () => {
    const traversal = zipSync({ "../evil.model": strToU8("x"), "3D/3dmodel.model": strToU8(model(`<resources>${meshObj(1)}</resources><build><item objectid="1"/></build>`)) });
    expect(() => parse3mf(traversal, "t")).toThrow(/unsafe file path/);
    const bomb = zipSync({ "3D/3dmodel.model": new Uint8Array(50 * 1048576) }, { level: 9 });
    expect(() => parse3mf(bomb, "b")).toThrow(/compression ratio/);
    const good = zipSync({ "3D/3dmodel.model": strToU8(model(`<resources>${meshObj(1)}</resources><build><item objectid="1"/></build>`)) }, { level: 0 });
    const tampered = good.slice();
    tampered[200] ^= 0xff; // flip a byte inside the stored model
    expect(() => parse3mf(tampered, "x")).toThrow(/integrity check|3MF|model/);
    expect(() => parse3mf(zipSync({ "readme.txt": strToU8("hi") }), "e")).toThrow(/no 3D model/);
    expect(() => parse3mf(new TextEncoder().encode("PK not a zip"), "z")).toThrow(/valid ZIP/);
  });

  it("ignores external references and entity tricks: the XML is scanned, nothing is fetched or expanded", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE m [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;">]>` + model(`<resources>${meshObj(1)}</resources><build><item objectid="1"/></build>`).replace(/^<\?xml[^>]*\?>/, "");
    const r = parse3mf(zipSync({ "3D/3dmodel.model": strToU8(xml), "3D/Textures/t.png": strToU8("http://example.com/remote.png") }), "e");
    expect(r.parts[0].positions.length / 9).toBe(12);
  });
});

describe("analysis", () => {
  it("finds holes, flipped faces, degenerate triangles and separate pieces", () => {
    const closed = analyzeMesh(box(10, 10, 10)).analysis;
    expect(closed).toMatchObject({ closed: true, openEdges: 0, nonManifoldEdges: 0, flippedEdges: 0, components: 1, inverted: false });
    const open = analyzeMesh(box(10, 10, 10).slice(0, 11 * 9)).analysis;
    expect(open.closed).toBe(false);
    expect(open.openEdges).toBe(3);
    const flipped = box(10, 10, 10);
    [flipped[3], flipped[6]] = [flipped[6], flipped[3]];
    [flipped[4], flipped[7]] = [flipped[7], flipped[4]];
    [flipped[5], flipped[8]] = [flipped[8], flipped[5]];
    expect(analyzeMesh(flipped).analysis.flippedEdges).toBeGreaterThan(0);
    const inside = box(10, 10, 10);
    for (let t = 0; t < inside.length; t += 9) for (let k = 0; k < 3; k++) [inside[t + 3 + k], inside[t + 6 + k]] = [inside[t + 6 + k], inside[t + 3 + k]];
    expect(analyzeMesh(inside).analysis).toMatchObject({ closed: true, inverted: true });
    const two = new Float32Array([...box(5, 5, 5), ...applyTransform(box(5, 5, 5), { ...IDENTITY_TRANSFORM, position: [20, 0, 0] })]);
    expect(analyzeMesh(two).analysis.components).toBe(2);
    const degen = new Float32Array([...box(5, 5, 5), 0, 0, 0, 1, 1, 1, 2, 2, 2]);
    expect(analyzeMesh(degen).analysis.degenerateTriangles).toBe(1);
  });

  it("simplifies for display within the target, and import labels it (full mesh kept)", () => {
    const cyl = importModel(fx("cylinder30x40.stl"), "c.stl", BUDGET).parts[0];
    const d = decimateForDisplay(cyl.positions, 100);
    expect(d.length / 9).toBeLessThanOrEqual(100);
    expect(d.length / 9).toBeGreaterThan(0);
    const small = importModel(fx("cylinder30x40.stl"), "c.stl", { ...BUDGET, displayTriangles: 120 }).parts[0];
    expect(small.preview).not.toBeNull();
    expect(small.positions.length / 9).toBe(cyl.analysis.triangles);
    expect(small.warnings.join()).toMatch(/Drawn simplified/);
  });
});

describe("transforms (printer coordinates)", () => {
  const cube = importModel(fx("cube20-binary.stl"), "c.stl", BUDGET).parts[0];
  const tee = importModel(fx("tee_overhang.stl"), "t.stl", BUDGET).parts[0];

  it("computes exact bounds after rotation, not the rotated original box", () => {
    const t: Transform = { position: [100, 100, 0], rotationDeg: [0, 0, 45], scale: [1, 1, 1] };
    const b = transformedBounds(cube.hull, t);
    expect(b.max[0] - b.min[0]).toBeCloseTo(20 * Math.SQRT2, 3);
    expect(b.max[2] - b.min[2]).toBeCloseTo(20, 3);
  });

  it("drops to the plate after rotation and scaling (no floating, no sinking)", () => {
    for (const t of [
      { position: [50, 50, 37], rotationDeg: [30, 15, 70], scale: [1, 1, 1] },
      { position: [0, 0, -12], rotationDeg: [90, 0, 0], scale: [2, 1, 0.5] },
    ] as Transform[]) {
      const d = dropToPlate(tee.hull, t);
      expect(transformedBounds(tee.hull, d).min[2]).toBeCloseTo(0, 4);
      expect(d.position.slice(0, 2)).toEqual(t.position.slice(0, 2));
    }
  });

  it("places a chosen face on the plate — including an inclined face on a rotated, scaled object", () => {
    // Face normal of the cube's +X side, in mesh coordinates.
    const t: Transform = { position: [80, 90, 10], rotationDeg: [20, 35, 10], scale: [1, 2, 1] };
    const placed = placeOnFace(cube.hull, t, [1, 0, 0]);
    const b = transformedBounds(cube.hull, placed);
    expect(b.min[2]).toBeCloseTo(0, 4);
    // The +X face (20 × 20, scaled ×2 in Y → 20 × 40) now lies flat: the object is 20 tall.
    expect(b.max[2] - b.min[2]).toBeCloseTo(20, 3);
    expect(placed.scale).toEqual(t.scale);
    expect(placed.position.slice(0, 2)).toEqual([80, 90]);
    // An inclined normal (45° between +X and +Z) ends up pointing straight down.
    const inc = placeOnFace(cube.hull, IDENTITY_TRANSFORM, [Math.SQRT1_2, 0, Math.SQRT1_2]);
    const ib = transformedBounds(cube.hull, inc);
    expect(ib.max[2] - ib.min[2]).toBeCloseTo(20 * Math.SQRT2, 3); // cube now stands on an edge
  });

  it("export applies the transform exactly once and keeps outward winding when mirrored", () => {
    const t: Transform = { position: [110, 110, 10], rotationDeg: [0, 0, 90], scale: [1.5, 1.5, 1] };
    const out = applyTransform(cube.positions, t);
    const re = importModel(writeBinaryStl(out), "re.stl", BUDGET).parts[0];
    expect(near(re.analysis.size, [30, 30, 20])).toBe(true);
    expect(near(re.sourceOffset, [110, 110, 10])).toBe(true);
    expect(re.analysis.closed).toBe(true);
    expect(cube.analysis.size).toEqual([20, 20, 20]); // source untouched
    const mirrored = importModel(writeBinaryStl(applyTransform(cube.positions, { ...IDENTITY_TRANSFORM, scale: [-1, 1, 1] })), "m.stl", BUDGET).parts[0];
    expect(mirrored.analysis.inverted).toBe(false);
  });
});

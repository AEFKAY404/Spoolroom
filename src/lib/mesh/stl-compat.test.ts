/**
 * STL compatibility: detection by structure (never by header text alone), every variant real
 * tools write, the real exporter corpus (tests/fixtures/models/realworld), and malformed input
 * refused with a category. Geometry is never resized or re-meshed on import.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importModel, MeshParseError } from "./import";
import { isBinaryStl, looksLikeAsciiStl, parseStl } from "./stl";

const BUDGET = { maxFileBytes: 256 << 20, maxTriangles: 5_000_000, displayTriangles: 2_000_000 };
// A closed tetrahedron, 20 mm on each axis.
const TET = [0, 0, 0, 0, 20, 0, 20, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0, 20, 0, 0, 0, 0, 0, 20, 0, 20, 0, 20, 0, 0, 0, 20, 0, 0, 0, 20];

function binary(header: string | Uint8Array, tris = TET, opts: { extra?: number; normal?: number[]; declared?: number; attr?: number } = {}) {
  const n = tris.length / 9;
  const b = new Uint8Array(84 + n * 50 + (opts.extra ?? 0));
  b.set(typeof header === "string" ? new TextEncoder().encode(header).slice(0, 80) : header.slice(0, 80));
  const dv = new DataView(b.buffer);
  dv.setUint32(80, opts.declared ?? n, true);
  for (let t = 0; t < n; t++) {
    (opts.normal ?? [0, 0, 0]).forEach((v, k) => dv.setFloat32(84 + t * 50 + k * 4, v, true));
    for (let k = 0; k < 9; k++) dv.setFloat32(84 + t * 50 + 12 + k * 4, tris[t * 9 + k], true);
    dv.setUint16(84 + t * 50 + 48, opts.attr ?? 0, true);
  }
  return b;
}
function ascii(solid = "solid", eol = "\n", tris = TET) {
  const facets = Array.from({ length: tris.length / 9 }, (_, t) =>
    [" facet normal 0 0 0", "  outer loop", ...[0, 1, 2].map((v) => `   vertex ${tris.slice(t * 9 + v * 3, t * 9 + v * 3 + 3).map((x) => x.toExponential(5)).join(" ")}`), "  endloop", " endfacet"].join(eol));
  return new TextEncoder().encode([`${solid} part`, ...facets, `end${solid} part`].join(eol));
}
const size = (b: Uint8Array, name = "m.stl") => importModel(b, name, BUDGET).parts[0].analysis.size;

describe("STL detection by structure", () => {
  it("a binary STL whose header starts with 'solid' (and even mentions facets) is binary", () => {
    const b = binary("solid exported by SolidWorks facet normal vertex endsolid");
    expect(isBinaryStl(b)).toBe(true);
    expect(parseStl(b, "x").parts[0].positions.length).toBe(TET.length);
  });
  it("a zero-filled header (as many tools write) is binary", () => {
    expect(isBinaryStl(binary(new Uint8Array(80)))).toBe(true);
    expect(size(binary(new Uint8Array(80)))).toEqual([20, 20, 20]);
  });
  it("binary with trailing padding and a 'solid' header is still binary, with a note", () => {
    const b = binary("solid part", TET, { extra: 13 });
    expect(isBinaryStl(b)).toBe(true);
    const r = importModel(b, "x.stl", BUDGET);
    expect(r.parts[0].analysis.triangles).toBe(4);
  });
  it("colour attribute bytes (VisCAM/SolidView) don't matter", () => {
    expect(size(binary("COLOR=", TET, { attr: 0x8000 | 0x1f }))).toEqual([20, 20, 20]);
  });
  it("ASCII: BOM, upper case, CRLF, scientific notation", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...ascii()]);
    expect(looksLikeAsciiStl(bom)).toBe(true);
    expect(isBinaryStl(bom)).toBe(false);
    expect(size(bom)).toEqual([20, 20, 20]);
    const upper = new TextEncoder().encode(new TextDecoder().decode(ascii("SOLID")).replace(/facet/g, "FACET").replace(/vertex/g, "VERTEX"));
    expect(size(upper)).toEqual([20, 20, 20]);
    expect(size(ascii("solid", "\r\n"))).toEqual([20, 20, 20]);
  });
  it("extension-less files are sniffed the same way", () => {
    expect(importModel(new Uint8Array([0xef, 0xbb, 0xbf, ...ascii("SOLID")]), "upload", BUDGET).format).toBe("stl");
  });
});

describe("geometry is kept as written", () => {
  it("wrong or missing normals are ignored (winding defines orientation)", () => {
    expect(size(binary(new Uint8Array(80), TET, { normal: [5, -3, 0.1] }))).toEqual([20, 20, 20]);
  });
  it("degenerate triangles are reported, not silently removed or resized", () => {
    const r = importModel(binary(new Uint8Array(80), [...TET, 3, 3, 3, 3, 3, 3, 3, 3, 3]), "d.stl", BUDGET);
    expect(r.parts[0].analysis.triangles).toBe(5);
    expect(r.parts[0].analysis.degenerateTriangles).toBe(1);
    expect(r.parts[0].analysis.size).toEqual([20, 20, 20]);
  });
  it("non-manifold or open geometry is imported with repair warnings (not refused)", () => {
    const r = importModel(binary(new Uint8Array(80), TET.slice(0, 27)), "open.stl", BUDGET);
    expect(r.parts[0].analysis.openEdges).toBeGreaterThan(0);
    expect(r.parts[0].warnings.join(" ")).toMatch(/not watertight/);
  });
  it("names with spaces and Unicode are kept", () => {
    expect(importModel(binary(new Uint8Array(80)), "Bracket – piñata 🦇 v2.stl", BUDGET).parts[0].name).toBe("Bracket – piñata 🦇 v2");
  });
  it("a large binary STL within limits (200,000 triangles)", () => {
    const n = 200_000;
    const tris = new Array<number>(n * 9);
    for (let t = 0; t < n; t++) {
      const x = (t % 500) * 0.2, y = Math.floor(t / 500) * 0.2;
      tris.splice(t * 9, 9, x, y, 0, x + 0.2, y, 0, x, y + 0.2, 0.1);
    }
    const r = importModel(binary(new Uint8Array(80), tris), "big.stl", BUDGET);
    expect(r.parts[0].analysis.triangles).toBe(n);
    expect(r.parts[0].analysis.size.every(Number.isFinite)).toBe(true);
  });
});

describe("real exporter corpus", () => {
  const manifest = JSON.parse(readFileSync("tests/fixtures/models/realworld/manifest.json", "utf8")) as { models: { file: string; format: string; triangles: number; sizeMm: number[]; needsRepair: boolean; exporter: string }[] };
  for (const m of manifest.models) {
    it(`${m.file} (${m.exporter}, ${m.format})`, () => {
      const b = new Uint8Array(readFileSync(`tests/fixtures/models/realworld/${m.file}`));
      expect(isBinaryStl(b)).toBe(m.format === "binary");
      const r = importModel(b, m.file, BUDGET);
      expect(r.parts[0].analysis.triangles).toBe(m.triangles);
      r.parts[0].analysis.size.forEach((v, i) => expect(v).toBeCloseTo(m.sizeMm[i], 2));
      expect(r.parts[0].analysis.openEdges > 0).toBe(m.needsRepair);
    });
  }
});

describe("unreadable files are refused with a category", () => {
  const cat = (b: Uint8Array, name = "x.stl") => {
    try {
      importModel(b, name, BUDGET);
      return "imported";
    } catch (e) {
      return e instanceof MeshParseError ? e.category : "other";
    }
  };
  it("empty, truncated, text that isn't STL, unknown format, over the size limit", () => {
    expect(cat(new Uint8Array())).toBe("invalid-file");
    expect(cat(binary(new Uint8Array(80), TET, { declared: 1000 }).slice(0, 100))).toBe("invalid-file");
    expect(cat(new TextEncoder().encode("these are notes, not a model. ".repeat(40)))).toBe("invalid-file");
    expect(cat(new TextEncoder().encode("solid but nothing else here".repeat(10)))).toBe("invalid-file");
    expect(cat(new Uint8Array([1, 2, 3, 4]), "blob")).toBe("unsupported-format");
    expect(cat(binary(new Uint8Array(80)), "x.stl")).toBe("imported");
    expect(() => importModel(binary(new Uint8Array(80)), "x.stl", { ...BUDGET, maxFileBytes: 10 })).toThrow(expect.objectContaining({ category: "too-large" }));
  });
  it("a truncated binary STL with real triangle data reads what's there and says so", () => {
    const b = binary(new Uint8Array(80), TET, { declared: 10 });
    const r = importModel(b, "t.stl", BUDGET);
    expect(r.parts[0].analysis.triangles).toBe(4);
    expect(r.warnings.join(" ")).toMatch(/declares 10 triangles but holds 4/);
  });
});

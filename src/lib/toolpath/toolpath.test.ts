import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { analyzeText } from "@/lib/gcode";
import { SOVOL_SV06, checkBounds } from "@/lib/printers/profile";
import { interpolateArc } from "./arc";
import { FEATURE, FEATURES, classifyFeature } from "./features";
import { analyzeWithToolpath } from "./index";
import { PlaybackIndex, layerAtSeq, layerAtTime } from "./playback";
import type { GeometryBudget, SegmentChunk } from "./types";

// Synthetic G-code written for these tests (not slicer output).
const run = (text: string, budget?: Partial<GeometryBudget>) =>
  analyzeWithToolpath(text, { extrude: 1_000_000, travel: 1_000_000, chunk: 65_536, ...budget });
const segs = (chunks: SegmentChunk[], kind: SegmentChunk["kind"]) => {
  const out: { a: number[]; b: number[]; layer: number; feature: number; seq: number; flow: number }[] = [];
  for (const c of chunks.filter((x) => x.kind === kind)) {
    for (let i = 0; i < c.count; i++) {
      const p = Array.from(c.pos.slice(i * 6, i * 6 + 6));
      out.push({ a: p.slice(0, 3), b: p.slice(3), layer: c.layer[i], feature: c.feature[i], seq: c.seq[i], flow: c.flow[i] / 1e5 });
    }
  }
  return out;
};
const near = (a: number[], b: number[], eps = 1e-4) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe("geometry extraction shares the accounting interpretation", () => {
  it("absolute and relative coordinates (G90/G91)", () => {
    const { chunks } = run("G90\nM83\nG1 X10 Y10 Z0.2 F1200\nG1 X20 Y10 E1\nG91\nG1 X5 Y5 E0.5\nG90\nG1 X0 Y0\n");
    const e = segs(chunks, "extrude");
    expect(e).toHaveLength(2);
    expect(near(e[0].a, [10, 10, 0.2])).toBe(true);
    expect(near(e[0].b, [20, 10, 0.2])).toBe(true);
    expect(near(e[1].b, [25, 15, 0.2])).toBe(true);
    const t = segs(chunks, "travel");
    expect(near(t[t.length - 1].b, [0, 0, 0.2])).toBe(true);
  });

  it("absolute (M82) and relative (M83) extrusion, G92 resets and retractions", () => {
    const abs = run("M82\nG92 E0\nG1 Z0.2 F600\nG1 X10 E1\nG1 X20 E2\nG1 E1.2\nG1 X30 Y5\nG1 E2\nG92 E0\nG1 X40 E0.5\n");
    // Extrusion: 1 + 1 + 0.5 deposited on moves; the 0.8 retraction is restored by the stationary 0.8.
    expect(abs.summary.featureMm.reduce((a, b) => a + b, 0)).toBeCloseTo(2.5, 6);
    expect(abs.summary.stationaryMm).toBeCloseTo(0.8, 6);
    expect(abs.summary.netMm).toBeCloseTo(2.5, 6);
    expect(segs(abs.chunks, "extrude")).toHaveLength(2); // X10→X20 merged? no: X0→10 and 10→20 are collinear and merged; X30→40 separate
    const rel = run("M83\nG1 Z0.2 F600\nG1 X10 E1\nG1 X10 Y10 E1\nG1 E-0.8\nG1 X0 Y10\nG1 E0.8\n");
    expect(rel.summary.featureMm.reduce((a, b) => a + b, 0)).toBeCloseTo(2, 6);
    expect(rel.summary.netMm).toBeCloseTo(2, 6);
  });

  it("a retraction while moving (wipe) is travel, never deposited filament", () => {
    const { chunks, summary } = run("M83\nG1 Z0.2\nG1 X10 E1 F1200\nG1 X15 E-0.5\n");
    expect(segs(chunks, "extrude")).toHaveLength(1);
    expect(segs(chunks, "travel").some((t) => near(t.b, [15, 0, 0.2]))).toBe(true);
    expect(summary.featureMm.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });

  it("collinear moves with the same feature and flow merge without changing the path", () => {
    const { chunks, summary } = run("M83\nG1 Z0.2 F1200\nG1 X1 E0.04\nG1 X2 E0.04\nG1 X3 E0.04\nG1 X3 Y1 E0.04\n");
    const e = segs(chunks, "extrude");
    expect(e).toHaveLength(2);
    expect(near(e[0].a, [0, 0, 0.2]) && near(e[0].b, [3, 0, 0.2])).toBe(true);
    expect(summary.merged).toBe(2);
    expect(e[0].flow).toBeCloseTo(0.04, 4);
  });
});

describe("arcs", () => {
  it("interpolates G2/G3 with I/J and R, keeping the end point exact", () => {
    const q = interpolateArc(10, 0, 0, 0, 10, 0, false, -10, 0, Number.NaN)!;
    expect(q).not.toBeNull();
    const n = q.length / 3;
    for (let k = 0; k < n; k++) expect(Math.hypot(q[k * 3], q[k * 3 + 1])).toBeCloseTo(10, 6);
    expect([q[(n - 1) * 3], q[(n - 1) * 3 + 1]]).toEqual([0, 10]);
    // Same quarter by radius (CCW, short arc) ends at the same point via the same centre.
    const r = interpolateArc(10, 0, 0, 0, 10, 0, false, 0, 0, 10)!;
    expect(Math.hypot(r[0], r[1])).toBeCloseTo(10, 4);
    // Clockwise full circle when start == end.
    const full = interpolateArc(10, 0, 0, 10, 0, 0, true, -10, 0, Number.NaN)!;
    expect(full.length / 3).toBeGreaterThan(100);
  });

  it("rejects inconsistent arcs and doesn't invent G5/XZ-plane geometry", () => {
    expect(interpolateArc(10, 0, 0, 0, 30, 0, false, -10, 0, Number.NaN)).toBeNull();
    const { summary, chunks } = run("M83\nG1 Z0.2 F1200\nG1 X10 Y0\nG3 X0 Y30 I-10 J0 E1\nG5 X20 Y20 I1 J1 P1 Q1 E1\nG18\nG2 X0 Z10 I1 K0 E1\nG17\nG3 X-10 Y30 I-10 J0 E1\n");
    const codes = summary.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["arc_invalid", "bezier_skipped", "arc_plane"]));
    // Only the valid G3 at the end is drawn (as many small segments).
    expect(segs(chunks, "extrude").length).toBeGreaterThan(10);
  });
});

describe("layers", () => {
  it("uses slicer comments (Cura ;LAYER:n), with variable heights", () => {
    const g = [";LAYER:0", "M83", "G1 Z0.2 F600", "G1 X10 E1", ";LAYER:1", "G1 Z0.32", "G1 X0 E1", ";LAYER:2", "G1 Z0.4", "G1 X10 E1"].join("\n");
    const { layers, summary } = run(g);
    expect(summary.layers).toBe(3);
    expect(summary.layerSource).toBe("comment");
    expect(layers.map((l) => l.z)).toEqual([0.2, 0.32, 0.4]);
    expect(layers.map((l) => l.height)).toEqual([0.2, 0.12, 0.08]);
  });

  it("infers layers from extrusion height when there are no comments; Z-hops don't count", () => {
    const g = ["M83", "G1 Z0.2 F600", "G1 X10 E1", "G1 Z0.6", "G1 X20", "G1 Z0.2", "G1 X30 E1", "G1 Z0.4", "G1 X40 E1", "G1 Z0.8", "G1 X50", "G1 Z0.4", "G1 X60 E1"].join("\n");
    const { layers, summary } = run(g);
    expect(summary.layers).toBe(2);
    expect(summary.layerSource).toBe("inferred");
    expect(layers.every((l) => l.source === "inferred")).toBe(true);
    expect(summary.warnings.map((w) => w.code)).toContain("inferred_layers");
  });

  it("sequential printing: a drop in Z starts a new layer in print order", () => {
    // Object A printed to 5 mm, then the head moves away and object B starts at the bed.
    const g = ["M83", "G1 Z0.2 F600", "G1 X10 E1", "G1 Z5", "G1 X0 E1", "G1 Z30", "G1 X50", "G1 Z0.2", "G1 X60 E1"].join("\n");
    const { layers } = run(g);
    expect(layers.map((l) => l.z)).toEqual([0.2, 5, 0.2]);
  });

  it("spiral (vase) toolpaths without comments become height bands", () => {
    const lines = ["M83", "G1 Z0.2 F1200"];
    let z = 0.2;
    for (let i = 0; i < 2000; i++) {
      z += 0.002;
      const a = (i / 100) * 2 * Math.PI;
      lines.push(`G1 X${(50 + 10 * Math.cos(a)).toFixed(3)} Y${(50 + 10 * Math.sin(a)).toFixed(3)} Z${z.toFixed(4)} E0.02`);
    }
    const { summary, layers } = analyzeWithToolpath(lines.join("\n"), { extrude: 1e6, travel: 1e6, chunk: 65536 });
    expect(summary.spiral).toBe(true);
    expect(layers.some((l) => l.source === "height-band")).toBe(true);
    // ~4 mm of climb in 0.2 mm bands ≈ 20, not 2000 one-segment "layers".
    expect(summary.layers).toBeLessThan(40);
  });

  it("extrusion before the first layer comment is the start-up block with its own bounds", () => {
    const g = ["M83", "G1 Z0.3 F1500", "G1 X2 Y20", "G1 X2 Y200 E15", ";LAYER_CHANGE", ";Z:0.2", ";TYPE:External perimeter", "G1 Z0.2", "G1 X100 Y100", "G1 X120 Y100 E1"].join("\n");
    const { layers, summary } = run(g);
    expect(layers[0].kind).toBe("startup");
    expect(layers[1]).toMatchObject({ kind: "layer", number: 1 });
    expect(summary.layers).toBe(1);
    expect(summary.bounds.startup).toMatchObject({ minX: 2, minY: 20, maxY: 200 });
    expect(summary.bounds.model).toMatchObject({ minX: 100, maxX: 120 });
  });
});

describe("features", () => {
  it("maps slicer labels and never guesses", () => {
    const cases: [string, string][] = [
      ["External perimeter", "outer_wall"], ["Perimeter", "inner_wall"], ["Overhang perimeter", "overhang_wall"],
      ["Internal infill", "sparse_infill"], ["Solid infill", "solid_infill"], ["Top solid infill", "top_surface"],
      ["Bridge infill", "bridge"], ["Skirt/Brim", "skirt_brim"], ["Support material", "support"],
      ["Support material interface", "support_interface"], ["Custom", "purge"], ["Wipe tower", "wipe_tower"],
      ["Outer wall", "outer_wall"], ["Inner wall", "inner_wall"], ["Sparse infill", "sparse_infill"], ["Internal solid infill", "solid_infill"],
      ["Top surface", "top_surface"], ["Bottom surface", "bottom_surface"], ["Brim", "brim"], ["Skirt", "skirt"], ["Prime tower", "wipe_tower"],
      ["WALL-OUTER", "outer_wall"], ["WALL-INNER", "inner_wall"], ["FILL", "sparse_infill"], ["SKIN", "skin"], ["SUPPORT", "support"],
      ["SUPPORT-INTERFACE", "support_interface"], ["SKIRT", "skirt_brim"], ["PRIME-TOWER", "wipe_tower"],
      ["Something new", "unknown"],
    ];
    for (const [label, key] of cases) expect(FEATURES[classifyFeature(label)].key, label).toBe(key);
  });

  it("files without feature comments are entirely unlabelled; Cura negative layers are raft", () => {
    const none = run("M83\nG1 Z0.2 F600\nG1 X10 E1\n");
    expect(none.summary.featureMm[FEATURE.unknown]).toBeCloseTo(1, 6);
    const raft = run([";LAYER:-1", ";TYPE:SUPPORT", "M83", "G1 Z0.3 F600", "G1 X10 E1", ";LAYER:0", ";TYPE:WALL-OUTER", "G1 Z0.5", "G1 X0 E1"].join("\n"));
    expect(raft.summary.featureMm[FEATURE.raft]).toBeCloseTo(1, 6);
    expect(raft.summary.featureMm[FEATURE.outer_wall]).toBeCloseTo(1, 6);
  });
});

describe("printer bounds", () => {
  it("reports a model past the bed separately from a start-up purge line", () => {
    const issues = checkBounds(SOVOL_SV06, {
      model: { minX: 150, minY: 10, maxX: 224, maxY: 50, maxZ: 20 },
      startup: { minX: -2, minY: 20, maxX: 2, maxY: 200, maxZ: 0.3 },
    });
    expect(issues.map((i) => `${i.scope}:${i.axis}:${i.side}`)).toEqual(["model:X:max", "startup:X:min"]);
    expect(issues[0].message).toMatch(/4\.0 mm past the right edge/);
    expect(checkBounds(SOVOL_SV06, { model: { minX: 0, minY: 0, maxX: 220, maxY: 220, maxZ: 250 } })).toEqual([]);
    expect(checkBounds({ ...SOVOL_SV06, origin: "center" }, { model: { minX: -100, minY: -100, maxX: 100, maxY: 100, maxZ: 10 } })).toEqual([]);
    expect(checkBounds(SOVOL_SV06, { model: { minX: 0, minY: 0, maxX: 10, maxY: 10, maxZ: 260 } })[0].axis).toBe("Z");
  });
});

describe("chunks, budget and playback", () => {
  const grid = (layers: number, perLayer: number) => {
    const out = ["M83", "G1 F1800"];
    for (let l = 0; l < layers; l++) {
      out.push(";LAYER_CHANGE", `G1 Z${(0.2 * (l + 1)).toFixed(2)}`);
      for (let i = 0; i < perLayer; i++) out.push(`G1 X${i % 2 ? 0 : 10} Y${i} E0.4`);
    }
    return out.join("\n");
  };

  it("splits geometry into transferable chunks with one shared, contiguous sequence", () => {
    const { chunks, summary } = run(grid(5, 20), { chunk: 16 });
    expect(chunks.filter((c) => c.kind === "extrude").length).toBeGreaterThan(5);
    const all = chunks.flatMap((c) => Array.from(c.seq.slice(0, c.count))).sort((a, b) => a - b);
    expect(all).toEqual(Array.from({ length: all.length }, (_, i) => i));
    expect(summary.extrudeSegments).toBe(100);
    for (const c of chunks) expect(c.pos.length).toBe(c.count * 6); // tight, no unused capacity
  });

  it("samples layers when a file is expected to exceed the budget, and truncates at a layer boundary", () => {
    const text = grid(40, 50);
    const sampled = analyzeWithToolpath(text, { extrude: 200, travel: 200, chunk: 64 });
    // fileBytes/34 is well above 1.5 × 200 → every Nth layer.
    expect(sampled.summary.sampledEvery).toBeGreaterThan(1);
    expect(sampled.layers.filter((l) => l.drawn > 0).length).toBeLessThan(40);
    expect(sampled.summary.layers).toBe(40); // statistics still cover every layer
    expect(sampled.summary.featureMm.reduce((a, b) => a + b, 0)).toBeCloseTo(40 * 50 * 0.4, 3);
    const tiny = analyzeWithToolpath(text, { extrude: 120, travel: 120, chunk: 64 }, 1 << 30);
    expect(tiny.summary.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["sampled"]));
    expect(tiny.summary.extrudeSegments).toBeLessThanOrEqual(Math.ceil(120 * 1.15) + 50);
  });

  it("raises sampling mid-file when the real segment rate beats the size estimate, instead of cutting off the top", () => {
    const text = grid(200, 30); // ~6,000 segments in a file whose size suggests ~4,000
    expect(text.length / 34).toBeLessThan(3000 * 1.5); // so no sampling up front
    const r = analyzeWithToolpath(text, { extrude: 3000, travel: 3000, chunk: 256 }, 4096);
    expect(r.summary.truncatedAfterLayer).toBeNull();
    expect(r.summary.sampledEvery).toBeGreaterThan(1);
    expect(r.summary.sampledFromLayer).toBeGreaterThan(1);
    const drawn = r.layers.filter((l) => l.drawn > 0);
    expect(drawn.at(-1)!.number).toBeGreaterThan(190); // the top is still represented
    expect(drawn[0].number).toBe(1);
    expect(r.chunks.filter((c) => c.kind === "extrude").reduce((n, c) => n + c.count, 0)).toBeLessThanOrEqual(3000);
    const w = r.summary.warnings.find((x) => x.code === "sampled")!;
    expect(w.message).toMatch(/from layer \d+ up/);
    expect(r.summary.layers).toBe(200);
  });

  it("finds the nozzle and layer for a sequence number or time", () => {
    const { chunks, layers } = run(grid(3, 4), { chunk: 3 });
    const idx = new PlaybackIndex();
    chunks.forEach((c) => idx.add(c));
    expect(idx.total).toBe(chunks.reduce((s, c) => s + c.count, 0));
    expect(idx.nozzleAtSeq(0)).toEqual([10, 0, 0.2].map((v) => Math.fround(v)));
    expect(layerAtSeq(layers, idx.total - 1)?.number).toBe(3);
    expect(layerAtTime(layers, 0)?.index).toBe(0);
    const mid = idx.nozzleAtTime(idx.duration / 2)!;
    expect(mid).not.toBeNull();
    expect(mid[2]).toBeGreaterThan(0.2 - 1e-6);
  });
});

describe("genuine PrusaSlicer exports", () => {
  const dir = "tests/fixtures/gcode/real/prusaslicer/";
  const files = readdirSync(dir).filter((f) => f.endsWith(".gcode.gz"));
  it.each(files)("%s: layers match the slicer, totals reconcile, accounting unchanged", (f) => {
    const text = gunzipSync(readFileSync(dir + f)).toString("utf8");
    const { analysis, summary, layers } = analyzeWithToolpath(text);
    expect(summary.layers).toBe(analysis.layerCount);
    expect(summary.layerSource).toBe("comment");
    // Deposited + stationary priming − net ≈ retracted-and-not-restored filament (small).
    const deposited = summary.featureMm.reduce((a, b) => a + b, 0);
    expect(Math.abs(deposited - summary.netMm)).toBeLessThan(Math.max(2, summary.netMm * 0.01));
    expect(layers.filter((l) => l.kind === "startup")).toHaveLength(1);
    // Attaching the geometry observer must not change the accounting analysis at all.
    const plain = analyzeText(text);
    expect(analysis).toEqual(plain);
  });
});

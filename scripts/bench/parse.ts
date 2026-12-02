/**
 * Category A — CPU parsing and geometry generation, no WebGL. Runs the exact job the Studio
 * worker runs (src/lib/toolpath/job.ts) in Node over a file stream. Each case runs in its
 * own process (clean memory):
 *
 *   node --expose-gc --import tsx scripts/bench/parse.ts            # all cases, JSON lines
 *   node --expose-gc --import tsx scripts/bench/parse.ts one <file> <budget> [cancelAt]
 *
 * Geometry chunks are counted and then dropped, as they are when the worker transfers them
 * to the page; "geometry MB" is what the page then holds (and uploads to the GPU).
 */
import { execFileSync } from "node:child_process";
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { GcodeAnalyzer } from "@/lib/gcode/analyzer";
import { DEFAULT_BUDGET } from "@/lib/toolpath";
import { classifyFeature } from "@/lib/toolpath/features";
import { runToolpathJob } from "@/lib/toolpath/job";
import type { GeometryBudget, SegmentChunk } from "@/lib/toolpath/types";
import { synth } from "./synth.mjs";

const BUDGETS: Record<string, GeometryBudget> = {
  desktop: DEFAULT_BUDGET, // what Chrome on an 8 GB+ machine gets (src/studio/budget.ts)
  phone: { extrude: 1_000_000, travel: 500_000, chunk: 65_536 },
};
const gc = () => (globalThis as { gc?: () => void }).gc?.();
const mb = (b: number) => Math.round((b / 1048576) * 10) / 10;

function source(path: string) {
  const it = createReadStream(path, { highWaterMark: Number(process.env.BENCH_SLICE ?? 1 << 20) })[Symbol.asyncIterator]();
  return {
    size: statSync(path).size,
    read: async () => {
      const r = await it.next();
      return r.done ? null : new Uint8Array(r.value as Buffer);
    },
    cancel: async () => void (await it.return?.()),
  };
}

async function one(path: string, budgetName: string, cancelAt?: number) {
  const budget = BUDGETS[budgetName];
  gc();
  const base = process.memoryUsage();
  let peakHeap = base.heapUsed, peakAb = base.arrayBuffers, peakRss = base.rss;
  const sample = () => {
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakAb = Math.max(peakAb, m.arrayBuffers);
    peakRss = Math.max(peakRss, m.rss);
  };
  const timer = setInterval(sample, 20);
  let geometryBytes = 0, extrude = 0, travel = 0, chunks = 0;
  let cancel = false, cancelSetAt = 0;
  const size = statSync(path).size;
  const types: string[] = [];
  const res = await runToolpathJob(source(path), { budget, profile: true }, {
    onChunk: (c: SegmentChunk) => {
      chunks++;
      if (c.kind === "travel") travel += c.count; else extrude += c.count;
      for (const a of [c.pos, c.feature, c.speed, c.flow, c.layer, c.seq, c.t0, c.t1]) geometryBytes += a.byteLength;
      sample();
    },
    onLayers: () => {},
    onProgress: (bytes) => {
      sample();
      if (cancelAt !== undefined && !cancel && bytes / size >= cancelAt) {
        cancel = true;
        cancelSetAt = performance.now();
      }
    },
    cancelled: () => cancel,
  });
  clearInterval(timer);
  sample();
  if (res.cancelled) return { file: path, budget: budgetName, cancelled: true, cancelMs: +(performance.now() - cancelSetAt).toFixed(1) };

  // Feature classification in isolation: every ;TYPE:/;FEATURE: label in the file, classified again.
  const text = size < 300 * 1048576 ? readFileSync(path, "utf8") : "";
  for (const m of text.matchAll(/^;(?:TYPE|FEATURE):(.*)$/gm)) types.push(m[1]);
  let t = performance.now();
  for (const l of types) classifyFeature(l);
  const classifyMs = performance.now() - t;
  // Accounting parse alone (no observer, no hash) for comparison.
  gc();
  t = performance.now();
  const a = new GcodeAnalyzer();
  const src = source(path);
  const dec = new TextDecoder();
  for (let v = await src.read(); v; v = await src.read()) a.push(dec.decode(v, { stream: true }));
  a.finish();
  const analysisOnlyMs = performance.now() - t;

  const { timings, summary } = res;
  return {
    file: path.split("/").pop(), fileMb: mb(size), budget: budgetName,
    firstChunkMs: timings.firstChunkMs === null ? null : Math.round(timings.firstChunkMs),
    totalMs: Math.round(timings.totalMs), mbPerS: +(size / 1048576 / (timings.totalMs / 1000)).toFixed(1),
    analysisOnlyMs: Math.round(analysisOnlyMs), hashMs: Math.round(timings.hashMs ?? 0),
    commentMs: Math.round(timings.commentMs ?? 0), finishMs: Math.round(timings.finishMs),
    typeLabels: types.length, classifyMs: +classifyMs.toFixed(1),
    moves: summary.moves, extrudeSegments: summary.extrudeSegments, travelSegments: summary.travelSegments,
    extrudeDrawn: extrude, travelDrawn: travel, chunks,
    sampledEvery: summary.sampledEvery, truncatedAfterLayer: summary.truncatedAfterLayer,
    layers: summary.layers, geometryMb: mb(geometryBytes),
    peakHeapMb: mb(peakHeap - base.heapUsed), peakArrayBuffersMb: mb(peakAb - base.arrayBuffers), peakRssMb: mb(peakRss),
  };
}

async function main() {
  const [mode, file, budget, cancelAt] = process.argv.slice(2);
  if (mode === "one") {
    console.log(JSON.stringify(await one(file, budget, cancelAt ? Number(cancelAt) : undefined)));
    return;
  }
  const cases: [string, string][] = [];
  const realDir = "tests/fixtures/gcode/real/prusaslicer";
  for (const f of readdirSync(realDir).filter((f) => f.endsWith(".gcode.gz"))) {
    const out = join(tmpdir(), f.replace(/\.gz$/, ""));
    writeFileSync(out, gunzipSync(readFileSync(join(realDir, f))));
    cases.push([out, "desktop"]);
  }
  for (const size of [5, 25, 50, 100, 200]) {
    const p = await synth(size);
    cases.push([p, "desktop"]);
    if (size >= 50) cases.push([p, "phone"]);
  }
  const run = (args: string[]) =>
    execFileSync(process.execPath, ["--expose-gc", "--max-old-space-size=4096", "--import", "tsx", "scripts/bench/parse.ts", "one", ...args], { encoding: "utf8", maxBuffer: 1 << 20 }).trim();
  for (const [p, b] of cases) console.log(run([p, b]));
  for (const size of [25, 100, 200]) console.log(run([await synth(size), "desktop", "0.3"]));
}
main();

/**
 * Prepare-mode CPU benchmark (docs/PREPARE_BENCHMARKS.md): model import (parse, hash, weld,
 * analysis, display decimation) and click-picking cost, in Node, on synthetic closed meshes.
 * Runs exactly the code the mesh worker runs (src/lib/mesh/import.ts). Each case in its own
 * process so memory figures are clean:
 *
 *   node --expose-gc --import tsx scripts/bench/mesh.ts            # all cases, JSON lines
 *   node --expose-gc --import tsx scripts/bench/mesh.ts one <triangles> <budget>
 */
import { execFileSync } from "node:child_process";
import * as THREE from "three";
import { importModel, type MeshBudget } from "@/lib/mesh/import";
import { writeBinaryStl } from "@/lib/mesh/stl";

// Display/max budgets from src/studio/prepare/budget.ts (desktop with unknown memory; phone).
const BUDGETS: Record<string, MeshBudget> = {
  desktop: { displayTriangles: 3_000_000, maxTriangles: 12_000_000, maxFileBytes: 600 * 1048576 },
  phone: { displayTriangles: 750_000, maxTriangles: 3_000_000, maxFileBytes: 200 * 1048576 },
};
const gc = () => (globalThis as { gc?: () => void }).gc?.();
const mb = (b: number) => Math.round((b / 1048576) * 10) / 10;

/** Closed torus (100 mm across) with about `target` triangles; shared corners are bit-identical. */
function torus(target: number): Float32Array {
  const u = Math.max(8, Math.round(Math.sqrt(target)));
  const v = Math.max(4, Math.round(target / (2 * u)));
  const R = 35, r = 15;
  const P = (i: number, j: number) => {
    const a = ((i % u) / u) * Math.PI * 2, b = ((j % v) / v) * Math.PI * 2;
    return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r * Math.sin(b)];
  };
  const out = new Float32Array(u * v * 2 * 9);
  let k = 0;
  for (let i = 0; i < u; i++) {
    for (let j = 0; j < v; j++) {
      const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
      for (const p of [a, b, c, a, c, d]) { out[k++] = p[0]; out[k++] = p[1]; out[k++] = p[2]; }
    }
  }
  return out;
}

function one(triangles: number, budgetName: string) {
  const stl = writeBinaryStl(torus(triangles));
  gc();
  const heap0 = process.memoryUsage();
  // onPhase announces the start of each phase; a phase lasts until the next one starts.
  const starts: [string, number][] = [];
  const r = importModel(stl, "bench.stl", BUDGETS[budgetName], (p) => starts.push([p, performance.now()]));
  const end = performance.now();
  const phases = Object.fromEntries(starts.map(([p, t], i) => [p, Math.round((starts[i + 1]?.[1] ?? end) - t)]));
  const part = r.parts[0];
  gc();
  const heap1 = process.memoryUsage();
  // Click picking: one ray against what is drawn (the display copy when there is one), as the renderer does.
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(part.preview ?? part.positions, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  const times: number[] = [];
  let hits = 0;
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2;
    ray.set(new THREE.Vector3(200 * Math.cos(ang), 200 * Math.sin(ang), 5), new THREE.Vector3(-Math.cos(ang), -Math.sin(ang), 0));
    const t = performance.now();
    if (ray.intersectObject(mesh, false).length) hits++;
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const a = part.analysis;
  return {
    triangles: a.triangles,
    budget: budgetName,
    fileMB: mb(stl.byteLength),
    parseMs: Math.round(r.timings.parseMs),
    analysisMs: Math.round(r.timings.analysisMs),
    totalMs: Math.round(r.timings.totalMs),
    MBps: +(stl.byteLength / 1048576 / (r.timings.totalMs / 1000)).toFixed(1),
    phases,
    closed: a.closed,
    displayTriangles: part.preview ? part.preview.length / 9 : a.triangles,
    simplified: !!part.preview,
    // Retained by the result: full positions + preview + hull (+ the STL bytes still referenced here).
    retainedMB: mb(part.positions.byteLength + (part.preview?.byteLength ?? 0) + part.hull.byteLength),
    heapDeltaMB: mb(heap1.heapUsed + heap1.arrayBuffers - heap0.heapUsed - heap0.arrayBuffers),
    rssMB: mb(heap1.rss),
    pickMedianMs: +times[10].toFixed(2),
    pickMaxMs: +times[19].toFixed(2),
    pickHits: hits,
  };
}

if (process.argv[2] === "one") {
  console.log(JSON.stringify(one(Number(process.argv[3]), process.argv[4] ?? "desktop")));
} else {
  const cases: [number, string][] = [
    [100_000, "desktop"], [500_000, "desktop"], [1_000_000, "desktop"], [2_000_000, "desktop"], [5_000_000, "desktop"],
    [1_000_000, "phone"], [2_000_000, "phone"],
  ];
  for (const [t, b] of cases) {
    const out = execFileSync(process.execPath, ["--expose-gc", "--no-deprecation", "--max-old-space-size=8192", "--import", "tsx", __filename, "one", String(t), b], { encoding: "utf8" });
    process.stdout.write(out);
  }
}

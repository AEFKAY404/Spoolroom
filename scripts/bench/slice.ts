/**
 * Slicing benchmark (docs/SLICER_BENCHMARKS.md): the real OrcaWasm engine through OrcaHost —
 * the code the browser worker runs — in Node, one process per case for clean memory figures.
 *
 *   node --import tsx scripts/bench/slice.ts                 # all cases, JSON lines
 *   node --import tsx scripts/bench/slice.ts one <case>
 *
 * Needs `npm run engine:fetch`. RSS includes the engine's WASM heap and its thread pool.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeText } from "@/lib/gcode/analyzer";
import { importModel } from "@/lib/mesh/import";
import { writeBinaryStl } from "@/lib/mesh/stl";
import type { MeshAsset } from "@/lib/mesh/types";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { engineHost, model, onPlate, request } from "../../tests/engine/engine";

const mb = (b: number) => Math.round((b / 1048576) * 10) / 10;

function torus(target: number): MeshAsset {
  const u = Math.max(8, Math.round(Math.sqrt(target))), v = Math.max(4, Math.round(target / (2 * u)));
  const R = 35, r = 15;
  const P = (i: number, j: number) => {
    const a = ((i % u) / u) * Math.PI * 2, b = ((j % v) / v) * Math.PI * 2;
    return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r * Math.sin(b)];
  };
  const out = new Float32Array(u * v * 18);
  let k = 0;
  for (let i = 0; i < u; i++) for (let j = 0; j < v; j++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
    for (const p of [a, b, c, a, c, d]) { out[k++] = p[0]; out[k++] = p[1]; out[k++] = p[2]; }
  }
  const r2 = importModel(writeBinaryStl(out), "torus.stl", { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 2e9 });
  return { id: `torus-${target}`, fileName: "torus.stl", sha256: r2.sha256, ...r2.parts[0] } as MeshAsset;
}

const CASES: Record<string, () => { objects: ReturnType<typeof onPlate>[]; over: Partial<PrintSettings>; label: string }> = {
  cube: () => ({ label: "20 mm cube, Standard", objects: [onPlate(model("cube20-binary.stl"), 110, 110)], over: {} }),
  "cube-fine": () => ({ label: "20 mm cube, Fine (0.12 mm)", objects: [onPlate(model("cube20-binary.stl"), 110, 110)], over: { layerHeight: 0.12, firstLayerHeight: 0.2, topLayers: 7, bottomLayers: 6 } }),
  "tee-supports": () => ({ label: "Overhang tee, normal supports", objects: [onPlate(model("tee_overhang.stl"), 110, 110)], over: { supportEnabled: true } }),
  "tee-tree": () => ({ label: "Overhang tee, tree supports", objects: [onPlate(model("tee_overhang.stl"), 110, 110)], over: { supportEnabled: true, supportType: "tree" } }),
  plate: () => ({
    label: "Plate: cube + cylinder + tee + plate",
    objects: [onPlate(model("cube20-binary.stl"), 50, 50, {}, "a"), onPlate(model("cylinder30x40.stl"), 160, 60, {}, "b"), onPlate(model("tee_overhang.stl"), 60, 160, {}, "c"), onPlate(model("plate_60x40x3.stl"), 160, 160, {}, "d")],
    over: {},
  }),
  "torus-100k": () => ({ label: "Torus 100k triangles (100 × 100 × 30 mm)", objects: [onPlate(torus(100_000), 110, 110)], over: {} }),
  "torus-500k": () => ({ label: "Torus 500k triangles", objects: [onPlate(torus(500_000), 110, 110)], over: {} }),
};

async function one(name: string) {
  const c = CASES[name]();
  const rss0 = process.memoryUsage().rss;
  const t0 = performance.now();
  const host = await engineHost();
  const initMs = performance.now() - t0;
  const rssInit = process.memoryUsage().rss;
  let peak = rssInit;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
  const r = await host.slice(request(c.objects, c.over));
  clearInterval(timer);
  const text = new TextDecoder().decode(r.gcode);
  const a0 = performance.now();
  const a = analyzeText(text);
  const analyzeMs = performance.now() - a0;
  const v = validateGeneratedGcode(text, SV06_SLICING, { ...defaultSettings(), ...c.over });
  writeFileSync(join(tmpdir(), `bench-${name}.gcode`), text);
  console.log(JSON.stringify({
    case: name, label: c.label, triangles: c.objects.reduce((n, o) => n + o.triangleCount, 0),
    initMs: Math.round(initMs), sliceMs: Math.round(r.timings.sliceMs), totalMs: Math.round(r.timings.totalMs), analyzeMs: Math.round(analyzeMs),
    gcodeMB: mb(r.gcode.byteLength), layers: a.layerCount, filamentM: +((a.filamentLengthMm ?? 0) / 1000).toFixed(2), timeMin: Math.round((a.durationS ?? 0) / 60),
    engineFilamentM: +((r.engineReported.filamentLengthMm ?? 0) / 1000).toFixed(2), checksFailed: v.checks.filter((x) => x.status === "fail").map((x) => x.id),
    rssBeforeMB: mb(rss0), rssAfterInitMB: mb(rssInit), rssPeakMB: mb(peak), stages: r.stages.length,
  }));
  process.exit(0);
}

if (process.argv[2] === "one") void one(process.argv[3]);
else for (const name of Object.keys(CASES)) process.stdout.write(execFileSync(process.execPath, ["--import", "tsx", __filename, "one", name], { encoding: "utf8" }));

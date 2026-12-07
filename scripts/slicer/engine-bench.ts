/**
 * Engine benchmark (v2.6): one engine build per run, so memory is measured in a fresh process.
 *
 *   ENGINE_DIR=<dir> npx tsx scripts/slicer/engine-bench.ts [label]
 *
 * Reports download size, start-up time, and per case the slice time (median of 3) and the
 * process's resident memory afterwards (WebAssembly memory only grows, so it tracks the peak). Cases: a cube,
 * the overhang fixture with supports, 12 objects, a large model, and — on engines with the model
 * contract — the same large model with every triangle painted (support + seam).
 */
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { Matrix4 } from "three";
import { box, sphere } from "../../src/lib/mesh/primitives";
import { importModel } from "../../src/lib/mesh/import";
import { SLICING_CONTRACT_VERSION, type SliceObject } from "../../src/lib/slicing/contract";
import { OrcaHost, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "../../src/lib/slicing/settings/presets";

const dir = resolve(process.env.ENGINE_DIR ?? join(process.cwd(), "public", ORCAWASM.basePath));
const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z).toArray();
const obj = (id: string, p: Float32Array, m: number[], extra: Partial<SliceObject> = {}): SliceObject => ({ id, name: id, assetId: `${id}-a`, positions: p, triangleCount: p.length / 9, sourceSha256: id, matrix: m, ...extra });

async function main() {
  const js = join(dir, "slicer-mt.js");
  const wasm = readFileSync(join(dir, "slicer-mt.wasm"));
  const profiles = JSON.parse(readFileSync(join(dir, "profiles.json"), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const t0 = performance.now();
  const host = await OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} }, profiles, "node", { previousEngine: true });
  const initMs = performance.now() - t0;
  const engine = (await artifact.createEngine({ runtime: { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} } })) as { capabilities?: { features?: Record<string, string> } };
  const contract = engine.capabilities?.features?.["spoolroom.model.v1"] === "supported";
  const printer = SV06_SLICING as SlicingPrinterProfile;
  const tee = importModel(new Uint8Array(readFileSync("tests/fixtures/models/tee_overhang.stl")), "tee.stl", { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0];
  const big = sphere(40, 256, 512); // ~260k triangles
  const cases: [string, SliceObject[], Record<string, unknown>][] = [
    ["cube 20 mm", [obj("c", box(20, 20, 20), at(110, 110, 10))], {}],
    ["overhang + supports", [obj("t", tee.positions, at(110 - (tee.analysis.bounds.min[0] + tee.analysis.bounds.max[0]) / 2, 110 - (tee.analysis.bounds.min[1] + tee.analysis.bounds.max[1]) / 2, -tee.analysis.bounds.min[2]))], { supportEnabled: true }],
    ["12 objects", Array.from({ length: 12 }, (_, i) => obj(`o${i}`, box(15, 15, 15), at(40 + (i % 4) * 45, 50 + Math.floor(i / 4) * 55, 7.5))), {}],
    ["sphere 260k triangles", [obj("s", big, at(110, 110, 40))], {}],
  ];
  if (contract) {
    const n = big.length / 9;
    const paint = { support: new Uint8Array(n).map((_, i) => (i % 3 === 0 ? 2 : 0)), seam: new Uint8Array(n).map((_, i) => (i % 5 === 0 ? 1 : 0)) };
    cases.push(["sphere 260k, painted", [obj("s", big, at(110, 110, 40), { paint })], {}]);
  }
  const rows: string[] = [];
  for (const [name, objects, s] of cases) {
    const ms: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      await host.slice({ contractVersion: SLICING_CONTRACT_VERSION, printer, settings: { ...defaultSettings("PLA"), ...s }, objects });
      ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    rows.push(`| ${name} | ${(ms[1] / 1000).toFixed(2)} s | ${Math.round(process.memoryUsage().rss / 1048576)} MB |`);
  }
  console.log(`## ${process.argv[2] ?? dir}\n\ndownload ${((statSync(js).size + wasm.length) / 1048576).toFixed(2)} MB (wasm ${wasm.length.toLocaleString("en")} B) · start-up ${Math.round(initMs)} ms · model contract ${contract ? "yes" : "no"}\n\n| Case | Slice (median of 3) | Process RSS after |\n|---|---|---|\n${rows.join("\n")}`);
  await host.dispose();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

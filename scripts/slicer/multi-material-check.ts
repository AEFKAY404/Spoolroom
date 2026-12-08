/**
 * v2.7.2 automatic multi-material through the app's own slicing path (request checks → OrcaHost →
 * engine → G-code → multi-tool validator → per-material use), on a qualified two-extruder printer
 * (Volumic EXO42 IDRE): per-object, per-part and painted materials, purge comparison on the real
 * engine, tower placement refusals, and refusals for unqualified printers.
 *
 *   npx tsx scripts/slicer/multi-material-check.ts
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Matrix4 } from "three";
import { box } from "../../src/lib/mesh/primitives";
import { SLICING_CONTRACT_VERSION, validateSliceRequest, type SliceObject, type SliceRequest } from "../../src/lib/slicing/contract";
import { OrcaHost, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { validateGeneratedGcode } from "../../src/lib/slicing/gcode-validate";
import { DEFAULT_PURGE, materialUse, type MaterialSlot, type PurgeSettings } from "../../src/lib/slicing/multi-material";
import { printableArea } from "../../src/lib/printers/profile";
import { file as catalogFile, printerFor } from "../profiles/harness";
import type { ImportResult } from "../profiles/import";
import { displayNames } from "../profiles/lib/naming";

const dir = join(process.cwd(), "public", ORCAWASM.basePath);
const obj = (id: string, p: Float32Array, x: number, y: number, z: number, extra: Partial<SliceObject> = {}): SliceObject => ({ id, name: id, assetId: `${id}-a`, positions: p, triangleCount: p.length / 9, sourceSha256: id, matrix: new Matrix4().makeTranslation(x, y, z).toArray(), ...extra });

async function main() {
  const js = join(dir, "slicer-mt.js"), wasm = readFileSync(join(dir, "slicer-mt.wasm"));
  const profiles = JSON.parse(readFileSync(join(dir, "profiles.json"), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const host = await OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} }, profiles, "node");
  host.useCatalog(async (s) => catalogFile(s));
  const caps = host.capabilities();
  let failed = 0;
  const check = (name: string, ok: boolean, detail: string) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`); };

  const imp = JSON.parse(readFileSync("profiles/catalog/import.json", "utf8")) as ImportResult;
  const names = displayNames(imp.variants);
  // Qualification comes from the harness's multi-material scenarios (as the published catalog does).
  const results = (JSON.parse(readFileSync("profiles/catalog/harness-6.json", "utf8")) as { results: { variant: string; scenario: string; ok: boolean }[] }).results;
  const qualified = (id: string) => ["mm-two", "mm-painted"].every((s) => results.some((r) => r.variant === id && r.scenario === s && r.ok));
  const v = imp.variants.find((x) => x.id === "exo42-idre-0.4-nozzle")!;
  const found = printerFor(imp, v, "PLA", names);
  const printer = { ...found.printer, multiMaterial: { qualified: qualified(v.id) } };
  const settings = found.base;
  check("EXO42 IDRE: two tool heads, qualified by the harness", printer.tools?.kind === "multi-extruder" && printer.tools.count === 2 && printer.multiMaterial.qualified, JSON.stringify(printer.tools));

  const area = printableArea(printer);
  const cx = (area.minX + area.maxX) / 2, cy = (area.minY + area.maxY) / 2;
  const slots: MaterialSlot[] = [
    { color: "#E5484D", material: "PLA", nozzleTemp: settings.nozzleTemp, nozzleTempFirstLayer: settings.nozzleTempFirstLayer },
    { color: "#2F80ED", material: "PLA", nozzleTemp: settings.nozzleTemp + 10, nozzleTempFirstLayer: settings.nozzleTempFirstLayer + 10 },
  ];
  const temps = { temps: slots.map((s) => ({ first: s.nozzleTempFirstLayer, print: s.nozzleTemp })) };
  const run = async (name: string, objects: SliceObject[], purge: PurgeSettings = DEFAULT_PURGE) => {
    const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects, materials: { slots, purge } };
    const errs = validateSliceRequest(req, caps, { crossOriginIsolated: true }).filter((i) => i.severity === "error");
    if (errs.length) { check(`${name}: request`, false, errs.map((e) => e.message).join("; ")); return null; }
    const r = await host.slice(req);
    const g = new TextDecoder().decode(r.gcode);
    const val = validateGeneratedGcode(g, printer, settings, undefined, undefined, temps);
    const fails = val.checks.filter((c) => c.status === "fail");
    const use = materialUse(g, slots.length);
    check(`${name}: every check passes (per-tool heating, tool ids, per-material temperatures)`, !fails.length, fails.map((f) => `${f.id}: ${f.detail}`).join("; ") || val.checks.filter((c) => ["heating", "tool-changes", "material-temps"].includes(c.id)).map((c) => `${c.id} ${c.status}`).join(", "));
    return { g, use, r };
  };

  // 1. One object per material.
  const two = await run("two objects, one per material", [obj("a", box(20, 20, 20), cx - 20, cy, 10), obj("b", box(20, 20, 20), cx + 20, cy, 10, { slot: 2 })]);
  if (two) {
    if (process.env.DUMP) (await import("node:fs")).writeFileSync(process.env.DUMP, two.g);
    const u = two.use;
    check("both tools print model, the tower purges", u.slots.every((s) => s.modelMm > 100) && u.slots.some((s) => s.towerMm > 0) && u.toolChanges > 10, u.slots.map((s, i) => `T${i}: model ${s.modelMm.toFixed(0)} mm, tower ${s.towerMm.toFixed(0)} mm`).join("; ") + `; ${u.toolChanges} changes`);
    const total = u.slots.reduce((a, s) => a + s.modelMm + s.supportMm + s.towerMm, 0);
    check("per-material use is within the engine's total (start purge excluded)", total <= (two.r.engineReported.filamentLengthMm ?? Infinity) * 1.01 && total > (two.r.engineReported.filamentLengthMm ?? 0) * 0.8, `${total.toFixed(0)} mm parsed, ${two.r.engineReported.filamentLengthMm?.toFixed(0)} mm reported`);
  }
  // 2. A part on the second material.
  await run("a part on material 2", [obj("o", box(24, 24, 20), cx, cy, 10), obj("p", box(10, 10, 10), cx, cy, 15, { role: "part", parentId: "o", slot: 2 })]);
  // 3. Material painting: the top half of a cube's triangles on material 2.
  const cube = box(20, 20, 20);
  const paint = new Uint8Array(cube.length / 9);
  for (let t = 0; t < paint.length; t++) if ((cube[t * 9 + 2] + cube[t * 9 + 5] + cube[t * 9 + 8]) / 3 > 0) paint[t] = 2;
  const painted = await run("painted top on material 2", [obj("c", cube, cx, cy, 10, { paint: { material: paint } })]);
  if (painted) check("painting puts material 2 in the print", painted.use.slots[1].modelMm > 50, `T1 model ${painted.use.slots[1].modelMm.toFixed(0)} mm`);

  // 4. Purge-waste comparison on the real engine (what Lab runs).
  const objs = [obj("a", box(20, 20, 20), cx - 20, cy, 10), obj("b", box(20, 20, 20), cx + 20, cy, 10, { slot: 2 })];
  const rows: string[] = [];
  const tower = (u: ReturnType<typeof materialUse>) => u.slots.reduce((a, s) => a + s.towerMm, 0);
  // Separate tool heads: the purge per change is the prime volume (flush volumes are for changers).
  const lo = await run("prime volume 20 mm³", objs, { ...DEFAULT_PURGE, primeVolume: 20 });
  const hi = await run("printer's prime volume", objs, DEFAULT_PURGE);
  const narrow = await run("tower 20 mm", objs, { ...DEFAULT_PURGE, towerWidth: 20 });
  const infill = await run("purge into infill", objs, { ...DEFAULT_PURGE, flushIntoInfill: true });
  for (const [n, x] of [["printer default", hi], ["20 mm³", lo], ["20 mm tower", narrow], ["into infill", infill]] as const) if (x) rows.push(`${n}: tower ${tower(x.use).toFixed(0)} mm`);
  check("a smaller prime volume measurably reduces purge (real engine)", !!lo && !!hi && tower(lo.use) < tower(hi.use) * 0.95, rows.join("; "));

  // 5. Tower placement: fixed off the bed is refused (engine or validator), never downloaded.
  const offReq: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects: objs, materials: { slots, purge: { ...DEFAULT_PURGE, tower: { placement: "fixed", x: area.maxX + 50, y: area.maxY + 50 } } } };
  let refused = "";
  try {
    const g = new TextDecoder().decode((await host.slice(offReq)).gcode);
    const f = validateGeneratedGcode(g, printer, settings, undefined, undefined, temps).checks.filter((c) => c.status === "fail");
    refused = f.length ? `validator: ${f.map((c) => c.id).join(", ")}` : "";
  } catch (e) { refused = `engine: ${(e as Error).message.slice(0, 120)}`; }
  check("a tower placed off the bed is refused", !!refused, refused || "accepted");

  // 6. Refusals before slicing: unqualified printer, slot beyond the loaded materials, single-extruder printer.
  const unq = validateSliceRequest({ ...offReq, printer: { ...printer, multiMaterial: { qualified: false, reason: "test" } }, materials: { slots, purge: DEFAULT_PURGE } }, caps, { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  check("unqualified printer refused", unq.some((i) => i.code === "materials"), unq.map((i) => i.message).join("; "));
  const over = validateSliceRequest({ ...offReq, objects: [obj("a", box(20, 20, 20), cx, cy, 10, { slot: 3 })], materials: { slots, purge: DEFAULT_PURGE } }, caps, { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  check("material 3 of 2 refused", over.some((i) => i.code === "materials"), over.map((i) => i.message).join("; "));
  const noMat = validateSliceRequest({ contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects: [obj("a", box(20, 20, 20), cx, cy, 10, { slot: 2 })] }, caps, { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  check("a slot without plate materials refused", noMat.some((i) => i.code === "materials"), noMat.map((i) => i.message).join("; "));
  // 7. Without materials the printer slices with its first tool only (unchanged single-material path).
  const plain = new TextDecoder().decode((await host.slice({ contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects: [obj("a", box(20, 20, 20), cx, cy, 10)] })).gcode);
  const pu = materialUse(plain, 2);
  check("single-material slice: no tool changes, nothing on T1", pu.toolChanges === 0 && pu.slots[1].modelMm === 0, `${pu.toolChanges} changes`);
  await host.dispose();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

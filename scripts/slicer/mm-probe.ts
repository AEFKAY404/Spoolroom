/**
 * v2.7 audit probe (docs/V2_7_AUDIT.md): does the shipped engine slice two filaments?
 *
 *   npx tsx scripts/slicer/mm-probe.ts semm|multi     (MM_PROBE_OUT=<dir> also writes the G-code)
 *
 * semm: one nozzle, two filaments (single_extruder_multi_material). multi: two extruders.
 * Two cubes, one per filament (object extruder ids are 1-based; 0 means "the default").
 * Per-filament temperature, flow and retraction need OrcaSlicer's variant index keys
 * (filament_self_index, filament_extruder_variant, filament_map), or the first value is used for all.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { Matrix4 } from "three";
import { box } from "../../src/lib/mesh/primitives";
import { SLICING_CONTRACT_VERSION, type SliceObject, type SliceRequest } from "../../src/lib/slicing/contract";
import { OrcaHost, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { orcaProject } from "../../src/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "../../src/lib/slicing/settings/presets";

const dir = resolve(process.env.ENGINE_DIR ?? join(process.cwd(), "public", ORCAWASM.basePath));
const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z).toArray();
const obj = (id: string, p: Float32Array, m: number[]): SliceObject => ({ id, name: id, assetId: `${id}-a`, positions: p, triangleCount: p.length / 9, sourceSha256: id, matrix: m });

async function main() {
  const js = join(dir, "slicer-mt.js"), wasm = readFileSync(join(dir, "slicer-mt.wasm"));
  const profiles = JSON.parse(readFileSync(join(dir, "profiles.json"), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const rt = { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} };
  const host = await OrcaHost.create(artifact, rt, profiles, "node");
  const engine = await artifact.createEngine({ runtime: rt }) as unknown as { createSession(): Promise<{ applyProfile(f: string, d: string): Promise<void>; setObjects(b: Uint8Array, m: unknown): Promise<void>; slice(o: unknown, x: unknown): Promise<{ plateResults: { assets: { id: string; kind: string }[]; statistics: unknown }[] }>; getAsset(id: string): Promise<string> }> };
  const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer: SV06_SLICING as SlicingPrinterProfile, settings: defaultSettings("PLA"), objects: [obj("a", box(20, 20, 10), at(90, 110, 5)), obj("b", box(20, 20, 10), at(130, 110, 5))] };
  const mode = process.argv[2] ?? "semm";
  const s = await engine.createSession();
  for (const f of await (host as unknown as { fragments(r: SliceRequest): Promise<{ format: string; data: unknown }[]> }).fragments(req)) await s.applyProfile(f.format, new TextEncoder().encode(JSON.stringify(f.data)) as never);
  const two = <T,>(v: T) => [v, v];
  const mm: Record<string, unknown> = {
    filament_type: ["PLA", "PLA"], filament_colour: ["#FF0000", "#0000FF"], filament_diameter: two(1.75), filament_density: two(1.24), filament_cost: [20, 30],
    nozzle_temperature: [230, 240], nozzle_temperature_initial_layer: [215, 225], filament_flow_ratio: two(0.98), filament_max_volumetric_speed: two(15),
    enable_prime_tower: true, filament_self_index: [1, 2], filament_extruder_variant: ["Direct Drive Standard", "Direct Drive Standard"], filament_map: [1, 2], prime_tower_width: 35, flush_volumes_matrix: [0, 200, 200, 0], flush_multiplier: 1, flush_into_infill: false,
  };
  if (mode === "semm") Object.assign(mm, { single_extruder_multi_material: true });
  if (mode === "manual") Object.assign(mm, { single_extruder_multi_material: true, manual_filament_change: true, ...(process.env.MM_EXTRA ? JSON.parse(process.env.MM_EXTRA) : {}) });
  else if (mode === "multi") Object.assign(mm, { single_extruder_multi_material: false, nozzle_diameter: two(0.4), extruder_offset: ["0x0", "0x0"], retraction_length: two(0.8), z_hop: two(0.2), extruder_colour: ["#FF0000", "#0000FF"], printable_area: ["0x0", "220x0", "220x220", "0x220"] });
  await s.applyProfile("orca.native-json", new TextEncoder().encode(JSON.stringify(mm)) as never);
  const { blob, manifest } = orcaProject(req.objects, { settings: req.settings, printer: req.printer });
  (manifest as { objects: { extruderId?: number }[] }).objects[0].extruderId = 1; (manifest as { objects: { extruderId?: number }[] }).objects[1].extruderId = 2;
  if (process.env.MM_PLATE) Object.assign((manifest as { plates: Record<string, unknown>[] }).plates[0], { spoolroom: JSON.parse(process.env.MM_PLATE) });
  await s.setObjects(blob, manifest);
  const r = await s.slice({ schemaVersion: "0.7.0", plateSelection: "all", includeGcode: true, includeStatistics: true }, {});
  const p = r.plateResults[0];
  const raw = await s.getAsset(p.assets.find((a) => a.kind === "gcode")!.id) as unknown; const g = typeof raw === "string" ? raw : new TextDecoder().decode(raw as Uint8Array);
  if (process.env.MM_PROBE_OUT) writeFileSync(join(process.env.MM_PROBE_OUT, `mm-${mode}.gcode`), g);
  const tools = g.split("\n").filter((l) => /^T\d/.test(l));
  console.log(JSON.stringify({ mode, tower: (p.statistics as { spoolroomPrimeTower?: unknown }).spoolroomPrimeTower, stats: p.statistics, toolLines: tools.length, distinct: [...new Set(tools)], wipeTower: (g.match(/;TYPE:Prime tower|;TYPE:Wipe tower/g) ?? []).length, temps: [...new Set(g.match(/^M104 S\d+ T\d/gm) ?? [])].slice(0, 6) }, null, 1));
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });

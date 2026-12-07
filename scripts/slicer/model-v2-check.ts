/**
 * Engine model contract 2 (v2.7, docs/ENGINE_CONTRACT.md): real-engine checks measured from the
 * generated G-code, not from the request.
 *
 *   ENGINE_DIR=<dir with slicer-mt.js/.wasm/profiles.json> npx tsx scripts/slicer/model-v2-check.ts
 *
 * Prime tower placement (small bed, large purge, crowded plate, fixed positions, rotation),
 * material slot per object and per part, material painting, colour changes by height,
 * per-material temperatures, per-slot statistics against parsed extrusion, centre-origin beds,
 * and refusals. Exit code 1 if any check fails.
 */
import { readFileSync } from "node:fs";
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
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

type Session = {
  applyProfile(f: string, d: Uint8Array): Promise<void>;
  setObjects(b: Uint8Array, m: unknown): Promise<void>;
  slice(o: unknown, x: unknown): Promise<{ plateResults: { assets: { id: string; kind: string }[]; statistics: Stats }[] }>;
  getAsset(id: string): Promise<Uint8Array | string>;
  dispose(): Promise<void>;
};
type Stats = { filament: { lengthMmByExtruder: number[]; wipeTowerLengthMmByExtruder: number[] }; spoolroomPrimeTower?: { x: number; y: number; footprint: [number, number][] } };
type Manifest = { plates: Record<string, unknown>[]; objects: Record<string, unknown>[]; meshes: Record<string, unknown>[]; modifierVolumes?: Record<string, unknown>[] };

/** Two filaments with per-slot values, as Studio will send them (variant index keys included). */
function filaments(n: number, temps: number[], extra: Record<string, unknown> = {}) {
  const rep = <T,>(v: T) => Array.from({ length: n }, () => v);
  return {
    filament_type: rep("PLA"), filament_colour: ["#E5484D", "#2F80ED", "#22A55E", "#F5A524"].slice(0, n), filament_diameter: rep(1.75), filament_density: rep(1.24), filament_cost: rep(20),
    nozzle_temperature: temps, nozzle_temperature_initial_layer: temps, filament_flow_ratio: rep(0.98), filament_max_volumetric_speed: rep(15),
    filament_self_index: Array.from({ length: n }, (_, i) => i + 1), filament_extruder_variant: rep("Direct Drive Standard"), filament_map: rep(1),
    flush_volumes_matrix: Array.from({ length: n * n }, (_, i) => (i % (n + 1) === 0 ? 0 : 140)), flush_multiplier: 1,
    enable_prime_tower: true, prime_tower_width: 35, single_extruder_multi_material: true, manual_filament_change: true, ...extra,
  };
}

/** Moves and extrusion per tool/filament (a tool is selected by T<n> or by each M600 in order). */
function parse(g: string) {
  let x = 0, y = 0, z = 0, type = "", tool = 0, m600 = 0;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const eByTool: number[] = [];
  const tower: [number, number][] = [];
  const objects: [number, number][] = [];
  const tLines: string[] = [];
  const m600z: number[] = [];
  const temps = new Set<string>();
  const printed: [number, number][] = [];
  let relative = true;
  for (const line of g.split("\n")) {
    if (line.startsWith(";TYPE:")) { type = line.slice(6).trim(); continue; }
    if (line.startsWith(";Z:")) { z = +line.slice(3); continue; }
    const manual = line.match(/^; MANUAL_TOOL_CHANGE T(\d+)/);
    if (manual) { tool = +manual[1]; continue; }
    if (line.startsWith(";")) continue;
    const cmd = line.split(";")[0].trim();
    if (/^T\d+$/.test(cmd)) { tLines.push(cmd); tool = +cmd.slice(1); continue; }
    if (cmd.startsWith("M600")) { m600++; m600z.push(z); continue; }
    if (cmd === "M82") relative = false;
    if (cmd === "M83") relative = true;
    if (/^M10[49] S\d+/.test(cmd)) temps.add(cmd);
    if (!/^G[0-3]\s/.test(cmd)) continue;
    const v = (k: string) => { const m = cmd.match(new RegExp(` ${k}(-?[\\d.]+)`)); return m ? +m[1] : null; };
    const nx = v("X") ?? x, ny = v("Y") ?? y, e = v("E") ?? 0;
    if (nx !== x || ny !== y) {
      box.x0 = Math.min(box.x0, nx); box.y0 = Math.min(box.y0, ny); box.x1 = Math.max(box.x1, nx); box.y1 = Math.max(box.y1, ny);
      if (relative && e > 0) {
        eByTool[tool] = (eByTool[tool] ?? 0) + e;
        if (type && !/Custom/i.test(type)) printed.push([nx, ny]);
        if (/Prime tower|Wipe tower/.test(type)) tower.push([nx, ny]);
        else if (/wall|infill|Bottom|Top|surface/i.test(type)) objects.push([nx, ny]);
      }
    }
    x = nx; y = ny;
  }
  return { box, eByTool: Array.from(eByTool, (v) => v ?? 0), tower, objects, printed, tLines, m600, m600z, temps };
}
const bbox = (pts: [number, number][]) => pts.reduce((b, [x, y]) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

async function main() {
  const js = join(dir, "slicer-mt.js"), wasm = readFileSync(join(dir, "slicer-mt.wasm"));
  const profiles = JSON.parse(readFileSync(join(dir, "profiles.json"), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const rt = { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} };
  const host = await OrcaHost.create(artifact, rt, profiles, "node");
  const engine = (await artifact.createEngine({ runtime: rt })) as unknown as { createSession(): Promise<Session>; capabilities: { features: Record<string, string> } };
  console.log(`engine features: spoolroom.model.v2=${engine.capabilities.features["spoolroom.model.v2"] ?? "missing"}`);
  const printer = SV06_SLICING as SlicingPrinterProfile;
  const fragments = (req: SliceRequest) => (host as unknown as { fragments(r: SliceRequest): Promise<{ format: string; data: unknown }[]> }).fragments(req);

  async function run(objects: SliceObject[], native: Record<string, unknown>, edit: (m: Manifest) => void = () => {}, settings = {}) {
    const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings: { ...defaultSettings("PLA"), ...settings }, objects };
    const s = await engine.createSession();
    try {
      for (const f of await fragments(req)) await s.applyProfile(f.format, enc(f.data));
      await s.applyProfile("orca.native-json", enc(native));
      const { blob, manifest } = orcaProject(objects, { settings: req.settings, printer });
      edit(manifest as unknown as Manifest);
      await s.setObjects(blob, manifest);
      const r = await s.slice({ schemaVersion: "0.7.0", plateSelection: "all", includeGcode: true, includeStatistics: true }, {});
      const p = r.plateResults[0];
      const raw = await s.getAsset(p.assets.find((a) => a.kind === "gcode")!.id);
      const g = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      return { g, stats: p.statistics, parsed: parse(g) };
    } finally {
      await s.dispose().catch(() => {});
    }
  }
  async function refused(fn: () => Promise<unknown>) {
    try { await fn(); return null; } catch (e) { return (e as Error).message; }
  }
  const results: [string, boolean, string][] = [];
  const check = (name: string, ok: boolean, detail: string) => { results.push([name, ok, detail]); console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`); };
  const inBed = (b: { x0: number; y0: number; x1: number; y1: number }, x0 = 0, y0 = 0, x1 = 220, y1 = 220) => b.x0 >= x0 - 1e-3 && b.y0 >= y0 - 1e-3 && b.x1 <= x1 + 1e-3 && b.y1 <= y1 + 1e-3;
  const fmt = (b: { x0: number; y0: number; x1: number; y1: number }) => `X ${b.x0.toFixed(1)}–${b.x1.toFixed(1)}, Y ${b.y0.toFixed(1)}–${b.y1.toFixed(1)}`;
  const two = [obj("a", box(20, 20, 10), at(90, 110, 5)), obj("b", box(20, 20, 10), at(130, 110, 5))];
  const slots = (m: Manifest) => { m.objects[0].extruderId = 1; m.objects[1].extruderId = 2; };
  const overlaps = (t: ReturnType<typeof bbox>, o: ReturnType<typeof bbox>) => t.x0 < o.x1 && o.x0 < t.x1 && t.y0 < o.y1 && o.y0 < t.y1;

  // 1. Ordinary single-material slice: no tower, no change.
  {
    const r = await run(two.slice(0, 1), {});
    check("ordinary slice has no tower or filament change", !r.stats.spoolroomPrimeTower && r.parsed.tLines.length <= 1 && r.parsed.m600 === 0, `T lines ${r.parsed.tLines.length}, M600 ${r.parsed.m600}`);
  }
  // 2. Manual changes on the SV06 (220 mm bed): tower, its brim and the skirt stay on the bed; no T lines.
  {
    const r = await run(two, filaments(2, [210, 230]), slots);
    const tb = bbox(r.parsed.tower), ob = bbox(r.parsed.objects);
    check("small bed: everything printed stays on the bed", inBed(r.parsed.box), fmt(r.parsed.box));
    check("tower clear of the objects", !overlaps(tb, ob), `tower ${fmt(tb)}; objects ${fmt(ob)}`);
    check("manual change: M600 only, no T lines", r.parsed.tLines.length === 0 && r.parsed.m600 > 0, `T ${r.parsed.tLines.length}, M600 ${r.parsed.m600}`);
    const fp = bbox(r.stats.spoolroomPrimeTower?.footprint ?? []);
    check("reported tower footprint contains the printed tower", fp.x0 <= tb.x0 + 0.01 && fp.y0 <= tb.y0 + 0.01 && fp.x1 >= tb.x1 - 0.01 && fp.y1 >= tb.y1 - 0.01, `reported ${fmt(fp)}; printed ${fmt(tb)}`);
    const per = r.stats.filament.lengthMmByExtruder;
    const parsedLen = r.parsed.eByTool.slice(0, 2);
    const close = per.every((v, i) => Math.abs(v - (parsedLen[i] ?? 0)) / Math.max(1, v) < 0.02);
    check("per-slot length matches parsed extrusion (±2%)", close, `engine ${per.map((v) => v.toFixed(0)).join("/")} mm; G-code ${parsedLen.map((v) => v.toFixed(0)).join("/")} mm`);
    check("per-material temperatures applied", r.parsed.temps.has("M104 S210") && r.parsed.temps.has("M104 S230"), [...r.parsed.temps].filter((t) => /S2[13]0/.test(t)).join(", "));
  }
  // 3. Large purge volumes: a deeper tower still fits or is refused with a reason; never off the bed.
  {
    let detail = "";
    const err = await refused(async () => {
      const r = await run(two, filaments(2, [210, 230], { flush_volumes_matrix: [0, 900, 900, 0] }), slots);
      detail = `${fmt(r.parsed.box)}, tower depth ${(bbox(r.parsed.tower).y1 - bbox(r.parsed.tower).y0).toFixed(1)} mm`;
      if (!inBed(r.parsed.box)) throw new Error(`off the bed: ${detail}`);
    });
    check("large purge: on the bed or refused", !err || /prime tower/.test(err), err ?? detail);
  }
  // 4. Crowded plate: no room → refused with a reason.
  {
    const crowded = [obj("a", box(100, 210, 10), at(55, 110, 5)), obj("b", box(100, 210, 10), at(165, 110, 5))];
    const err = await refused(() => run(crowded, filaments(2, [210, 230]), slots));
    check("crowded plate: tower refused with a reason", !!err && /doesn't fit/.test(err), err ?? "sliced");
  }
  // 5. Oversized tower (wider than the free space): refused.
  {
    const err = await refused(() => run(two, filaments(2, [210, 230], { prime_tower_width: 230 }), slots));
    check("oversized tower refused", !!err && /prime tower/.test(err), err ?? "sliced");
  }
  // 6. Fixed position: kept exactly when free; refused over an object.
  {
    const r = await run(two, filaments(2, [210, 230]), (m) => { slots(m); m.plates[0].spoolroom = { primeTower: { placement: "fixed", x: 20, y: 20 } }; });
    check("fixed position kept", r.stats.spoolroomPrimeTower?.x === 20 && r.stats.spoolroomPrimeTower?.y === 20 && inBed(r.parsed.box), `at ${r.stats.spoolroomPrimeTower?.x}, ${r.stats.spoolroomPrimeTower?.y}; ${fmt(r.parsed.box)}`);
    const err = await refused(() => run(two, filaments(2, [210, 230]), (m) => { slots(m); m.plates[0].spoolroom = { primeTower: { placement: "fixed", x: 85, y: 100 } }; }));
    check("fixed position over an object refused", !!err && /overlaps an object/.test(err), err ?? "sliced");
  }
  // 7. Rotated tower stays on the bed and clear of objects.
  {
    const r = await run(two, filaments(2, [210, 230], { wipe_tower_rotation_angle: 30 }), slots);
    check("rotated tower on the bed and clear", inBed(r.parsed.box) && !overlaps(bbox(r.parsed.tower), bbox(r.parsed.objects)), fmt(r.parsed.box));
  }
  // 8. Material per part: a second part on slot 2.
  {
    const parts = [obj("a", box(20, 20, 10), at(100, 110, 5)), { ...obj("p", box(20, 20, 10), at(120, 110, 5)), role: "part" as const, parentId: "a" }];
    const r = await run(parts, filaments(2, [210, 230]), (m) => { const v = m.modifierVolumes?.find((x) => x.role === "part"); if (v) v.extruderId = 2; });
    check("part on its own slot", r.parsed.m600 > 0 && r.parsed.eByTool.filter((v) => v > 0).length === 2, `M600 ${r.parsed.m600}, extrusion by slot ${r.parsed.eByTool.map((v) => v.toFixed(0)).join("/")} mm`);
  }
  // 9. Material painting: the upper half of a cube painted with slot 2.
  {
    const p = box(20, 20, 20);
    const n = p.length / 9;
    const slot = new Uint8Array(n).map((_, i) => (Math.max(p[i * 9 + 2], p[i * 9 + 5], p[i * 9 + 8]) > 9.9 && Math.min(p[i * 9 + 2], p[i * 9 + 5], p[i * 9 + 8]) > -0.1 && Math.max(p[i * 9 + 2], p[i * 9 + 5], p[i * 9 + 8]) - Math.min(p[i * 9 + 2], p[i * 9 + 5], p[i * 9 + 8]) < 0.01 ? 2 : 0));
    const painted = slot.filter((v) => v).length;
    const direct = await paintDirect(engine, fragments, printer, p, slot);
    check("material painting changes material", direct.m600 > 0 && direct.eByTool.filter((v) => v > 0).length === 2, `${painted} top triangles painted; M600 ${direct.m600}, extrusion by slot ${direct.eByTool.map((v) => v.toFixed(0)).join("/")} mm`);
  }
  // 10. Colour changes by height, one filament: M600 at the chosen heights, no tower, no T lines.
  {
    const r = await run([obj("a", box(20, 20, 20), at(110, 110, 10))], filaments(2, [210, 210], { enable_prime_tower: false }), (m) => { m.plates[0].spoolroom = { colorChanges: [{ z: 5, slot: 2, color: "#2F80ED" }, { z: 12, slot: 1, color: "#E5484D" }] }; });
    check("colour changes at the chosen heights", r.parsed.m600 === 2 && r.parsed.tLines.length === 0 && !r.stats.spoolroomPrimeTower && r.parsed.eByTool.filter((v) => v > 0).length === 2,
      `M600 at Z ${r.parsed.m600z.join(", ")}; T lines ${r.parsed.tLines.length}; extrusion by colour ${r.parsed.eByTool.map((v) => v.toFixed(0)).join("/")} mm`);
    const e = await refused(() => run([obj("a", box(20, 20, 20), at(110, 110, 10))], {}, (m) => { m.plates[0].spoolroom = { colorChanges: [{ z: 5, slot: 2, color: "#2F80ED" }] }; }));
    check("colour change beyond the configured filaments refused", !!e && /colour change/.test(e), e ?? "sliced");
  }
  // 11. Refusals.
  {
    const e1 = await refused(() => run(two, filaments(2, [210, 230]), (m) => { m.objects[1].extruderId = 3; }));
    check("slot above the configured filaments refused", !!e1 && /material slot/.test(e1), e1 ?? "sliced");
    const e2 = await refused(() => run(two, {}, (m) => { m.plates[0].spoolroom = { colorChanges: [{ z: 5, slot: 1, color: "blue" }] }; }));
    check("invalid colour change refused", !!e2 && /colorChanges/.test(e2), e2 ?? "sliced");
    const e3 = await refused(() => run(two, {}, (m) => { m.plates[0].spoolroom = { primeTower: { placement: "middle" } }; }));
    check("invalid tower placement refused", !!e3 && /placement/.test(e3), e3 ?? "sliced");
  }
  // 12. Centre-origin bed (printable area -110…110): objects at the centre slice in printer coordinates.
  {
    const centre = { printable_area: ["-110x-110", "110x-110", "110x110", "-110x110"], bed_exclude_area: ["0x0"] };
    const r = await run([obj("a", box(20, 20, 10), at(0, 0, 5)), obj("b", box(20, 20, 10), at(-80, 80, 5))], centre);
    const ob = bbox(r.parsed.objects);
    // (The SV06 start/end templates park at their own coordinates; only printed moves are checked here.)
    check("centre-origin bed: objects printed where placed", ob.x0 > -91 && ob.x1 < 11 && ob.y0 > -11 && ob.y1 < 91 && inBed(bbox(r.parsed.printed), -110, -110, 110, 110), `objects ${fmt(ob)}; all printing ${fmt(bbox(r.parsed.printed))}`);
    const err = await refused(() => run([obj("a", box(20, 20, 10), at(105, 0, 5))], centre));
    check("centre-origin bed: object over the edge refused", !!err && /outside/.test(err), err ?? "sliced");
    const t = await run([obj("a", box(20, 20, 10), at(-20, 0, 5)), obj("b", box(20, 20, 10), at(20, 0, 5))], { ...centre, ...filaments(2, [210, 230]) }, slots);
    check("centre-origin bed: tower on the bed", inBed(bbox(t.parsed.printed), -110, -110, 110, 110) && !overlaps(bbox(t.parsed.tower), bbox(t.parsed.objects)), `printing ${fmt(bbox(t.parsed.printed))}; tower ${fmt(bbox(t.parsed.tower))}`);
  }

  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  await host.dispose();
  process.exit(failed.length ? 1 : 0);
}

/** Material painting sent directly as a face attribute (the app's mapping gains it in v2.7.1). */
async function paintDirect(engine: { createSession(): Promise<Session> }, fragments: (r: SliceRequest) => Promise<{ format: string; data: unknown }[]>, printer: SlicingPrinterProfile, positions: Float32Array, slot: Uint8Array) {
  const o = obj("c", positions, at(110, 110, 10));
  const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings: defaultSettings("PLA"), objects: [o] };
  const s = await engine.createSession();
  try {
    for (const f of await fragments(req)) await s.applyProfile(f.format, enc(f.data));
    await s.applyProfile("orca.native-json", enc(filaments(2, [210, 230])));
    const { blob, manifest } = orcaProject([o], { settings: req.settings, printer });
    const m = manifest as unknown as Manifest;
    const all = new Uint8Array(blob.length + slot.length);
    all.set(blob, 0);
    all.set(slot, blob.length);
    m.meshes[0].faceAttributes = [{ semantic: "material-slot", domain: "triangle", format: "u8", dataRange: { offset: blob.length, length: slot.length } }];
    await s.setObjects(all, m);
    const r = await s.slice({ schemaVersion: "0.7.0", plateSelection: "all", includeGcode: true, includeStatistics: true }, {});
    const p = r.plateResults[0];
    const raw = await s.getAsset(p.assets.find((a) => a.kind === "gcode")!.id);
    return parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
  } finally {
    await s.dispose().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

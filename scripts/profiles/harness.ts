/**
 * Printer compatibility harness (docs/PRINTER_REGISTRY.md), step 2 of 3:
 *
 *   npm run profiles:harness [-- --shard 1/3] [--only <regex>] [--variants <file>] [--out <tag>]
 *
 * Slices with the real engine (the same OrcaHost the browser worker runs) for every candidate
 * from profiles/catalog/import.json, then checks the output with Spoolroom's G-code validator
 * and against the presets:
 *
 *  A. every candidate variant: a 20 mm cube with its default process and PLA;
 *  B. one variant per model (nozzle closest to 0.4 mm): every available material;
 *  C. the same variant: first-layer patch, two objects, thin wall, overhang with supports,
 *     an object near the bed's corner, a setting change, and an oversize object (must be refused).
 *
 * Checks per slice: the engine produced G-code; the validator has no failure; no template
 * placeholder is left unresolved; every numeric preset value the engine echoes in its config
 * block equals the preset's (a mismatch means a key was silently skipped); time and filament
 * estimates exist. Results go to profiles/catalog/harness[-<shard>].json without timings, so a
 * re-run on the same inputs gives the same file; timings go to harness-perf[-<shard>].json.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { analyzeText } from "../../src/lib/gcode/analyzer";
import { importModel } from "../../src/lib/mesh/import";
import type { MeshAsset } from "../../src/lib/mesh/types";
import type { Transform } from "../../src/lib/mesh/transform";
import { effectiveProcess, mergeChain, type Config } from "../../src/lib/printers/registry/derive";
import { catalogKeysFor } from "../../src/lib/slicing/engines/orcawasm/mapping";
import { printableArea } from "../../src/lib/printers/profile";
import { catalogPrinter } from "../../src/lib/printers/registry/printer";
import type { CatalogMaterial } from "../../src/lib/printers/registry/types";
import { adhesionMargin, sliceObjectFrom, SLICING_CONTRACT_VERSION, validateSliceRequest, type SliceObject, type SliceRequest } from "../../src/lib/slicing/contract";
import { OrcaHost, verifyProfiles, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { validateGeneratedGcode } from "../../src/lib/slicing/gcode-validate";
import { DEFAULT_PURGE, type MaterialSlot } from "../../src/lib/slicing/multi-material";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "../../src/lib/slicing/settings/presets";
import type { MaterialType, PrintSettings } from "../../src/lib/slicing/settings/schema";
import type { ImportResult, ImportedVariant } from "./import";
import { OUT_DIR, PUBLIC_DIR } from "./import";
import { displayNames } from "./lib/naming";

/** The upstream variant that the reviewed SV06 profile (SV06_SLICING) stands for. */
export const REVIEWED_SV06 = "sovol-sv06-0.4-nozzle";
export const CATALOG_VERSION = "1.8.0-1";

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
export const file = (s: string) => {
  const p = join(PUBLIC_DIR, "f", `${s}.json`);
  const bytes = readFileSync(p);
  if (sha(bytes) !== s) throw new Error(`${p} fails its SHA-256`);
  return bytes.toString("utf8");
};
const chainCfg = (chain: string[]): Config => mergeChain(chain.map((s) => JSON.parse(file(s))));

async function host(): Promise<OrcaHost> {
  // HARNESS_ENGINE_DIR: another engine build (old vs new comparison, v2.6); its hashes are logged, not pinned.
  const other = process.env.HARNESS_ENGINE_DIR;
  const dir = other ?? join(process.cwd(), "public", ORCAWASM.basePath);
  const jsPath = join(dir, ORCAWASM.artifacts.js.file);
  const js = readFileSync(jsPath);
  const wasm = readFileSync(join(dir, ORCAWASM.artifacts.wasm.file));
  if (other) console.log(`engine from ${other}: js ${sha(js)}, wasm ${sha(wasm)}`);
  else if (sha(js) !== ORCAWASM.artifacts.js.sha256 || sha(wasm) !== ORCAWASM.artifacts.wasm.sha256) throw new Error("engine artifacts fail their pinned SHA-256");
  const profiles = JSON.parse(readFileSync(join(dir, ORCAWASM.profiles.file), "utf8")) as ProfileBundle;
  const bad = verifyProfiles(profiles, sha);
  if (bad) throw new Error(bad);
  const artifact = (createRequire(import.meta.url)(jsPath) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const h = await OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: jsPath, printErr: () => {} }, profiles, "node", { previousEngine: !!other });
  h.useCatalog(async (s) => file(s));
  return h;
}

const models = new Map<string, MeshAsset>();
function asset(name: string, bytes?: Uint8Array): MeshAsset {
  let a = models.get(name);
  if (!a) {
    const src = bytes ?? new Uint8Array(readFileSync(name));
    const r = importModel(src, name, { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 1e9 });
    a = { id: name, fileName: name, sha256: r.sha256, ...r.parts[0] } as MeshAsset;
    models.set(name, a);
  }
  return a;
}
/** A box as binary STL (thin-wall test). */
function box(x: number, y: number, z: number): Uint8Array {
  const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const b = Buffer.alloc(84 + f.length * 50);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((k, j) => v[k].forEach((c, a) => b.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + a * 4))));
  return new Uint8Array(b);
}
function onPlate(a: MeshAsset, x: number, y: number, id: string, extra: Partial<Transform> = {}): SliceObject {
  const t: Transform = { position: [x, y, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1], ...extra };
  const m = sliceObjectFrom(a, t, id, id).matrix;
  let minZ = Infinity;
  for (let i = 0; i < a.hull.length; i += 3) minZ = Math.min(minZ, m[2] * a.hull[i] + m[6] * a.hull[i + 1] + m[10] * a.hull[i + 2] + m[14]);
  return sliceObjectFrom(a, { ...t, position: [x, y, -minZ] }, id, id);
}

function configBlock(text: string): Map<string, string> {
  const m = new Map<string, string>();
  const i = text.lastIndexOf("; CONFIG_BLOCK_START");
  for (const line of (i >= 0 ? text.slice(i) : "").split("\n")) {
    const g = /^; ([a-z0-9_]+) = (.*)$/.exec(line);
    if (g) m.set(g[1], g[2]);
  }
  return m;
}
const numeric = (v: unknown): number | null => {
  const x = Array.isArray(v) ? (v.length === 1 ? v[0] : null) : v;
  if (typeof x === "number") return x;
  if (typeof x !== "string" || !/^-?\d+(\.\d+)?%?$/.test(x.trim())) return null;
  return Number(x.trim().replace(/%$/, ""));
};
/** A per-extruder or per-slot list whose entries are all equal ("40,40") reads as that one value. */
const uniform = (raw: string | undefined): string | undefined => {
  if (raw === undefined || !raw.includes(",")) return raw;
  const parts = raw.split(",").map((x) => x.trim());
  return parts.every((x) => x === parts[0]) ? parts[0] : raw;
};
/** Keys the bridge or Spoolroom's documented corrections set on purpose. */
const SET_ON_PURPOSE = new Set(["use_relative_e_distances", "curr_bed_type"]);

export interface Combo { variant: ImportedVariant; material: CatalogMaterial; scenario: string; process?: string }
export interface Outcome {
  variant: string; material: string; scenario: string; process: string; ok: boolean;
  failures: string[]; warnings: string[]; commands: string[];
  /** Applied-settings verification: numeric preset keys echoed, and how many differ. */
  keysChecked?: number;
}

export function printerFor(imp: ImportResult, v: ImportedVariant, material: CatalogMaterial, names: Map<string, string>, processId = v.defaultProcess!) {
  if (v.id === REVIEWED_SV06) return { printer: SV06_SLICING as SlicingPrinterProfile, base: defaultSettings(material as MaterialType), foreign: {} as Partial<Record<string, string>>, cfg: null as Config | null };
  const proc = imp.processes[processId];
  const fil = imp.filaments[v.materials[material]!];
  const configs = { machine: chainCfg(v.chain), process: chainCfg(proc.chain), filament: chainCfg(fil.chain) };
  const { printer, derived } = catalogPrinter({
    catalogVersion: CATALOG_VERSION,
    variant: { id: v.id, name: v.name, displayName: names.get(v.id)!, model: v.model, nozzle: v.nozzle, bed: v.bed!, maxZ: v.maxZ, firmware: v.flavor as "marlin", excluded: v.excluded, filamentDiameter: v.filamentDiameter, safety: v.safety, materials: Object.keys(v.materials) as CatalogMaterial[] },
    process: { id: proc.id, name: proc.name, chain: proc.chain },
    filament: { id: fil.id, name: fil.name, material, chain: fil.chain, nozzleRange: fil.nozzleRange, templateCommands: fil.templateCommands },
    machineChain: v.chain,
    configs,
  });
  // What the engine should end up with: the resolved presets, OrcaSlicer's own normalisation
  // (obsolete percentages → defaults; no prime tower with one filament), and the corrections.
  return { printer, base: derived.settings, foreign: derived.foreign, cfg: <Config>{ ...effectiveProcess(configs.machine), ...effectiveProcess(configs.process), ...effectiveProcess(configs.filament), enable_prime_tower: "0", ...printer.catalog!.corrections } };
}

async function run(h: OrcaHost, imp: ImportResult, c: Combo, names: Map<string, string>): Promise<Outcome & { ms: number }> {
  const t0 = performance.now();
  const out: Outcome = { variant: c.variant.id, material: c.material, scenario: c.scenario, process: c.process ?? c.variant.defaultProcess ?? "", ok: false, failures: [], warnings: [], commands: [] };
  const found = printerFor(imp, c.variant, c.material, names, c.process);
  const { base, cfg, foreign } = found;
  // The multi-material scenarios are the qualification itself: the printer is under test.
  const printer = c.scenario.startsWith("mm-") ? { ...found.printer, multiMaterial: { qualified: true } } : found.printer;
  // Positions in the printer's G-code coordinates (any origin): printableArea is the one source.
  const area = printableArea(printer);
  const cx = (area.minX + area.maxX) / 2, cy = (area.minY + area.maxY) / 2;
  const cube = asset("tests/fixtures/models/cube20-binary.stl");
  let objects: SliceObject[] = [onPlate(cube, cx, cy, "cube")];
  let over: Partial<PrintSettings> = {};
  switch (c.scenario) {
    case "first-layer": objects = [onPlate(asset("public/validation/first-layer-60x60.stl"), cx, cy, "patch")]; break;
    case "multi-object": objects = [onPlate(cube, cx - 20, cy, "a"), onPlate(asset("tests/fixtures/models/cylinder30x40.stl"), cx + 25, cy, "b")]; break;
    case "thin-wall": objects = [onPlate(asset("thin-wall-40x0.8x15", box(40, 0.8, 15)), cx, cy, "wall")]; break;
    case "overhang-supports": objects = [onPlate(asset("tests/fixtures/models/tee_overhang.stl"), cx, cy, "tee")]; over = { supportEnabled: true }; break;
    // 6 mm from the corner (as before), or further when the profile's skirt or brim needs it.
    case "near-boundary": { const d = 10 + Math.max(6, adhesionMargin(base) + 0.5); objects = [onPlate(cube, area.minX + d, area.minY + d, "corner")]; break; }
    case "setting-change": over = { infillDensity: base.infillDensity === 30 ? 35 : 30, wallLoops: base.wallLoops === 3 ? 4 : 3 }; break;
    case "oversize": objects = [onPlate(cube, cx, cy, "big", { scale: [(printer.bedX + 20) / 20, 1, 1] })]; break;
    case "mm-two": objects = [onPlate(cube, cx - 20, cy, "a"), { ...onPlate(cube, cx + 20, cy, "b"), slot: 2 }]; break;
    case "mm-painted": {
      // The cube's top face painted with material 2.
      const o = onPlate(cube, cx, cy, "painted");
      const p = o.positions;
      const top = Math.max(...Array.from({ length: p.length / 3 }, (_, i) => p[i * 3 + 2]));
      const mat = new Uint8Array(o.triangleCount).map((_, t) => ([2, 5, 8].every((k) => Math.abs(p[t * 9 + k] - top) < 1e-4) ? 2 : 0));
      objects = [{ ...o, paint: { material: mat } }];
      break;
    }
  }
  const settings: PrintSettings = { ...base, ...over };
  const mm = c.scenario.startsWith("mm-");
  // Two materials of the same type, the second 10 °C hotter (within the filament's range when it has one).
  const hot = Math.min(settings.nozzleTemp + 10, printer.maxNozzleTempC);
  const slots: MaterialSlot[] = [
    { color: "#E5484D", material: c.material, nozzleTemp: settings.nozzleTemp, nozzleTempFirstLayer: settings.nozzleTempFirstLayer },
    { color: "#2F80ED", material: c.material, nozzleTemp: hot, nozzleTempFirstLayer: Math.min(settings.nozzleTempFirstLayer + 10, printer.maxNozzleTempC) },
  ];
  const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects, ...(mm ? { materials: { slots, purge: DEFAULT_PURGE } } : {}) };
  const issues = validateSliceRequest(req, h.capabilities(), { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  if (c.scenario === "oversize") {
    out.ok = issues.some((i) => i.code === "outside_plate");
    if (!out.ok) out.failures.push("an object wider than the bed wasn't refused before slicing");
    return { ...out, ms: performance.now() - t0 };
  }
  if (issues.length) {
    out.failures.push(...issues.map((i) => `request: ${i.code}: ${i.message}`));
    return { ...out, ms: performance.now() - t0 };
  }
  try {
    const r = await h.slice(req);
    const text = new TextDecoder().decode(r.gcode);
    // HARNESS_DIGEST=<file>: one line per slice with the G-code's digest (without the generation
    // timestamp) and its key numbers, to compare two engine builds output for output.
    if (process.env.HARNESS_GCODE_DIR) writeFileSync(join(process.env.HARNESS_GCODE_DIR, `${c.variant.id}-${c.material}-${c.scenario}.gcode`), text);
    if (process.env.HARNESS_DIGEST) {
      // Also without the object id in "; (stop) printing object … id:N" comments, which OrcaSlicer
      // leaves uninitialised (it differs between runs of the same engine).
      const norm = text.split("\n").filter((l) => !/^; generated by|^;\s*(model printing time|total estimated time)|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/i.test(l))
        .map((l) => l.replace(/^(; (?:stop )?printing object .* id:)\d+/, "$1")).join("\n");
      const st = analyzeText(text);
      appendFileSync(process.env.HARNESS_DIGEST, `${JSON.stringify({ key: `${c.variant.id}|${c.material}|${c.scenario}|${c.process ?? ""}`, sha: sha(norm), bytes: text.length, layers: st.layerCount, timeS: r.engineReported.printTimeS, filamentMm: r.engineReported.filamentLengthMm })}\n`);
    }
    const v = validateGeneratedGcode(text, printer, settings, undefined, undefined, mm ? { temps: slots.map((s) => ({ first: s.nozzleTempFirstLayer, print: s.nozzleTemp })) } : undefined);
    if (mm) {
      // Both materials really printed, by tool changes the engine reports.
      const tc = v.checks.find((k) => k.id === "tool-changes");
      if (!tc || !/T0/.test(tc.detail) || !/T1/.test(tc.detail)) out.failures.push(`materials: both materials should print (${tc?.detail ?? "no tool check"})`);
    }
    out.failures.push(...v.checks.filter((k) => k.status === "fail").map((k) => `${k.id}: ${k.detail}`));
    out.warnings.push(...v.checks.filter((k) => k.status === "warn").map((k) => k.id));
    out.commands = Object.keys(v.stats.commands).filter((k) => !/^G[0-3]$/.test(k)).sort();
    const exec = text.split("; EXECUTABLE_BLOCK_START")[1]?.split("; EXECUTABLE_BLOCK_END")[0] ?? text;
    const unresolved = exec.split("\n").map((l) => l.split(";")[0]).filter((l) => /\{[a-z_]|\[[a-z_]+\]/i.test(l));
    if (unresolved.length) out.failures.push(`placeholders: ${unresolved.length} line(s) with an unresolved template placeholder, first “${unresolved[0].trim().slice(0, 60)}”`);
    const a = analyzeText(text);
    if (!(a.durationS && a.durationS > 0) || !(a.filamentLengthMm && a.filamentLengthMm > 0)) out.failures.push("estimates: the file has no time or filament estimate");
    if (!(r.engineReported.printTimeS && r.engineReported.printTimeS > 0)) out.failures.push("estimates: the engine reported no print time");
    if (cfg && !mm) {
      const block = configBlock(text);
      const effective: Config = { ...cfg };
      if (c.scenario === "setting-change") Object.assign(effective, { sparse_infill_density: `${settings.infillDensity}%`, wall_loops: String(settings.wallLoops) });
      if (c.scenario === "overhang-supports") effective.enable_support = "1";
      const bad: string[] = [];
      let checked = 0;
      for (const [k, val] of Object.entries(effective)) {
        if (SET_ON_PURPOSE.has(k)) continue;
        const want = numeric(val);
        const got = block.has(k) ? numeric(block.get(k)) : null;
        if (want === null || got === null) continue;
        checked++;
        if (Math.abs(want - got) > 1e-4 * Math.max(1, Math.abs(want))) bad.push(`${k}=${block.get(k)} (preset ${JSON.stringify(val)})`);
      }
      for (const k of SET_ON_PURPOSE) if (block.has(k) && String(cfg[k]) !== block.get(k) && !(k === "use_relative_e_distances" && block.get(k) === (cfg[k] === "1" ? "1" : "0"))) bad.push(`${k}=${block.get(k)} (expected ${String(cfg[k])})`);
      out.keysChecked = checked;
      if (bad.length) out.failures.push(`settings: ${bad.length} preset value(s) not applied by the engine: ${bad.slice(0, 6).join("; ")}`);
      // What the settings panel shows must be what the engine used (settings with a profile
      // value Spoolroom can't represent are labelled as such in the panel and skipped here).
      const shown: string[] = [];
      for (const g of catalogKeysFor(settings, printer.catalog!)) {
        if (g.fields.some((f) => f in foreign) || g.fields.includes("adhesion")) continue;
        // The setting's own key (a group may also set related keys, e.g. the first-layer infill
        // speed, once the user changes it). Retraction, wipe, Z-hop type: the filament's value wins unless "nil".
        const keys = Object.keys(g.keys);
        const own = `filament_${keys[0]}`;
        const ownRaw = uniform(block.get(own));
        const k = ((g.fields[0].startsWith("retraction") || g.fields[0] === "zHop") && numeric(ownRaw) !== null) || (keys.includes(own) && ownRaw !== undefined && ownRaw !== "nil") ? own : keys[0];
        if (!block.has(k)) continue;
        const val = g.keys[k];
        const raw = uniform(block.get(k))!;
        let got = numeric(raw);
        // Widths may be given as a percentage of the nozzle.
        if (got !== null && /%$/.test(raw.trim()) && /_line_width$|^line_width$/.test(k)) got = (printer.nozzleMm * got) / 100;
        const want = numeric(val);
        const same = want !== null && got !== null ? Math.abs(want - got) <= 2e-3 * Math.max(1, Math.abs(want)) : String(val) === raw;
        if (!same) shown.push(`${g.fields.join("/")}: panel ${val}, engine ${k}=${raw}`);
      }
      if (shown.length) out.failures.push(`display: ${shown.length} setting(s) shown differently from what the engine used: ${shown.slice(0, 6).join("; ")}`);
    }
    out.ok = out.failures.length === 0;
  } catch (e) {
    out.failures.push(`engine: ${(e as Error).message.slice(0, 300)}`);
  }
  return { ...out, ms: performance.now() - t0 };
}

export const SCENARIOS = ["first-layer", "multi-object", "thin-wall", "overhang-supports", "near-boundary", "setting-change", "oversize"] as const;
/**
 * v2.7.2: multi-material on printers with several tools or a changer — two objects on materials
 * 1 and 2 at different temperatures, and one object painted with material 2 — with the prime
 * tower placed by the engine. They qualify the printer for multi-material only; its
 * single-material status comes from the scenarios above.
 */
export const MM_SCENARIOS = ["mm-two", "mm-painted"] as const;
export const isMultiTool = (v: ImportedVariant) => !!v.safety.tools && v.safety.tools.kind !== "single";

/** One variant per model gets the material matrix and the full suite: the nozzle closest to 0.4 mm. */
export function representatives(variants: ImportedVariant[]): Set<string> {
  const best = new Map<string, ImportedVariant>();
  for (const v of variants) {
    if (!v.candidate) continue;
    const b = best.get(v.modelId);
    const score = (x: ImportedVariant) => [Math.abs(x.nozzle - 0.4), /high.?speed|hf|\bhs\b/i.test(x.name) ? 1 : 0, x.name.length, x.name] as const;
    if (!b || score(v) < score(b)) best.set(v.modelId, v);
  }
  return new Set([...best.values()].map((v) => v.id));
}

/** Every slice the harness runs (publish.ts checks that each one has a result). */
export function plan(imp: ImportResult, only: RegExp | null = null): Combo[] {
  const reps = representatives(imp.variants);
  const combos: Combo[] = [];
  for (const v of imp.variants) {
    if (!v.candidate || (only && !only.test(v.name))) continue;
    // Every material a variant offers is sliced; each model's representative nozzle also runs
    // every scenario; every other compatible process gets a cube. Only what was sliced
    // successfully is offered in the app.
    const mats = v.id === REVIEWED_SV06 ? (["PLA", "PETG", "TPU", "ABS", "ASA"] as CatalogMaterial[]) : (Object.keys(v.materials) as CatalogMaterial[]);
    for (const m of mats) combos.push({ variant: v, material: m, scenario: "cube" });
    const lead = leadMaterial(mats);
    if (reps.has(v.id) && lead) for (const s of SCENARIOS) combos.push({ variant: v, material: lead, scenario: s });
    if (isMultiTool(v) && lead) for (const s of MM_SCENARIOS) combos.push({ variant: v, material: lead, scenario: s });
    if (lead && v.id !== REVIEWED_SV06) for (const p of v.processes) if (p !== v.defaultProcess) combos.push({ variant: v, material: lead, scenario: "cube", process: p });
  }
  return combos;
}

export const leadMaterial = (mats: CatalogMaterial[]): CatalogMaterial | undefined => (mats.includes("PLA") ? "PLA" : mats[0]);

async function main() {
  const a = process.argv.slice(2);
  const val = (k: string) => (a.indexOf(k) >= 0 ? a[a.indexOf(k) + 1] : undefined);
  const [si, sn] = (val("--shard") ?? "1/1").split("/").map(Number);
  const only = val("--only") ? new RegExp(val("--only")!, "i") : null;
  const imp = JSON.parse(readFileSync(join(OUT_DIR, "import.json"), "utf8")) as ImportResult;
  const names = displayNames(imp.variants);
  // --variants <file>: only these variant ids (one per line), for a targeted rerun.
  const ids = val("--variants") ? new Set(readFileSync(val("--variants")!, "utf8").split(/\s+/).filter(Boolean)) : null;
  const combos = plan(imp, only).filter((c) => !ids || ids.has(c.variant.id));
  const mine = combos.filter((_, i) => i % sn === si - 1);
  // Progress is appended as each slice finishes, so an interrupted run continues with --resume
  // (results are then assembled in plan order: the output is the same as an uninterrupted run).
  // --out <tag>: a targeted rerun writes harness-<tag>[-i].json, merged into the shard files with
  // scripts/profiles/merge-harness.ts.
  const suffix = `${val("--out") ? `-${val("--out")}` : ""}${sn > 1 ? `-${si}` : ""}`;
  const progressFile = join(OUT_DIR, `.harness-progress${suffix}.jsonl`);
  const k = (o: { variant: string; material: string; scenario: string; process: string }) => `${o.variant}|${o.material}|${o.scenario}|${o.process}`;
  const done = new Map<string, Outcome & { ms: number }>();
  if (a.includes("--resume") && existsSync(progressFile)) {
    for (const line of readFileSync(progressFile, "utf8").split("\n")) if (line.trim()) {
      const o = JSON.parse(line) as Outcome & { ms: number };
      done.set(k(o), o);
    }
  } else writeFileSync(progressFile, "");
  const h = await host();
  let n = 0;
  for (const c of mine) {
    n++;
    const key = k({ variant: c.variant.id, material: c.material, scenario: c.scenario, process: c.process ?? c.variant.defaultProcess ?? "" });
    if (done.has(key)) continue;
    const o = await run(h, imp, c, names);
    done.set(key, o);
    appendFileSync(progressFile, `${JSON.stringify(o)}\n`);
    if (n % 25 === 0 || !o.ok) console.log(`${n}/${mine.length} ${o.ok ? "ok  " : "FAIL"} ${o.variant} ${o.material} ${o.scenario} ${o.process} ${o.failures.join(" | ").slice(0, 220)}`);
  }
  const ordered = mine.map((c) => done.get(k({ variant: c.variant.id, material: c.material, scenario: c.scenario, process: c.process ?? c.variant.defaultProcess ?? "" }))!);
  const results: Outcome[] = ordered.map((o) => { const { ms, ...rest } = o; void ms; return rest; });
  const perf = ordered.map((o) => ({ variant: o.variant, material: o.material, scenario: o.scenario, process: o.process, ms: Math.round(o.ms) }));
  writeFileSync(join(OUT_DIR, `harness${suffix}.json`), `${JSON.stringify({ kind: "spoolroom-profile-harness", engine: ORCAWASM.build, catalogVersion: CATALOG_VERSION, results }, null, 1)}\n`);
  writeFileSync(join(OUT_DIR, `harness-perf${suffix}.json`), `${JSON.stringify(perf)}\n`);
  console.log(`done: ${results.filter((r) => r.ok).length}/${results.length} passed`);
  await h.dispose();
  process.exit(0);
}

if (/[\\/]harness\.ts$/.test(process.argv[1] ?? "") && existsSync(join(OUT_DIR, "import.json"))) main();

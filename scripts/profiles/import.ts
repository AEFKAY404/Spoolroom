/**
 * Printer profile importer (docs/PRINTER_REGISTRY.md), step 1 of 3:
 *
 *   npm run profiles:import -- --archive <path>/orcaslicer-v2.4.2.tar.gz   (or --tree <resources/profiles>)
 *
 * Reads the pinned OrcaSlicer profile tree, resolves every machine preset's inheritance, decides
 * which processes and filaments are compatible with it (the desktop app's rules), and records
 * static eligibility for slicing in Spoolroom. Output is deterministic (sorted, no timestamps):
 *
 *  - profiles/catalog/import.json          — every machine variant with its facts, chains and reasons
 *  - public/profiles/<dir>/f/<sha256>.json — exact upstream bytes of every preset file a candidate needs
 *
 * Step 2 (scripts/profiles/harness.ts) slices every candidate with the real engine; step 3
 * (scripts/profiles/publish.ts) builds the published index from both.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REGISTRY_UPSTREAM } from "../../src/lib/printers/registry/upstream";
import { CATALOG_MATERIALS, type CatalogMaterial } from "../../src/lib/printers/registry/types";
import { compatible } from "./lib/compat";
import { bedTypeOf, BED_TEMP_KEY, firmwareOf, num, points, rectOf, rings, slug, TEMPLATE_KEYS, templateFacts, text } from "./lib/classify";
import { get, LIBRARY, loadUpstream, resolve, sha256, type Json, type Upstream, type UpstreamFile } from "./lib/upstream";

export const OUT_DIR = "profiles/catalog";
export const PUBLIC_DIR = "public/profiles/orca-2.4.2";

/** Commonly owned models shown first in the selector (by upstream model name). */
export const POPULAR_MODELS = [
  "Sovol SV06", "Sovol SV06 Plus", "Sovol SV07", "Sovol SV07 Plus", "Sovol SV08",
  "Creality Ender-3", "Creality Ender-3 Pro", "Creality Ender-3 V2", "Creality Ender-3 V3 SE", "Creality Ender-3 V3 KE", "Creality K1", "Creality K1 Max", "Creality K1C",
  "Bambu Lab A1", "Bambu Lab A1 mini", "Bambu Lab P1P", "Bambu Lab P1S", "Bambu Lab X1 Carbon",
  "Prusa MK3S", "Prusa MK4", "Prusa MK4S", "Prusa MINI", "Prusa CORE One",
  "Elegoo Neptune 3 Pro", "Elegoo Neptune 4", "Elegoo Neptune 4 Pro", "Elegoo Neptune 4 Plus", "Elegoo Neptune 4 Max",
  "Anycubic Kobra 2", "Anycubic Kobra 2 Neo", "Anycubic Kobra 3",
  "Flashforge Adventurer 5M", "Flashforge Adventurer 5M Pro",
  "Qidi Q1 Pro", "Qidi X-Plus 3", "Qidi X-Max 3",
];

/**
 * Materials that may come from the shared OrcaFilamentLibrary generic when the printer's vendor
 * ships no tuned preset. Hotter materials (ABS, ASA, PA, PC) need the vendor's own preset: many
 * consumer hot ends (PTFE-lined) aren't meant for their temperatures, and only the vendor's
 * preset says the machine is meant to print them.
 */
const LIBRARY_FALLBACK: readonly CatalogMaterial[] = ["PLA", "PETG", "TPU"];

const VENDOR_NAMES: Record<string, string> = { BBL: "Bambu Lab" };

export interface ImportedVariant {
  id: string;
  name: string;
  vendor: string;
  vendorName: string;
  model: string;
  modelId: string;
  path: string;
  nozzle: number;
  bed: { x0: number; y0: number; x1: number; y1: number } | null;
  maxZ: number;
  excluded: [number, number][][];
  flavor: string;
  extruders: number;
  filamentDiameter: number;
  chain: string[];
  processes: string[];
  defaultProcess: string | null;
  materials: Partial<Record<CatalogMaterial, string>>;
  materialReasons: Partial<Record<CatalogMaterial, string>>;
  safety: {
    templateCommands: string[];
    templateMoves: { x0: number; y0: number; x1: number; y1: number } | null;
    maxSpeedXY: number;
    maxAccel: number;
    layerHeight: { min: number; max: number };
    bedType: string;
    relativeE: boolean;
    startMacro: string | null;
    templateNozzleC?: number;
    templateBedC?: number;
  };
  popular: boolean;
  candidate: boolean;
  reasons: string[];
}

export interface ImportedProcess { id: string; name: string; label: string; layerHeight: number; path: string; chain: string[] }
export interface ImportedFilament {
  id: string; name: string; material: CatalogMaterial; vendorTuned: boolean; path: string; chain: string[];
  nozzleTemp: number; nozzleRange: [number, number]; density: number; diameter: number;
  bedTemps: Record<string, number>; templateCommands: string[];
}

export interface ImportResult {
  kind: "spoolroom-profile-import";
  upstream: typeof REGISTRY_UPSTREAM;
  counts: Record<string, number>;
  findings: { severity: string; code: string; subject: string; detail: string }[];
  variants: ImportedVariant[];
  processes: Record<string, ImportedProcess>;
  filaments: Record<string, ImportedFilament>;
  files: Record<string, string>;
}

function args() {
  const a = process.argv.slice(2);
  const val = (k: string) => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return { archive: val("--archive"), tree: val("--tree") };
}

/** Extracts resources/profiles from the pinned archive after checking its SHA-256. */
function treeFromArchive(archive: string): { root: string; cleanup: () => void } {
  const actual = sha256(readFileSync(archive));
  if (actual !== REGISTRY_UPSTREAM.archive.sha256) throw new Error(`${archive}: SHA-256 ${actual} isn't the pinned ${REGISTRY_UPSTREAM.archive.sha256}.`);
  const dir = mkdtempSync(join(tmpdir(), "spoolroom-profiles-"));
  execFileSync("tar", ["-xzf", archive, "-C", dir, "--wildcards", "*/resources/profiles/*"], { stdio: "inherit" });
  const top = readdirSync(dir)[0];
  return { root: join(dir, top, "resources", "profiles"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const layerOf = (name: string, cfg: Json) => {
  const n = num(cfg.layer_height);
  if (Number.isFinite(n)) return n;
  const m = /^(\d+(?:\.\d+)?)mm/.exec(name);
  return m ? Number(m[1]) : NaN;
};
const processLabel = (name: string) => {
  const base = name.split(" @")[0].trim();
  const m = /^(\d+(?:\.\d+)?)mm\s*(.*)$/.exec(base);
  return m ? `${m[1]} mm ${m[2]}`.trim() : base;
};

export function importTree(up: Upstream): ImportResult {
  const findings = [...up.findings];
  const variants: ImportedVariant[] = [];
  const processes: Record<string, ImportedProcess> = {};
  const filaments: Record<string, ImportedFilament> = {};
  const files: Record<string, string> = {};
  const usedIds = new Map<string, string>();
  const chainOf = (r: { chain: UpstreamFile[] }) => r.chain.map((f) => {
    files[f.sha256] = f.path;
    return f.sha256;
  });

  // Instantiable presets per vendor, resolved once.
  const resolved = new Map<string, { f: UpstreamFile; merged: Json; chain: UpstreamFile[] }>();
  for (const f of up.files) {
    if (f.kind === "machine_model") continue;
    const r = resolve(up, f);
    if ("error" in r) {
      if (String(f.data.instantiation) === "true") findings.push({ severity: "error", code: "inheritance", subject: f.path, detail: r.error });
      continue;
    }
    resolved.set(f.path, { f, merged: r.merged, chain: r.chain });
  }
  const instantiable = (kind: string, vendor: string) => up.files.filter((f) => f.kind === kind && f.vendor === vendor && String(f.data.instantiation) === "true" && resolved.has(f.path));

  for (const vendor of up.vendors) {
    if (vendor === LIBRARY) continue;
    const vendorProcesses = instantiable("process", vendor);
    const filamentPool = [...instantiable("filament", vendor), ...instantiable("filament", LIBRARY)];
    for (const mf of instantiable("machine", vendor)) {
      const { merged: m, chain } = resolved.get(mf.path)!;
      const reasons: string[] = [];
      const nozzles = Array.isArray(m.nozzle_diameter) ? m.nozzle_diameter : [m.nozzle_diameter];
      const extruders = nozzles.length;
      const flavor = text(m.gcode_flavor).trim() || "unknown";
      const area = points(m.printable_area);
      const rect = area ? rectOf(area) : null;
      const maxZ = num(m.printable_height);
      if (vendor === "BBL") reasons.push("Bambu Lab printers use Bambu's own print-job format, with printer-specific calibration, AMS and firmware commands. Spoolroom can't produce verified plain G-code for them.");
      if (extruders !== 1) reasons.push(`${extruders} extruders or tool heads: Spoolroom slices for single-extruder printers only.`);
      if (!firmwareOf(m)) reasons.push(`G-code flavor “${flavor}” isn't supported yet (Marlin and Klipper only).`);
      if (text(m.printer_technology || "FFF") !== "FFF") reasons.push("Not an FFF printer.");
      if (!area) reasons.push("The printable area in the profile isn't a valid list of points.");
      else if (!rect) reasons.push("The printable area isn't a rectangle (round or irregular beds aren't supported yet).");
      // Offset beds are fine (objects and G-code use the printer's own coordinates), but the engine
      // bridge only accepts objects at positive coordinates (OrcaWasm bridge/slicer.cpp,
      // validate_project_model_footprints: bed = 0…max of the printable area). Centre-origin
      // beds need an engine change (docs/PRINTER_COMPATIBILITY.md).
      if (rect && (rect.x0 < 0 || rect.y0 < 0)) reasons.push(`The printable area starts at ${rect.x0}, ${rect.y0} (centre origin); the slicing engine only places objects at positive coordinates — supporting it needs an engine change.`);
      if (!(maxZ > 0)) reasons.push("No valid build height in the profile.");
      const ex = (Array.isArray(m.bed_exclude_area) || typeof m.bed_exclude_area === "string" ? points(m.bed_exclude_area) : []) ?? null;
      if (ex === null) reasons.push("The excluded bed area in the profile isn't a valid list of points.");
      // Excluded areas may be several closed rings in one list (side strips, or a frame written as
      // the whole bed followed by the printable inside). Spoolroom's reading is never more
      // permissive than upstream's: the engine still gets upstream's own list unchanged.
      let excluded: [number, number][][] = [];
      let bed = rect;
      const parts = ex && ex.some(([x, y]) => x !== 0 || y !== 0) ? rings(ex) : [];
      const isBed = (r: [number, number][]) => { const q = rectOf(r); return !!q && !!rect && q.x0 <= rect.x0 && q.y0 <= rect.y0 && q.x1 >= rect.x1 && q.y1 >= rect.y1; };
      if (parts.length === 2 && rect && isBed(parts[0]) && rectOf(parts[1])) {
        // A frame: everything but the inner rectangle is excluded, so that rectangle is the printable area.
        bed = rectOf(parts[1]);
      } else if (parts.length && parts.every((r) => simplePolygon(r))) {
        excluded = parts;
      } else if (parts.length) {
        // Not readable as simple shapes: replaced by the box around them — never smaller than
        // upstream's area. If that box takes a large part of the bed, the printer isn't offered.
        const all = parts.flat();
        const xs = all.map((q) => q[0]), ys = all.map((q) => q[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const bedArea = rect ? (rect.x1 - rect.x0) * (rect.y1 - rect.y0) : 0;
        if (!bedArea || (x1 - x0) * (y1 - y0) > 0.25 * bedArea) reasons.push("The excluded bed area in the profile isn't a simple shape Spoolroom can check against.");
        else excluded = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
      }
      const t = templateFacts(m, TEMPLATE_KEYS);
      if (t.forbidden.length) reasons.push(`The printer's own G-code templates contain ${t.forbidden.join(", ")}.`);
      if (t.textLines.length) reasons.push(`The printer's own G-code templates send lines that aren't commands (${t.textLines.slice(0, 2).map((l) => `“${l}”`).join(", ")}).`);

      // Processes (same vendor) compatible with this machine.
      const procIds: string[] = [];
      let unfit = 0;
      for (const pf of vendorProcesses) {
        const p = resolved.get(pf.path)!;
        const v = compatible(p.merged, mf.name, m);
        if (!v.ok) {
          if (v.unsupported) findings.push({ severity: "warning", code: "condition", subject: pf.path, detail: v.unsupported });
          continue;
        }
        const lh = layerOf(pf.name, p.merged);
        if (!(lh > 0)) continue;
        // Only processes this nozzle can print: layer and first layer at most 80 % of the nozzle
        // (the rule Studio applies to every slice, src/lib/slicing/settings/validate.ts).
        const first = num(p.merged.initial_layer_print_height) || lh;
        if (lh > 0.8 * num(nozzles[0]) + 1e-9 || first > 0.8 * num(nozzles[0]) + 1e-9) { unfit++; continue; }
        const id = `${slug(vendor)}/${slug(pf.name)}`;
        processes[id] ??= { id, name: pf.name, label: processLabel(pf.name), layerHeight: lh, path: pf.path, chain: chainOf(p) };
        procIds.push(id);
      }
      procIds.sort((a, b) => processes[a].layerHeight - processes[b].layerHeight || (processes[a].name < processes[b].name ? -1 : 1));
      const dp = text(m.default_print_profile).trim();
      const defaultProcess = procIds.find((id) => processes[id].name === dp) ?? procIds.slice().sort((a, b) => Math.abs(processes[a].layerHeight - 0.5 * num(nozzles[0])) - Math.abs(processes[b].layerHeight - 0.5 * num(nozzles[0])))[0] ?? null;
      if (!procIds.length) reasons.push(unfit ? `No upstream print profile fits the ${num(nozzles[0])} mm nozzle: every one has a layer or first layer above 80 % of it.` : "No print (process) profile upstream is compatible with it.");

      // Filaments: the machine's own default first, then the vendor's tuned generics, then (for
      // PLA, PETG and TPU only) the shared library's generic.
      const defaults = new Set((Array.isArray(m.default_filament_profile) ? m.default_filament_profile : [m.default_filament_profile]).map(String));
      const materials: ImportedVariant["materials"] = {};
      const materialReasons: ImportedVariant["materialReasons"] = {};
      for (const mat of CATALOG_MATERIALS) {
        const cands = filamentPool.filter((ff) => {
          const r = resolved.get(ff.path)!;
          return text(r.merged.filament_type).trim().toUpperCase() === mat && compatible(r.merged, mf.name, m).ok;
        });
        const rank = (ff: UpstreamFile) => {
          const own = ff.vendor === vendor;
          const generic = /generic/i.test(ff.name);
          const cp = resolved.get(ff.path)!.merged.compatible_printers;
          const listed = Array.isArray(cp) && (cp as string[]).includes(mf.name);
          return [defaults.has(ff.name) && own ? 0 : 1, own && generic ? 0 : 1, own ? 0 : 1, listed ? 0 : 1, /^Generic .* @System$/.test(ff.name) ? 0 : 1, ff.name.length, ff.name] as const;
        };
        const pick = cands
          .filter((ff) => (ff.vendor === vendor ? /generic/i.test(ff.name) || defaults.has(ff.name) : /^Generic .* @System$/.test(ff.name) && LIBRARY_FALLBACK.includes(mat)))
          .sort((a, b) => {
            const x = rank(a), y = rank(b);
            for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
            return 0;
          })[0];
        if (!pick) {
          materialReasons[mat] = LIBRARY_FALLBACK.includes(mat) ? `No ${mat} profile upstream is compatible with this printer.` : `The printer's vendor ships no ${mat} profile for it.`;
          continue;
        }
        const r = resolved.get(pick.path)!;
        const id = `${slug(pick.vendor)}/${slug(pick.name)}`;
        if (!filaments[id]) {
          const f = r.merged;
          const bedTemps: Record<string, number> = {};
          for (const k of Object.values(BED_TEMP_KEY)) {
            for (const kk of [k, `${k}_initial_layer`]) if (Number.isFinite(num(f[kk]))) bedTemps[kk] = num(f[kk]);
          }
          filaments[id] = {
            id, name: pick.name, material: mat, vendorTuned: pick.vendor === vendor, path: pick.path, chain: chainOf(r),
            nozzleTemp: num(f.nozzle_temperature), nozzleRange: [num(f.nozzle_temperature_range_low), num(f.nozzle_temperature_range_high)],
            density: num(f.filament_density), diameter: num(f.filament_diameter), bedTemps,
            templateCommands: templateFacts(f, ["filament_start_gcode", "filament_end_gcode"]).commands,
          };
        }
        materials[mat] = id;
      }
      if (!materials.PLA) reasons.push("No PLA profile upstream is compatible with it.");

      const model = text(m.printer_model).trim() || mf.name;
      const modelFile = get(up, vendor, "machine_model", model);
      let id = slug(mf.name);
      if (usedIds.has(id) && usedIds.get(id) !== mf.path) id = slug(`${vendor}-${mf.name}`);
      usedIds.set(id, mf.path);
      const plaDiameter = materials.PLA ? filaments[materials.PLA].diameter : NaN;
      variants.push({
        id, name: mf.name, vendor, vendorName: VENDOR_NAMES[vendor] ?? vendor, model, modelId: slug(model), path: mf.path,
        nozzle: num(nozzles[0]), bed, maxZ, excluded, flavor, extruders,
        filamentDiameter: Number.isFinite(plaDiameter) ? plaDiameter : 1.75,
        chain: reasons.length ? chain.map((f) => f.sha256) : chainOf({ chain }),
        processes: reasons.length ? [] : procIds, defaultProcess: reasons.length ? null : defaultProcess,
        materials: reasons.length ? {} : materials, materialReasons,
        safety: {
          templateCommands: t.commands, templateMoves: t.moves,
          maxSpeedXY: Math.min(num(m.machine_max_speed_x) || 0, num(m.machine_max_speed_y) || 0) || 0,
          maxAccel: num(m.machine_max_acceleration_extruding) || 0,
          layerHeight: { min: num(m.min_layer_height) || 0.07, max: num(m.max_layer_height) || num(nozzles[0]) * 0.75 },
          bedType: bedTypeOf(m),
          relativeE: m.use_relative_e_distances === undefined ? true : ["1", "true"].includes(text(m.use_relative_e_distances).trim().toLowerCase()),
          startMacro: t.startMacro,
          ...(t.nozzleC ? { templateNozzleC: t.nozzleC } : {}),
          ...(t.bedC ? { templateBedC: t.bedC } : {}),
        },
        popular: POPULAR_MODELS.includes(model) || (modelFile ? POPULAR_MODELS.includes(modelFile.name) : false),
        candidate: reasons.length === 0,
        reasons,
      });
      void modelFile;
    }
  }
  // Only files that candidates need are published; drop processes/filaments no candidate uses.
  const usedProc = new Set(variants.flatMap((v) => v.processes));
  const usedFil = new Set(variants.flatMap((v) => Object.values(v.materials)));
  for (const k of Object.keys(processes)) if (!usedProc.has(k)) delete processes[k];
  for (const k of Object.keys(filaments)) if (!usedFil.has(k)) delete filaments[k];
  const needed = new Set([...variants.filter((v) => v.candidate).flatMap((v) => v.chain), ...Object.values(processes).flatMap((p) => p.chain), ...Object.values(filaments).flatMap((f) => f.chain)]);
  for (const k of Object.keys(files)) if (!needed.has(k)) delete files[k];

  variants.sort((a, b) => (a.vendorName.localeCompare(b.vendorName) || a.model.localeCompare(b.model) || a.nozzle - b.nozzle || a.name.localeCompare(b.name)));
  findings.sort((a, b) => `${a.code}${a.subject}`.localeCompare(`${b.code}${b.subject}`));
  const sorted = <T,>(o: Record<string, T>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return {
    kind: "spoolroom-profile-import",
    upstream: REGISTRY_UPSTREAM,
    counts: {
      vendors: up.vendors.length - 1,
      presetFiles: up.files.length,
      machineModels: up.files.filter((f) => f.kind === "machine_model").length,
      machineVariants: variants.length,
      candidates: variants.filter((v) => v.candidate).length,
      rejected: variants.filter((v) => !v.candidate).length,
      processes: Object.keys(processes).length,
      filaments: Object.keys(filaments).length,
      publishedFiles: Object.keys(files).length,
      findings: findings.length,
    },
    findings,
    variants,
    processes: sorted(processes),
    filaments: sorted(filaments),
    files: sorted(files),
  };
}

function main() {
  const { archive, tree } = args();
  if (!archive && !tree) throw new Error("Pass --archive <orcaslicer-v2.4.2.tar.gz> (or --tree <resources/profiles> for development).");
  const src = archive ? treeFromArchive(archive) : { root: tree!, cleanup: () => {} };
  try {
    const up = loadUpstream(src.root);
    if (REGISTRY_UPSTREAM.treeSha256 && up.treeSha256 !== REGISTRY_UPSTREAM.treeSha256) throw new Error(`Profile tree hashes to ${up.treeSha256}, not the pinned ${REGISTRY_UPSTREAM.treeSha256}.`);
    const result = importTree(up);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, "import.json"), `${JSON.stringify(result, null, 1)}\n`);
    const fdir = join(PUBLIC_DIR, "f");
    rmSync(fdir, { recursive: true, force: true });
    mkdirSync(fdir, { recursive: true });
    const bySha = new Map(up.files.map((f) => [f.sha256, f]));
    for (const sha of Object.keys(result.files)) writeFileSync(join(fdir, `${sha}.json`), bySha.get(sha)!.bytes);
    console.log(`tree ${up.treeSha256}`);
    console.log(JSON.stringify(result.counts));
    const reasons = new Map<string, number>();
    for (const v of result.variants) for (const r of v.reasons) reasons.set(r.replace(/“[^”]*”|\d+(\.\d+)?/g, "…"), (reasons.get(r.replace(/“[^”]*”|\d+(\.\d+)?/g, "…")) ?? 0) + 1);
    for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(4)}  ${r.slice(0, 150)}`);
    void existsSync;
  } finally {
    src.cleanup();
  }
}

if (/[\\/]import\.ts$/.test(process.argv[1] ?? "")) main();

/** No repeated vertex (apart from a closing one) and no two non-adjacent edges crossing. */
export function simplePolygon(pts: [number, number][]): boolean {
  const p = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? pts.slice(0, -1) : pts;
  if (p.length < 3 || new Set(p.map(([x, y]) => `${x},${y}`)).size !== p.length) return false;
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const [a, b, c, d] = [p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]];
    if (Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) < 0 && Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) < 0) return false;
  }
  return true;
}

/**
 * Imports OrcaSlicer presets as a printer profile (docs/PRINTER_REGISTRY.md). Accepts preset JSON
 * files (machine, process, filament — user presets included), printer and filament bundles
 * (.orca_printer, .orca_filament, .zip) and Spoolroom's own profile exports.
 *
 * Files are untrusted: they are parsed as data only, with size limits; nothing in them is run or
 * fetched. `inherits` resolves against the pinned OrcaSlicer catalog (or other presets in the same
 * import), never the network beyond Spoolroom's own catalog files. Post-processing scripts and
 * network-upload settings are removed and reported. The result goes through checkProfile — the
 * same rules as catalog printers — and is always experimental.
 */
import { ZipReader } from "@/lib/mesh/zip";
import { catalogFile, loadCatalogIndex, loadChain, loadPresetNames, loadVariantDetail } from "@/lib/printers/registry/client";
import { compatible } from "@/lib/printers/registry/compat";
import { mergeChain, type Config } from "@/lib/printers/registry/derive";
import { text, type Json } from "@/lib/printers/registry/classify";
import { CATALOG_MATERIALS, type CatalogIndex, type CatalogMaterial, type CatalogVariantDetail, type PresetNames } from "@/lib/printers/registry/types";
import { checkProfile, materialOf, newId, PROFILE_SCHEMA, type ProfileFilament, type UserProfile } from "./profile";
import { cleanProfile, isProfileExport } from "./store";

export interface ImportFile {
  name: string;
  bytes: Uint8Array;
}

export interface ImportReport {
  /** The profile to save (null when nothing usable could be built). */
  profile: UserProfile | null;
  /** It passes every check and can slice (still experimental). */
  usable: boolean;
  imported: string[];
  /** Presets the files refer to that couldn't be found. */
  missing: string[];
  /** Settings and presets left out, and why. */
  unsupported: string[];
  /** Blocking problems (the profile is saved only after they're fixed, or not at all). */
  issues: string[];
  warnings: string[];
}

/** Catalog access (injectable for tests). */
export interface ImportDeps {
  names: () => Promise<PresetNames>;
  chain: (shas: readonly string[]) => Promise<Config>;
  index: () => Promise<CatalogIndex>;
  detail: (sha: string) => Promise<CatalogVariantDetail>;
  /** One pinned upstream file as published (metadata included). */
  file: (sha: string) => Promise<Json>;
}
const CATALOG: ImportDeps = {
  names: loadPresetNames, chain: loadChain, index: loadCatalogIndex, detail: loadVariantDetail,
  file: async (sha) => JSON.parse(await catalogFile(sha)) as Json,
};

const MAX_FILE = 8 * 1048576;
const MAX_PRESET = 2 * 1048576;
const MAX_PRESETS = 120;
const MAX_DEPTH = 24;
const TYPES = ["machine", "process", "filament"] as const;
type PresetType = (typeof TYPES)[number];
interface Preset { type: PresetType; name: string; inherits: string; raw: Json; file: string }

/** Settings that run programs or reach the network: never kept. */
const REMOVED = /^(post_process|print_host.*|printhost_.*|host_type|bbl_use_printhost|upload_.*)$/;
const KEY = /^[a-z][a-z0-9_]{0,79}$/;
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const nonEmpty = (v: unknown) => (Array.isArray(v) ? v.some((x) => String(x).trim() !== "") : String(v ?? "").trim() !== "");

/** Keeps string and string-array values with plausible keys; drops the rest (reported). */
function sanitize(raw: Json, label: string, dropped: string[]): Json {
  const out: Json = {};
  const removed: string[] = [], odd: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!KEY.test(k)) { odd.push(k.slice(0, 40)); continue; }
    if (REMOVED.test(k)) { if (nonEmpty(v)) removed.push(k); continue; }
    const ok = typeof v === "string" ? v.length <= 65536 : Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "string" && x.length <= 65536);
    if (ok) out[k] = v;
    else odd.push(k);
  }
  if (removed.length) dropped.push(`${label}: ${removed.join(", ")} removed — Spoolroom doesn't run post-processing scripts or upload to printers.`);
  if (odd.length) dropped.push(`${label}: ${odd.length} setting${odd.length === 1 ? "" : "s"} with values Spoolroom can't read (${odd.slice(0, 4).join(", ")}${odd.length > 4 ? ", …" : ""}).`);
  return out;
}

const decoder = new TextDecoder("utf-8", { fatal: false });
function parseJson(bytes: Uint8Array, name: string, problems: string[]): unknown {
  if (bytes.length > MAX_PRESET) { problems.push(`${name} is too large for a preset.`); return null; }
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    problems.push(`${name} isn't valid JSON.`);
    return null;
  }
}

/** Every preset document in the files (bundles unpacked), plus any Spoolroom export. */
function collect(files: ImportFile[], problems: string[]): { presets: Preset[]; exported: unknown[] } {
  const docs: { doc: unknown; file: string }[] = [];
  for (const f of files) {
    if (f.bytes.length > MAX_FILE) { problems.push(`${f.name} is larger than 8 MB — not a printer profile.`); continue; }
    const zip = f.bytes.length > 4 && f.bytes[0] === 0x50 && f.bytes[1] === 0x4b;
    if (zip) {
      try {
        const z = new ZipReader(f.bytes, { maxEntries: 400, maxEntryBytes: MAX_PRESET, maxTotalBytes: 32 * 1048576, maxRatio: 100 });
        for (const e of z.entries.values()) {
          if (!/\.json$/i.test(e.name) || /bundle_structure\.json$/i.test(e.name)) continue;
          docs.push({ doc: parseJson(z.read(e.name), e.name, problems), file: `${f.name} › ${e.name}` });
        }
      } catch {
        problems.push(`${f.name} isn't a readable OrcaSlicer bundle.`);
      }
    } else docs.push({ doc: parseJson(f.bytes, f.name, problems), file: f.name });
  }
  const presets: Preset[] = [];
  const exported: unknown[] = [];
  for (const { doc, file } of docs) {
    if (isProfileExport(doc)) { exported.push(doc.profile); continue; }
    if (!isObj(doc)) continue;
    const type = TYPES.find((t) => t === doc.type);
    const name = typeof doc.name === "string" ? doc.name.trim().slice(0, 160) : "";
    if (!type || !name) { problems.push(`${file} isn't an OrcaSlicer machine, process or filament preset.`); continue; }
    if (presets.length >= MAX_PRESETS) { problems.push(`More than ${MAX_PRESETS} presets — the rest were skipped.`); break; }
    presets.push({ type, name, inherits: typeof doc.inherits === "string" ? doc.inherits.trim() : "", raw: doc, file });
  }
  return { presets, exported };
}

interface Resolved {
  config: Json;
  /** Upstream ancestors, nearest first (catalog names). */
  ancestors: string[];
  vendor: string | null;
  /** The nearest layer's compatibility fields (metadata the merge drops). */
  compat: Json;
  missing: string | null;
}

async function resolve(p: Preset, local: Preset[], deps: ImportDeps, names: PresetNames | null, preferVendor: string | null, dropped: string[]): Promise<Resolved> {
  const layers: Json[] = [sanitize(p.raw, `“${p.name}”`, dropped)];
  const compat: Json = {};
  const takeCompat = (j: Json) => {
    if (compat.compatible_printers === undefined && Array.isArray(j.compatible_printers) && j.compatible_printers.length) compat.compatible_printers = j.compatible_printers;
    if (compat.compatible_printers_condition === undefined && typeof j.compatible_printers_condition === "string" && j.compatible_printers_condition.trim()) compat.compatible_printers_condition = j.compatible_printers_condition;
  };
  takeCompat(p.raw);
  let parent = p.inherits;
  const seen = new Set([p.name]);
  // First the import's own presets (a user preset built on another user preset)…
  while (parent && !seen.has(parent) && seen.size < MAX_DEPTH) {
    const l = local.find((x) => x.type === p.type && x.name === parent);
    if (!l) break;
    seen.add(parent);
    layers.push(sanitize(l.raw, `“${l.name}”`, dropped));
    takeCompat(l.raw);
    parent = l.inherits;
  }
  // …then the pinned OrcaSlicer catalog.
  const shas: string[] = [];
  const ancestors: string[] = [];
  let vendor: string | null = null;
  let missing: string | null = null;
  if (parent) {
    if (!names) missing = parent;
    else {
      let n = parent;
      while (n && ancestors.length < MAX_DEPTH) {
        const cands = names.presets.filter((x) => x.t === p.type && x.n === n);
        const hit = cands.find((x) => x.v === (vendor ?? preferVendor)) ?? cands.find((x) => x.v === "OrcaFilamentLibrary") ?? cands[0];
        if (!hit) { if (!ancestors.length) missing = n; break; }
        vendor ??= hit.v;
        ancestors.push(hit.n);
        shas.push(hit.s);
        n = hit.i;
      }
    }
  }
  const base = shas.length ? await deps.chain([...shas].reverse()) : {};
  // Compatibility is metadata the merge drops: read it from the nearest upstream file that has it.
  for (const s of shas) {
    if (Object.keys(compat).length) break;
    const raw = await deps.file(s).catch(() => null);
    if (raw) takeCompat(raw);
  }
  const config = mergeChain([base as Config, ...[...layers].reverse() as Config[]]) as Json;
  return { config, ancestors, vendor, compat, missing };
}

/** Builds a profile from OrcaSlicer files and reports what happened. */
export async function importProfile(files: ImportFile[], deps: ImportDeps = CATALOG): Promise<ImportReport> {
  const report: ImportReport = { profile: null, usable: false, imported: [], missing: [], unsupported: [], issues: [], warnings: [] };
  const { presets, exported } = collect(files, report.issues);

  // A Spoolroom export: re-checked exactly like anything else.
  if (exported.length) {
    const p = cleanProfile(exported[0]);
    if (!p) { report.issues.push("This Spoolroom profile file is damaged or from a newer version."); return report; }
    const now = new Date().toISOString();
    const profile: UserProfile = { ...p, id: newId(), rev: 0, createdAt: now, updatedAt: now };
    const check = checkProfile(profile);
    report.imported.push(`Spoolroom printer profile “${p.name}” (${p.filaments.map((f) => f.material).join(", ") || "no materials"})`);
    report.issues.push(...check.errors);
    report.warnings.push(...check.warnings);
    return { ...report, profile, usable: !check.errors.length };
  }

  const machines = presets.filter((p) => p.type === "machine");
  if (!machines.length) {
    report.issues.push(presets.length ? "The files have no printer (machine) preset. Import the printer bundle, or the printer's preset together with these." : "No OrcaSlicer presets found in the files.");
    return report;
  }
  const names = presets.some((p) => p.inherits) ? await deps.names().catch(() => null) : null;
  if (presets.some((p) => p.inherits) && !names) report.warnings.push("The OrcaSlicer catalog couldn't be loaded, so inherited settings can't be resolved. Check your connection and try again.");

  // The machine: the first one (a bundle has one); others are reported.
  const mp = machines[0];
  if (machines.length > 1) report.unsupported.push(`One printer per profile: using “${mp.name}”, skipped ${machines.slice(1).map((m) => `“${m.name}”`).join(", ")}.`);
  const machine = await resolve(mp, presets, deps, names, null, report.unsupported);
  if (machine.missing) report.missing.push(`Printer “${mp.name}” inherits “${machine.missing}”, which isn't in OrcaSlicer 2.4.2's presets or in the files.`);
  report.imported.push(`Printer: ${mp.name}${machine.ancestors.length ? ` (based on ${machine.ancestors[0]})` : ""}`);
  const vendor = machine.vendor;
  const allNames = [mp.name, ...machine.ancestors];
  const isCompatible = (c: Json) => allNames.some((n) => compatible(c, n, machine.config).ok);

  // The catalog printer this one is built on: supplies a print profile and materials the files lack.
  let parent: CatalogVariantDetail | null = null;
  if (machine.ancestors.length) {
    const idx = await deps.index().catch(() => null);
    const e = idx?.entries.find((x) => machine.ancestors.includes(x.name) && x.detail);
    if (e?.detail) parent = await deps.detail(e.detail).catch(() => null);
  }

  // Process: the first compatible one in the files, else the parent's default.
  let process: { name: string; config: Json } | null = null;
  for (const pp of presets.filter((p) => p.type === "process")) {
    const r = await resolve(pp, presets, deps, names, vendor, report.unsupported);
    if (r.missing) { report.missing.push(`Print profile “${pp.name}” inherits “${r.missing}”, which isn't available.`); continue; }
    if (!isCompatible(r.compat)) { report.unsupported.push(`Print profile “${pp.name}” isn't marked compatible with this printer — skipped.`); continue; }
    if (process) { report.unsupported.push(`One print profile per printer: using “${process.name}”, skipped “${pp.name}”.`); continue; }
    process = { name: pp.name, config: r.config };
    report.imported.push(`Print profile: ${pp.name}`);
  }
  if (!process && parent) {
    const proc = parent.processes.find((x) => x.id === parent!.defaultProcess) ?? parent.processes[0];
    if (proc) {
      process = { name: proc.name, config: (await deps.chain(proc.chain)) as Json };
      report.imported.push(`Print profile: ${proc.name} (from the catalog — none in the files)`);
    }
  }
  if (!process) report.missing.push("No print (process) profile: import one together with the printer.");

  // Filaments: one per material Spoolroom slices; others are reported, never silently dropped.
  const filaments: ProfileFilament[] = [];
  for (const fp of presets.filter((p) => p.type === "filament")) {
    const r = await resolve(fp, presets, deps, names, vendor, report.unsupported);
    if (r.missing) { report.missing.push(`Filament “${fp.name}” inherits “${r.missing}”, which isn't available.`); continue; }
    const mat = materialOf(r.config);
    if (!mat) { report.unsupported.push(`Filament “${fp.name}” is ${text(r.config.filament_type).trim() || "an unknown material"} — Spoolroom slices ${CATALOG_MATERIALS.join(", ")}.`); continue; }
    if (!isCompatible(r.compat)) { report.unsupported.push(`Filament “${fp.name}” isn't marked compatible with this printer — skipped.`); continue; }
    if (filaments.some((f) => f.material === mat)) { report.unsupported.push(`One ${mat} profile per printer: skipped “${fp.name}”.`); continue; }
    filaments.push({ material: mat, name: fp.name, config: r.config });
    report.imported.push(`Filament: ${fp.name} (${mat})`);
  }
  if (parent) {
    const added: CatalogMaterial[] = [];
    for (const m of CATALOG_MATERIALS) {
      const f = parent.materials[m];
      if (!f || filaments.some((x) => x.material === m)) continue;
      filaments.push({ material: m, name: f.name, config: (await deps.chain(f.chain)) as Json });
      added.push(m);
    }
    if (added.length) report.imported.push(`Materials from the catalog: ${added.join(", ")}`);
  }

  const now = new Date().toISOString();
  const profile: UserProfile = {
    v: PROFILE_SCHEMA, id: newId(), rev: 0, name: mp.name, manufacturer: vendor ?? "",
    source: { kind: "imported", from: mp.name, ...(vendor ? { vendor } : {}) },
    createdAt: now, updatedAt: now,
    machine: machine.config,
    process: process ?? { name: "(none)", config: {} },
    filaments,
  };
  const check = checkProfile(profile);
  report.issues.push(...check.errors);
  report.warnings.push(...check.warnings);
  report.usable = !report.issues.length && !machine.missing && !!process;
  report.profile = profile;
  return report;
}

/** A new custom profile started from a catalog printer (its machine, default print profile and materials). */
export async function profileFromCatalog(entryId: string, deps: ImportDeps = CATALOG): Promise<UserProfile> {
  const idx = await deps.index();
  const e = idx.entries.find((x) => x.id === entryId && x.detail && x.status !== "unsupported");
  if (!e?.detail) throw new Error("That printer can't be used as a starting point.");
  const d = await deps.detail(e.detail);
  const proc = d.processes.find((x) => x.id === d.defaultProcess) ?? d.processes[0];
  const [machine, process] = await Promise.all([deps.chain(d.chain), deps.chain(proc.chain)]);
  const filaments: ProfileFilament[] = [];
  for (const m of CATALOG_MATERIALS) {
    const f = d.materials[m];
    if (f) filaments.push({ material: m, name: f.name, config: (await deps.chain(f.chain)) as Json });
  }
  const now = new Date().toISOString();
  return {
    v: PROFILE_SCHEMA, id: newId(), rev: 0, name: `My ${e.displayName}`, manufacturer: "",
    source: { kind: "custom", from: e.name, vendor: e.vendor },
    createdAt: now, updatedAt: now,
    machine: machine as Json, process: { name: proc.name, config: process as Json }, filaments,
  };
}

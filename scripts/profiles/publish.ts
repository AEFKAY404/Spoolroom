/**
 * Printer registry, step 3 of 3 (docs/PRINTER_REGISTRY.md):
 *
 *   npm run profiles:publish
 *
 * Turns the import report and the harness results into the catalog the app reads:
 *
 *  - an entry per upstream printer + nozzle, with its status. A variant is "experimental" only
 *    when every slice the harness planned for it passed: its default process with its lead
 *    material, and — for the model's representative nozzle — every scenario. Materials and
 *    processes are offered only where their own slice passed. Nothing is ever "validated" here:
 *    that requires recorded supervised prints.
 *  - a detail file per offered variant (chains, safety facts, processes, materials);
 *  - the index, content-addressed like the upstream files, pinned by SHA-256 in
 *    src/lib/printers/registry/pinned.ts;
 *  - docs/PRINTER_COMPATIBILITY.md, the per-printer matrix.
 *
 * Refuses to publish when a planned slice has no result (an incomplete harness run).
 * Deterministic: the same inputs give byte-identical outputs.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REGISTRY_UPSTREAM } from "../../src/lib/printers/registry/upstream";
import type { CatalogEntry, CatalogFilament, CatalogIndex, CatalogMaterial, CatalogProcess, CatalogVariantDetail, FirmwareFamily, PresetNames } from "../../src/lib/printers/registry/types";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { CATALOG_VERSION, isMultiTool, leadMaterial, MM_SCENARIOS, plan, REVIEWED_SV06, representatives, SCENARIOS, type Outcome } from "./harness";
import { OUT_DIR, POPULAR_MODELS, PUBLIC_DIR, type ImportResult, type ImportedVariant } from "./import";
import { displayNames } from "./lib/naming";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const key = (variant: string, material: string, scenario: string, process: string) => `${variant}\u0000${material}\u0000${scenario}\u0000${process}`;

/** Stable JSON: object keys sorted, so the bytes depend only on the content. */
function stable(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(sort) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, y]) => [k, sort(y)])) : x;
  return JSON.stringify(sort(v));
}

const DEV = process.argv.includes("--dev-progress");

function loadResults(): Map<string, Outcome> {
  if (DEV) {
    // Development only: an in-progress harness run, missing slices counted as failed. The
    // release check refuses this output (index.json records it).
    const out = new Map<string, Outcome>();
    for (const f of readdirSync(OUT_DIR).filter((x) => x.startsWith(".harness-progress"))) {
      for (const line of readFileSync(join(OUT_DIR, f), "utf8").split("\n")) if (line.trim()) {
        const r = JSON.parse(line) as Outcome;
        out.set(key(r.variant, r.material, r.scenario, r.process), r);
      }
    }
    return out;
  }
  const files = readdirSync(OUT_DIR).filter((f) => /^harness(-\d+)?\.json$/.test(f));
  if (!files.length) throw new Error("No harness results: run npm run profiles:harness first.");
  const out = new Map<string, Outcome>();
  for (const f of files) {
    const doc = JSON.parse(readFileSync(join(OUT_DIR, f), "utf8")) as { engine: string; catalogVersion: string; results: Outcome[] };
    if (doc.engine !== ORCAWASM.build) throw new Error(`${f} was produced with engine ${doc.engine}, not ${ORCAWASM.build}.`);
    if (doc.catalogVersion !== CATALOG_VERSION) throw new Error(`${f} is for catalog ${doc.catalogVersion}, not ${CATALOG_VERSION}.`);
    for (const r of doc.results) out.set(key(r.variant, r.material, r.scenario, r.process), r);
  }
  return out;
}

/** The first failure of a slice, phrased for the compatibility table. */
const why = (o: Outcome) => o.failures[0]?.replace(/\s+/g, " ").slice(0, 240) ?? "failed";

function main() {
  const imp = JSON.parse(readFileSync(join(OUT_DIR, "import.json"), "utf8")) as ImportResult;
  const results = loadResults();
  const names = displayNames(imp.variants);
  const reps = representatives(imp.variants);
  const missing = plan(imp).filter((c) => !results.has(key(c.variant.id, c.material, c.scenario, c.process ?? c.variant.defaultProcess ?? "")));
  if (missing.length && DEV) {
    for (const c of missing) results.set(key(c.variant.id, c.material, c.scenario, c.process ?? c.variant.defaultProcess ?? ""), { variant: c.variant.id, material: c.material, scenario: c.scenario, process: c.process ?? c.variant.defaultProcess ?? "", ok: false, failures: ["not sliced yet (development catalog)"], warnings: [], commands: [] });
  } else if (missing.length) throw new Error(`${missing.length} planned slice(s) have no harness result (first: ${missing[0].variant.id} ${missing[0].material} ${missing[0].scenario}). Re-run the harness.`);
  const get = (v: ImportedVariant, m: string, s: string, p = v.defaultProcess ?? "") => results.get(key(v.id, m, s, p));

  // A model's scenario results come from its representative nozzle and apply to every nozzle.
  const modelFailure = new Map<string, string>();
  for (const v of imp.variants) {
    if (!reps.has(v.id)) continue;
    const mats = Object.keys(v.materials) as CatalogMaterial[];
    const lead = v.id === REVIEWED_SV06 ? "PLA" : leadMaterial(mats);
    if (!lead) continue;
    for (const s of SCENARIOS) {
      const o = get(v, lead, s);
      if (o && !o.ok) {
        modelFailure.set(v.modelId, `The ${s.replace(/-/g, " ")} test slice on the ${v.nozzle} mm nozzle failed: ${why(o)}`);
        break;
      }
    }
  }

  const fDir = join(PUBLIC_DIR, "f");
  mkdirSync(fDir, { recursive: true });
  const publish = (text: string) => {
    const h = sha(text);
    const p = join(fDir, `${h}.json`);
    if (!existsSync(p)) writeFileSync(p, text);
    return h;
  };

  const entries: CatalogEntry[] = [];
  for (const v of imp.variants) {
    const firmware: CatalogEntry["firmware"] = v.flavor === "marlin" || v.flavor === "marlin2" || v.flavor === "klipper" ? v.flavor : "other";
    const base: CatalogEntry = {
      id: v.id,
      name: v.name,
      displayName: names.get(v.id) ?? v.name,
      vendor: v.vendorName,
      model: v.model,
      modelId: v.modelId,
      nozzle: v.nozzle,
      volume: [v.bed ? v.bed.x1 - v.bed.x0 : 0, v.bed ? v.bed.y1 - v.bed.y0 : 0, v.maxZ],
      firmware,
      status: "unsupported",
      reasons: [],
      materials: [],
      popular: v.popular,
    };
    if (!v.candidate) {
      entries.push({ ...base, reasons: v.reasons });
      continue;
    }
    if (v.id === REVIEWED_SV06) {
      // The reviewed SV06 path (SV06_SLICING): unchanged, still experimental.
      const mats = (["PLA", "PETG", "TPU", "ABS", "ASA"] as CatalogMaterial[]).filter((m) => get(v, m, "cube")?.ok);
      const fail = modelFailure.get(v.modelId);
      entries.push(fail || !mats.includes("PLA") ? { ...base, reasons: [fail ?? "The PLA test slice failed."] } : { ...base, status: "experimental", materials: mats, reviewed: true });
      continue;
    }
    const mats = Object.keys(v.materials) as CatalogMaterial[];
    const lead = leadMaterial(mats);
    const leadCube = lead ? get(v, lead, "cube") : undefined;
    const fail = modelFailure.get(v.modelId) ?? (!lead ? "No material profile is available for it." : !leadCube?.ok ? `The ${lead} test slice failed: ${leadCube ? why(leadCube) : "no result"}` : null);
    if (fail) {
      entries.push({ ...base, reasons: [fail] });
      continue;
    }
    const materials: CatalogVariantDetail["materials"] = {};
    const materialReasons: CatalogVariantDetail["materialReasons"] = { ...v.materialReasons };
    for (const m of mats) {
      const o = get(v, m, "cube")!;
      if (!o.ok) {
        materialReasons[m] = `The ${m} test slice failed: ${why(o)}`;
        continue;
      }
      const f = imp.filaments[v.materials[m]!];
      const cf: CatalogFilament = { id: f.id, name: f.name, material: f.material, vendorTuned: f.vendorTuned, chain: f.chain, nozzleRange: f.nozzleRange, density: f.density, templateCommands: f.templateCommands };
      materials[m] = cf;
    }
    const processes: CatalogProcess[] = [];
    for (const pid of [v.defaultProcess!, ...v.processes.filter((p) => p !== v.defaultProcess)]) {
      const o = get(v, lead!, "cube", pid);
      if (!o?.ok) continue;
      const p = imp.processes[pid];
      processes.push({ id: p.id, name: p.name, label: p.label, layerHeight: p.layerHeight, chain: p.chain });
    }
    const detail: CatalogVariantDetail = {
      kind: "spoolroom-printer-detail",
      catalogVersion: CATALOG_VERSION,
      id: v.id,
      name: v.name,
      displayName: base.displayName,
      model: v.model,
      nozzle: v.nozzle,
      bed: v.bed!,
      maxZ: v.maxZ,
      excluded: v.excluded,
      firmware: firmware as FirmwareFamily,
      filamentDiameter: v.filamentDiameter,
      chain: v.chain,
      safety: v.safety,
      defaultProcess: v.defaultProcess!,
      processes,
      ...(isMultiTool(v) ? { multiMaterial: (() => {
        const bad = MM_SCENARIOS.map((s) => get(v, lead!, s)).find((o) => !o?.ok);
        return bad ? { qualified: false, reason: `The multi-material test slice (${bad.scenario}) failed: ${why(bad)}` } : { qualified: true };
      })() } : {}),
      materials,
      materialReasons,
    };
    entries.push({ ...base, status: "experimental", materials: (Object.keys(materials) as CatalogMaterial[]).sort(), detail: publish(stable(detail)) });
  }
  entries.sort((a, b) => a.vendor.localeCompare(b.vendor, "en") || a.model.localeCompare(b.model, "en") || a.nozzle - b.nozzle || a.name.localeCompare(b.name, "en"));

  const exp = entries.filter((e) => e.status === "experimental");
  const index: CatalogIndex = {
    kind: "spoolroom-printer-catalog",
    schema: 1,
    version: CATALOG_VERSION,
    upstream: { project: "OrcaSlicer", tag: REGISTRY_UPSTREAM.tag, commit: REGISTRY_UPSTREAM.commit, archiveSha256: REGISTRY_UPSTREAM.archive.sha256, treeSha256: REGISTRY_UPSTREAM.treeSha256, license: REGISTRY_UPSTREAM.license },
    engine: { build: ORCAWASM.build },
    counts: {
      vendors: new Set(entries.map((e) => e.vendor)).size,
      models: new Set(entries.map((e) => e.modelId)).size,
      variants: entries.length,
      experimentalModels: new Set(exp.map((e) => e.modelId)).size,
      experimentalVariants: exp.length,
      validatedVariants: 0,
    },
    vendors: [...new Set(entries.map((e) => e.vendor))].sort((a, b) => a.localeCompare(b, "en")),
    entries,
  };
  // Every upstream preset by name (for importing a user's OrcaSlicer presets, which name the
  // preset they inherit from). Content-addressed and pinned through the index like everything else.
  const presets: PresetNames["presets"] = [];
  for (const [sha, path] of Object.entries(imp.files as Record<string, string>)) {
    const j = JSON.parse(readFileSync(join(PUBLIC_DIR, "f", `${sha}.json`), "utf8")) as Record<string, unknown>;
    const t = String(j.type ?? "");
    if (typeof j.name !== "string" || !j.name || (t !== "machine" && t !== "process" && t !== "filament")) continue;
    presets.push({ n: j.name, t, v: path.split("/")[0], i: typeof j.inherits === "string" ? j.inherits : "", s: sha });
  }
  presets.sort((a, b) => a.t.localeCompare(b.t) || a.n.localeCompare(b.n, "en") || a.v.localeCompare(b.v, "en"));
  index.presets = publish(stable({ kind: "spoolroom-preset-names", catalogVersion: CATALOG_VERSION, presets } satisfies PresetNames));
  const text = stable(index);
  const indexSha = publish(text);
  writeFileSync(join(OUT_DIR, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
  writeFileSync(
    "src/lib/printers/registry/pinned.ts",
    `// Generated by scripts/profiles/publish.ts: do not edit.\n/** The printer catalog index the app loads, pinned by the SHA-256 of its bytes. */\nexport const CATALOG_PIN = ${JSON.stringify({ version: CATALOG_VERSION, sha256: indexSha, bytes: Buffer.byteLength(text), counts: index.counts, ...(DEV ? { development: true } : {}) }, null, 2)} as const;\n`,
  );
  writeFileSync("docs/PRINTER_COMPATIBILITY.md", report(index, imp));
  console.log(JSON.stringify({ index: indexSha, bytes: Buffer.byteLength(text), ...index.counts }));
}

function report(index: CatalogIndex, imp: ImportResult): string {
  const e = index.entries;
  const c = index.counts;
  const lines: string[] = [];
  lines.push(
    "# Printer compatibility",
    "",
    "Generated by `npm run profiles:publish` from the import report and the compatibility harness (docs/PRINTER_REGISTRY.md). Do not edit by hand.",
    "",
    `Catalog ${index.version} · OrcaSlicer ${index.upstream.tag} profiles (commit ${index.upstream.commit.slice(0, 7)}) · engine ${index.engine.build}`,
    "",
    "**Experimental** means every test slice the harness ran for that printer and nozzle produced G-code that passed Spoolroom's safety checks. It does not mean anyone printed with it. **Physically validated** requires recorded supervised prints; no printer in this catalog is.",
    "",
    "| | Count |",
    "|---|---|",
    `| Manufacturers in the upstream profiles | ${c.vendors} |`,
    `| Printer models | ${c.models} |`,
    `| Printer + nozzle variants | ${c.variants} |`,
    `| Models with at least one experimental variant | ${c.experimentalModels} |`,
    `| Experimental variants | ${c.experimentalVariants} |`,
    `| Physically validated variants | ${c.validatedVariants} |`,
    "",
    "Counts are of distinct upstream machine presets (one per printer and nozzle); aliases and duplicate names aren't counted twice.",
    "",
    "## Why printers are unsupported",
    "",
    "| Reason | Variants |",
    "|---|---|",
  );
  const reasons = new Map<string, number>();
  for (const x of e) if (x.status === "unsupported") for (const r of x.reasons.slice(0, 1)) {
    const k = r.replace(/\([^)]*\)/g, "(…)").replace(/: .*/, "").replace(/“[^”]*”/g, "…").replace(/\d+(\.\d+)? mm nozzle/, "N mm nozzle").slice(0, 140);
    reasons.set(k, (reasons.get(k) ?? 0) + 1);
  }
  for (const [r, n] of [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) lines.push(`| ${r} | ${n} |`);
  lines.push("", "## Commonly owned printers", "", "| Printer | Nozzle | Firmware | Status | Materials / reason |", "|---|---|---|---|---|");
  for (const x of e.filter((y) => y.popular)) lines.push(`| ${x.displayName} | ${x.nozzle} | ${x.firmware} | ${x.status} | ${x.status === "unsupported" ? x.reasons[0]?.replace(/\|/g, "/") ?? "" : x.materials.join(", ")} |`);
  lines.push("", "## By manufacturer", "", "| Manufacturer | Variants | Experimental |", "|---|---|---|");
  for (const v of index.vendors) {
    const all = e.filter((x) => x.vendor === v);
    lines.push(`| ${v} | ${all.length} | ${all.filter((x) => x.status === "experimental").length} |`);
  }
  lines.push("", `Popular set: ${POPULAR_MODELS.length} model names (scripts/profiles/import.ts). Import findings: ${imp.findings.length}.`, "");
  return lines.join("\n");
}

if (/[\\/]publish\.ts$/.test(process.argv[1] ?? "")) main();

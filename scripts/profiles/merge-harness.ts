/**
 * Merge a targeted harness rerun into the shard results (docs/PRINTER_REGISTRY.md):
 *
 *   npm run profiles:harness -- --shard 1/4 --out fix --only '<regex>'   (each shard)
 *   npm run profiles:merge -- fix
 *
 * Every rerun slice replaces the same slice (variant, material, scenario, process) in whichever
 * harness-N.json holds it; the shard files keep their plan order. A rerun slice that no shard
 * holds is an error (the rerun used a different plan). The rerun files are removed afterwards.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { CATALOG_VERSION, type Outcome } from "./harness";
import { OUT_DIR } from "./import";

const tag = process.argv[2];
if (!tag || !/^[a-z0-9]+$/.test(tag)) throw new Error("usage: merge-harness.ts <tag>");
const k = (o: Outcome) => `${o.variant}\u0000${o.material}\u0000${o.scenario}\u0000${o.process}`;
type Doc = { kind: string; engine: string; catalogVersion: string; results: Outcome[] };
const read = (f: string) => {
  const d = JSON.parse(readFileSync(join(OUT_DIR, f), "utf8")) as Doc;
  if (d.engine !== ORCAWASM.build || d.catalogVersion !== CATALOG_VERSION) throw new Error(`${f}: engine ${d.engine}, catalog ${d.catalogVersion}`);
  return d;
};

const reruns = readdirSync(OUT_DIR).filter((f) => new RegExp(`^harness-${tag}(-\\d+)?\\.json$`).test(f));
if (!reruns.length) throw new Error(`No harness-${tag}*.json`);
const fresh = new Map<string, Outcome>();
for (const f of reruns) for (const r of read(f).results) fresh.set(k(r), r);

let replaced = 0;
let changed = 0;
for (const f of readdirSync(OUT_DIR).filter((x) => /^harness(-\d+)?\.json$/.test(x)).sort()) {
  const d = read(f);
  d.results = d.results.map((r) => {
    const n = fresh.get(k(r));
    if (!n) return r;
    fresh.delete(k(r));
    replaced++;
    if (JSON.stringify(n) !== JSON.stringify(r)) changed++;
    return n;
  });
  writeFileSync(join(OUT_DIR, f), `${JSON.stringify(d, null, 1)}\n`);
}
if (fresh.size) throw new Error(`${fresh.size} rerun slice(s) are in no shard (first: ${[...fresh.keys()][0].replace(/\u0000/g, " ")})`);
for (const f of readdirSync(OUT_DIR).filter((x) => x.startsWith(`harness-${tag}`) || x.startsWith(`harness-perf-${tag}`) || x.startsWith(`.harness-progress-${tag}`))) rmSync(join(OUT_DIR, f));
console.log(`merged ${replaced} slice(s) from ${reruns.length} file(s), ${changed} changed`);
if (!existsSync(join(OUT_DIR, "harness-1.json"))) process.exit(1);

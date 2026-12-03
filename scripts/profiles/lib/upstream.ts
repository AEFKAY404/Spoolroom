/**
 * Reads a pinned OrcaSlicer `resources/profiles` tree (docs/PRINTER_REGISTRY.md): vendor indexes,
 * every listed preset file with the SHA-256 of its exact bytes, and inheritance chains.
 *
 * Upstream content is untrusted data. Nothing here evaluates it, follows URLs in it or writes it
 * anywhere but the output directory; malformed files, missing parents, cycles and dangling index
 * entries are recorded as findings, never fatal surprises.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type Kind = "machine_model" | "machine" | "process" | "filament";
export const LISTS: Record<Kind, string> = { machine_model: "machine_model_list", machine: "machine_list", process: "process_list", filament: "filament_list" };
export const LIBRARY = "OrcaFilamentLibrary";

export type Json = Record<string, unknown>;

export interface UpstreamFile {
  vendor: string;
  kind: Kind;
  /** Path relative to resources/profiles. */
  path: string;
  name: string;
  sha256: string;
  bytes: Buffer;
  data: Json;
}

export interface Finding {
  severity: "error" | "warning";
  code: string;
  subject: string;
  detail: string;
}

export interface Upstream {
  root: string;
  vendors: string[];
  files: UpstreamFile[];
  byKey: Map<string, UpstreamFile>;
  findings: Finding[];
  /** SHA-256 over the sorted list of `<sha256>  <path>` lines of every listed file. */
  treeSha256: string;
}

const key = (vendor: string, kind: Kind, name: string) => `${vendor}\u0000${kind}\u0000${name}`;
export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export function loadUpstream(root: string): Upstream {
  const findings: Finding[] = [];
  const files: UpstreamFile[] = [];
  const byKey = new Map<string, UpstreamFile>();
  const vendors = readdirSync(root).filter((f) => f.endsWith(".json") && statSync(join(root, f)).isFile()).map((f) => f.slice(0, -5)).sort();
  for (const vendor of vendors) {
    let index: Json;
    try {
      index = JSON.parse(readFileSync(join(root, `${vendor}.json`), "utf8"));
    } catch (e) {
      findings.push({ severity: "error", code: "malformed_index", subject: vendor, detail: (e as Error).message });
      continue;
    }
    for (const kind of Object.keys(LISTS) as Kind[]) {
      const list = index[LISTS[kind]];
      if (list === undefined) continue;
      if (!Array.isArray(list)) {
        findings.push({ severity: "error", code: "malformed_index", subject: vendor, detail: `${LISTS[kind]} isn't a list` });
        continue;
      }
      for (const e of list as { name?: unknown; sub_path?: unknown }[]) {
        if (typeof e?.sub_path !== "string" || typeof e?.name !== "string") {
          findings.push({ severity: "error", code: "malformed_index", subject: vendor, detail: `entry without name/sub_path in ${LISTS[kind]}` });
          continue;
        }
        if (e.sub_path.includes("..") || e.sub_path.startsWith("/")) {
          findings.push({ severity: "error", code: "unsafe_path", subject: `${vendor}/${e.sub_path}`, detail: "path escapes the vendor folder" });
          continue;
        }
        const path = `${vendor}/${e.sub_path}`;
        const abs = join(root, path);
        if (!existsSync(abs)) {
          findings.push({ severity: "error", code: "missing_file", subject: path, detail: `listed in ${vendor}.json but absent` });
          continue;
        }
        const bytes = readFileSync(abs);
        let data: Json;
        try {
          data = JSON.parse(bytes.toString("utf8"));
          if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a JSON object");
        } catch (err) {
          findings.push({ severity: "error", code: "malformed_json", subject: path, detail: (err as Error).message });
          continue;
        }
        const name = typeof data.name === "string" ? data.name : e.name;
        if (name !== e.name) findings.push({ severity: "warning", code: "name_mismatch", subject: path, detail: `index says “${e.name}”, file says “${name}”` });
        const f: UpstreamFile = { vendor, kind, path, name, sha256: sha256(bytes), bytes, data };
        const k = key(vendor, kind, name);
        if (byKey.has(k)) {
          findings.push({ severity: "warning", code: "duplicate_name", subject: path, detail: `“${name}” is also ${byKey.get(k)!.path}; the first listed is used` });
          continue;
        }
        byKey.set(k, f);
        files.push(f);
      }
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const treeSha256 = sha256(files.map((f) => `${f.sha256}  ${f.path}`).join("\n"));
  return { root, vendors, files, byKey, findings, treeSha256 };
}

export interface Resolved {
  /** Base first. */
  chain: UpstreamFile[];
  merged: Json;
}

/**
 * Resolves `inherits` as the desktop app does: a parent in the same vendor bundle, and for
 * filaments the shared OrcaFilamentLibrary. Keys of a child replace its parent's (whole values,
 * arrays included). Cycles and missing parents are errors.
 */
export function resolve(up: Upstream, f: UpstreamFile): Resolved | { error: string } {
  const chain: UpstreamFile[] = [];
  const seen = new Set<string>();
  let cur: UpstreamFile | undefined = f;
  while (cur) {
    if (seen.has(cur.path)) return { error: `inheritance cycle through ${cur.path}` };
    seen.add(cur.path);
    chain.unshift(cur);
    const parent: unknown = cur.data.inherits;
    if (parent === undefined || parent === "") break;
    if (typeof parent !== "string") return { error: `${cur.path}: “inherits” isn't a name` };
    const next: UpstreamFile | undefined = up.byKey.get(key(cur.vendor, cur.kind, parent)) ?? (cur.kind === "filament" ? up.byKey.get(key(LIBRARY, "filament", parent)) : undefined);
    if (!next) return { error: `${cur.path}: parent “${parent}” not found` };
    cur = next;
  }
  const merged: Json = {};
  for (const c of chain) Object.assign(merged, c.data);
  return { chain, merged };
}

export const get = (up: Upstream, vendor: string, kind: Kind, name: string) => up.byKey.get(key(vendor, kind, name));

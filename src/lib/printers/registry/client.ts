/**
 * Loads the printer catalog in the browser (docs/PRINTER_REGISTRY.md). Used by the page and by
 * the slicing worker; neither ever loads it until the person opens the printer selector or slices
 * with a catalog printer, so the homepage and the G-code analyzer never fetch it.
 *
 * Every file is content-addressed: its name is the SHA-256 of its bytes, and the bytes are
 * checked against it before use. The index is pinned by ./pinned.ts, the detail files by the
 * index, and the upstream profile files by the detail files — so nothing is trusted that the
 * build didn't pin. Files are served from Spoolroom's own origin only; nothing is uploaded.
 */
import { Sha256 } from "@/lib/hash/sha256";
import { mergeChain, type Config } from "./derive";
import { CATALOG_PIN } from "./pinned";
import type { CatalogIndex, CatalogVariantDetail, PresetNames } from "./types";

export const CATALOG_FILES = "/profiles/orca-2.4.2/f";

const sha = (t: string) => new Sha256().update(new TextEncoder().encode(t)).digestHex();
const cache = new Map<string, Promise<string>>();

export class CatalogError extends Error {
  override name = "CatalogError";
}

/** One catalog file by its SHA-256, checked before it's returned. */
export function catalogFile(hash: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return Promise.reject(new CatalogError("Invalid catalog file reference."));
  let p = cache.get(hash);
  if (!p) {
    p = (async () => {
      const res = await fetch(`${CATALOG_FILES}/${hash}.json`, { credentials: "same-origin", cache: "force-cache" });
      if (!res.ok) throw new CatalogError(`Couldn't load printer profile data (HTTP ${res.status}).`);
      const text = await res.text();
      if (sha(text) !== hash) throw new CatalogError("Printer profile data failed its integrity check (SHA-256 mismatch). It was not used.");
      return text;
    })();
    cache.set(hash, p);
    p.catch(() => cache.delete(hash));
  }
  return p;
}

let index: Promise<CatalogIndex> | null = null;
export function loadCatalogIndex(): Promise<CatalogIndex> {
  index ??= catalogFile(CATALOG_PIN.sha256).then((t) => {
    const doc = JSON.parse(t) as CatalogIndex;
    if (doc.kind !== "spoolroom-printer-catalog" || doc.schema !== 1 || doc.version !== CATALOG_PIN.version) throw new CatalogError("The printer catalog isn't the version this build expects.");
    return doc;
  });
  index.catch(() => (index = null));
  return index;
}

export async function loadVariantDetail(hash: string): Promise<CatalogVariantDetail> {
  const doc = JSON.parse(await catalogFile(hash)) as CatalogVariantDetail;
  if (doc.kind !== "spoolroom-printer-detail" || doc.catalogVersion !== CATALOG_PIN.version) throw new CatalogError("The printer profile isn't the version this build expects.");
  return doc;
}

let names: Promise<PresetNames> | null = null;
/** The upstream preset name index (only when importing or creating a profile). */
export function loadPresetNames(): Promise<PresetNames> {
  names ??= loadCatalogIndex().then(async (i) => {
    if (!i.presets) throw new CatalogError("This printer catalog has no preset index.");
    const doc = JSON.parse(await catalogFile(i.presets)) as PresetNames;
    if (doc.kind !== "spoolroom-preset-names" || doc.catalogVersion !== CATALOG_PIN.version) throw new CatalogError("The preset index isn't the version this build expects.");
    return doc;
  });
  names.catch(() => (names = null));
  return names;
}

/** A preset chain (base first), merged as the desktop app resolves inheritance. */
export async function loadChain(chain: readonly string[]): Promise<Config> {
  const files = await Promise.all(chain.map(catalogFile));
  return mergeChain(files.map((t) => JSON.parse(t) as Config));
}

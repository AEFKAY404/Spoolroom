/**
 * The public printer compatibility directory (/printers, v1.9): the pinned catalog index grouped
 * by manufacturer and model. Read at build time from profiles/catalog/index.json (the same file
 * the landing page counts from), so every page is static and matches the catalog Studio uses.
 */
import catalog from "../../../profiles/catalog/index.json";
import type { CatalogEntry, CatalogIndex } from "./registry/types";

const index = catalog as unknown as CatalogIndex;

export const urlSlug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "printer";

export interface DirectoryModel {
  slug: string;
  vendorSlug: string;
  vendor: string;
  name: string;
  /** Nozzle variants, smallest first. */
  variants: CatalogEntry[];
  supported: boolean;
  volume: [number, number, number];
  firmware: CatalogEntry["firmware"];
  materials: string[];
  /** Why it can't slice here yet (unsupported models). */
  reasons: string[];
  popular: boolean;
}

export interface DirectoryVendor {
  slug: string;
  name: string;
  models: DirectoryModel[];
  supportedModels: number;
  supportedVariants: number;
}

function build(): DirectoryVendor[] {
  const vendors = new Map<string, DirectoryVendor>();
  const byModel = new Map<string, DirectoryModel>();
  for (const e of index.entries) {
    if (e.id.startsWith("user:")) continue;
    const vs = urlSlug(e.vendor);
    let v = vendors.get(vs);
    if (!v) vendors.set(vs, (v = { slug: vs, name: e.vendor, models: [], supportedModels: 0, supportedVariants: 0 }));
    const key = `${vs}|${e.modelId}`;
    let m = byModel.get(key);
    if (!m) {
      // The model's own name without the manufacturer prefix makes the URL.
      const base = urlSlug(e.model.toLowerCase().startsWith(e.vendor.toLowerCase()) ? e.model.slice(e.vendor.length) : e.model);
      let slug = base, n = 2;
      while (v.models.some((x) => x.slug === slug)) slug = `${base}-${n++}`;
      m = { slug, vendorSlug: vs, vendor: e.vendor, name: e.model, variants: [], supported: false, volume: e.volume, firmware: e.firmware, materials: [], reasons: [], popular: false };
      byModel.set(key, m);
      v.models.push(m);
    }
    m.variants.push(e);
  }
  for (const v of vendors.values()) {
    for (const m of v.models) {
      m.variants.sort((a, b) => a.nozzle - b.nozzle || a.name.localeCompare(b.name));
      const ok = m.variants.filter((x) => x.status !== "unsupported");
      m.supported = ok.length > 0;
      m.materials = [...new Set(ok.flatMap((x) => x.materials))];
      m.reasons = m.supported ? [] : [...new Set(m.variants.flatMap((x) => x.reasons))].slice(0, 3);
      m.popular = m.variants.some((x) => x.popular);
      const ref = ok[0] ?? m.variants[0];
      m.volume = ref.volume;
      m.firmware = ref.firmware;
      if (m.supported) v.supportedModels++;
      v.supportedVariants += ok.length;
    }
    v.models.sort((a, b) => Number(b.supported) - Number(a.supported) || a.name.localeCompare(b.name, "en", { numeric: true }));
  }
  return [...vendors.values()].filter((v) => v.slug !== "custom").sort((a, b) => b.supportedModels - a.supportedModels || a.name.localeCompare(b.name));
}

export const DIRECTORY: DirectoryVendor[] = build();
export const CATALOG_INFO = { version: index.version, upstreamTag: index.upstream.tag };

export function findVendor(slug: string) {
  return DIRECTORY.find((v) => v.slug === slug) ?? null;
}
export function findModel(vendor: string, model: string) {
  const v = findVendor(vendor);
  const m = v?.models.find((x) => x.slug === model) ?? null;
  return v && m ? { vendor: v, model: m } : null;
}

export const firmwareName = (f: CatalogEntry["firmware"]) => (f === "klipper" ? "Klipper" : f === "marlin" || f === "marlin2" ? "Marlin" : "Other firmware");
export const statusLabel = (supported: boolean) => (supported ? "Experimental" : "Not supported yet");

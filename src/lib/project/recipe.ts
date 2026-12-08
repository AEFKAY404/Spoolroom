/**
 * Print recipes (v2.5): a configuration to share — printer and nozzle it was made for, material,
 * quality, the settings that differ from the presets, notes, and provenance. No models, no G-code,
 * no personal or household information. Imported recipes are untrusted: every value is checked
 * against the settings schema, then against the selected printer, and shown before applying.
 *
 * Share links keep the recipe in the URL fragment (`#recipe=…`, deflated, base64url): browsers
 * never send the fragment to the server, so nothing is stored anywhere but in the link.
 */
import { deflateSync, inflateSync } from "three/examples/jsm/libs/fflate.module.js";
import { FIELDS, FIELD_BY_ID, type PrintSettings, type SettingId } from "@/lib/slicing/settings/schema";
import { validateSettings, type SettingIssue, type SettingsSupport } from "@/lib/slicing/settings/validate";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { MaterialSlot, PurgeSettings } from "@/lib/slicing/multi-material";
import { cleanMaterials } from "./format";

export const RECIPE_FORMAT = "spoolroom-recipe";
export const RECIPE_SCHEMA = 1;
export const RECIPE_EXT = ".spoolrecipe";
const MAX_LINK_CHARS = 16_000;

export interface Recipe {
  format: typeof RECIPE_FORMAT;
  schema: 1;
  name: string;
  notes?: string;
  created: string;
  printer: { name: string; nozzleMm: number; catalogId?: string };
  material: string;
  quality: string;
  /** Settings that differ from the presets (only known, well-typed values survive). */
  settings: Partial<PrintSettings>;
  provenance: { app: string; engine: { id: string; version: string } };
  /** v2.7.2 (optional): the plate's automatic materials and purge settings. */
  materials?: { slots: MaterialSlot[]; purge: PurgeSettings };
}

export class RecipeError extends Error {}

/** Only known settings with the right type and within the field's range (physical spool values are left out). */
export function cleanSettings(o: unknown): Partial<PrintSettings> {
  const out: Record<string, unknown> = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return out;
  for (const f of FIELDS) {
    const v = (o as Record<string, unknown>)[f.id];
    if (v === undefined) continue;
    if (f.kind === "number" && typeof v === "number" && Number.isFinite(v)) out[f.id] = v;
    else if (f.kind === "enum" && typeof v === "string" && f.options.some((x) => x.value === v)) out[f.id] = v;
    else if (f.kind === "bool" && typeof v === "boolean") out[f.id] = v;
  }
  delete out.filamentDiameter;
  delete out.density;
  return out as Partial<PrintSettings>;
}

export function makeRecipe(r: { name: string; notes?: string; printer: Recipe["printer"]; material: string; quality: string; settings: Partial<PrintSettings>; app: string; engine: { id: string; version: string }; materials?: Recipe["materials"] }): Recipe {
  return {
    format: RECIPE_FORMAT, schema: RECIPE_SCHEMA, name: r.name.slice(0, 80) || "Recipe", ...(r.notes ? { notes: r.notes.slice(0, 2000) } : {}),
    created: new Date().toISOString(), printer: r.printer, material: r.material, quality: r.quality,
    settings: cleanSettings(r.settings), provenance: { app: r.app, engine: r.engine }, ...(r.materials ? { materials: cleanMaterials(r.materials) } : {}),
  };
}

/** Materials from an untrusted recipe: all valid, or left out. */
function recipeMaterials(raw: unknown): Recipe["materials"] | undefined {
  if (raw === undefined) return undefined;
  try { return cleanMaterials(raw); } catch { return undefined; }
}

export function parseRecipe(raw: unknown): Recipe {
  const r = raw as Record<string, unknown>;
  if (!r || typeof r !== "object" || r.format !== RECIPE_FORMAT) throw new RecipeError("This isn't a Spoolroom recipe.");
  if (typeof r.schema !== "number" || r.schema < 1) throw new RecipeError("The recipe's schema version is invalid.");
  if (r.schema > RECIPE_SCHEMA) throw new RecipeError("This recipe was made by a newer Spoolroom.");
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const p = (r.printer ?? {}) as Record<string, unknown>;
  const nozzle = typeof p.nozzleMm === "number" && Number.isFinite(p.nozzleMm) && p.nozzleMm > 0 && p.nozzleMm < 3 ? p.nozzleMm : null;
  if (!nozzle) throw new RecipeError("The recipe doesn't say which nozzle it's for.");
  const prov = (r.provenance ?? {}) as Record<string, unknown>, eng = (prov.engine ?? {}) as Record<string, unknown>;
  return {
    format: RECIPE_FORMAT, schema: 1, name: str(r.name, 80) || "Recipe", ...(str(r.notes, 2000) ? { notes: str(r.notes, 2000) } : {}),
    created: str(r.created, 40), printer: { name: str(p.name, 120) || "Unknown printer", nozzleMm: nozzle, ...(typeof p.catalogId === "string" && p.catalogId.length < 200 ? { catalogId: p.catalogId } : {}) },
    material: str(r.material, 20), quality: str(r.quality, 120), settings: cleanSettings(r.settings),
    provenance: { app: str(prov.app, 40), engine: { id: str(eng.id, 40), version: str(eng.version, 40) } },
    ...(recipeMaterials(r.materials) ? { materials: recipeMaterials(r.materials) } : {}),
  };
}

export interface RecipePlan {
  /** Settings that would change, as shown to the person. */
  changes: { id: SettingId; label: string; from: string; to: string }[];
  next: PrintSettings;
  /** Problems with the selected printer (errors block applying). */
  issues: SettingIssue[];
  /** Mismatches worth knowing (different printer or nozzle, material, engine). */
  notes: string[];
  /** v2.7.2: the plate materials it would set (only on a printer qualified for several materials). */
  materials?: Recipe["materials"];
}

const show = (id: SettingId, v: unknown) => {
  const f = FIELD_BY_ID.get(id);
  if (f?.kind === "bool") return v ? "on" : "off";
  if (f?.kind === "enum") return f.options.find((o) => o.value === v)?.label ?? String(v);
  return `${String(v)}${f && "unit" in f && f.unit ? ` ${f.unit}` : ""}`;
};

/** What applying a recipe to the current settings would do on this printer. */
export function planRecipe(r: Recipe, current: PrintSettings, printer: SlicingPrinterProfile, support: SettingsSupport, engineVersion: string): RecipePlan {
  const next = { ...current, ...r.settings } as PrintSettings;
  if (r.material && printer.materials.includes(r.material as PrintSettings["materialType"])) next.materialType = r.material as PrintSettings["materialType"];
  const changes = (Object.keys(next) as SettingId[]).filter((k) => (k as string) !== "version" && next[k] !== current[k]).map((id) => ({ id, label: FIELD_BY_ID.get(id)?.label ?? id, from: show(id, current[id]), to: show(id, next[id]) }));
  const notes: string[] = [];
  if (Math.abs(r.printer.nozzleMm - printer.nozzleMm) > 1e-6) notes.push(`Made for a ${r.printer.nozzleMm} mm nozzle; this printer has ${printer.nozzleMm} mm. Line widths and layer heights may not suit it.`);
  if (r.printer.name && r.printer.name !== printer.name) notes.push(`Made for ${r.printer.name}; you're applying it to ${printer.name}.`);
  if (r.material && r.material !== next.materialType) notes.push(`Made for ${r.material}, which ${printer.name} has no profile for; the material stays ${next.materialType}.`);
  if (r.provenance.engine.version && r.provenance.engine.version !== engineVersion) notes.push(`Made with engine ${r.provenance.engine.version}; this is ${engineVersion}.`);
  let materials: Recipe["materials"];
  if (r.materials) {
    const t = printer.tools;
    const max = t && t.kind !== "single" ? (t.kind === "multi-extruder" ? t.count : 15) : 0;
    if (!printer.multiMaterial?.qualified || !max) notes.push(`The recipe's ${r.materials.slots.length} materials are left out: ${printer.name} isn't qualified for several materials.`);
    else if (r.materials.slots.length > max) notes.push(`The recipe's ${r.materials.slots.length} materials are left out: ${printer.name} takes ${max}.`);
    else materials = r.materials;
  }
  return { changes, next, issues: validateSettings(next, printer, support), notes, ...(materials ? { materials } : {}) };
}

// ---- share links (fragment only) ----------------------------------------------------------------

const b64url = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64url = (s: string) => {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
};

export function recipeToFragment(r: Recipe): string {
  const s = b64url(deflateSync(new TextEncoder().encode(JSON.stringify(r)), { level: 9 }));
  if (s.length > MAX_LINK_CHARS) throw new RecipeError("This recipe is too large for a link; share the file instead.");
  return `recipe=${s}`;
}

export function recipeFromFragment(hash: string): Recipe | null {
  const m = /(?:^#?|&)recipe=([A-Za-z0-9_-]{1,16000})(?:&|$)/.exec(hash);
  if (!m) return null;
  let text: string;
  try {
    const raw = unb64url(m[1]);
    const out = inflateSync(raw, { out: new Uint8Array(Math.min(256 * 1024, raw.length * 40 + 1024)) });
    text = new TextDecoder().decode(out);
  } catch {
    throw new RecipeError("This recipe link is damaged.");
  }
  try {
    return parseRecipe(JSON.parse(text));
  } catch (e) {
    if (e instanceof RecipeError) throw e;
    throw new RecipeError("This recipe link is damaged.");
  }
}

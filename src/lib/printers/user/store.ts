/**
 * Custom and imported printer profiles on this device (localStorage, versioned). Nothing is sent
 * anywhere: no account, no server. A profile is moved between devices by exporting it as a file.
 * Everything read back is untrusted and checked (cleanProfile) before use.
 */
import { localGet, localSet } from "@/lib/local-store";
import { CATALOG_MATERIALS } from "@/lib/printers/registry/types";
import type { Json } from "@/lib/printers/registry/classify";
import { PROFILE_SCHEMA, type ProfileFilament, type UserProfile } from "./profile";

export const PROFILES_KEY = "spoolroom.profiles.v1";
/** Profile export files (portable between devices). */
export const EXPORT_KIND = "spoolroom-printer-profile";
const MAX_PROFILES = 40;
/** Per-profile size cap (resolved configs are ~10–60 KB). */
const MAX_BYTES = 400_000;

const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown, max = 200) => (typeof x === "string" && x.length <= max ? x : null);

/** Untrusted data → a well-formed profile, or null. Contents are re-checked by checkProfile before slicing. */
export function cleanProfile(raw: unknown): UserProfile | null {
  if (!isObj(raw) || raw.v !== PROFILE_SCHEMA) return null;
  try {
    if (JSON.stringify(raw).length > MAX_BYTES) return null;
  } catch {
    return null;
  }
  const id = str(raw.id, 64), name = str(raw.name, 120);
  if (!id || !/^[a-z0-9-]+$/.test(id) || !name || !name.trim()) return null;
  const src = isObj(raw.source) ? raw.source : {};
  const kind = src.kind === "imported" || src.kind === "copy" ? src.kind : "custom";
  const proc = isObj(raw.process) ? raw.process : null;
  if (!isObj(raw.machine) || !proc || !isObj(proc.config) || !str(proc.name)) return null;
  const filaments: ProfileFilament[] = (Array.isArray(raw.filaments) ? raw.filaments : [])
    .filter((f): f is Json => isObj(f) && isObj(f.config) && !!str(f.name) && (CATALOG_MATERIALS as readonly unknown[]).includes(f.material))
    .slice(0, CATALOG_MATERIALS.length)
    .map((f) => ({ material: f.material as ProfileFilament["material"], name: f.name as string, config: f.config as Json }));
  const lim = isObj(raw.limits) ? raw.limits : {};
  const limit = (v: unknown) => (typeof v === "number" && v > 0 && v <= 500 ? v : undefined);
  return {
    v: 1, id, rev: typeof raw.rev === "number" && raw.rev >= 0 ? Math.floor(raw.rev) : 0, name: name.trim(),
    manufacturer: str(raw.manufacturer, 80) ?? "",
    source: { kind, from: str(src.from) ?? "", ...(str(src.vendor, 60) ? { vendor: src.vendor as string } : {}) },
    createdAt: str(raw.createdAt, 40) ?? new Date(0).toISOString(),
    updatedAt: str(raw.updatedAt, 40) ?? new Date(0).toISOString(),
    machine: raw.machine, process: { name: proc.name as string, config: proc.config },
    filaments,
    ...(limit(lim.nozzleC) || limit(lim.bedC) ? { limits: { nozzleC: limit(lim.nozzleC), bedC: limit(lim.bedC) } } : {}),
  };
}

export function loadProfiles(): UserProfile[] {
  try {
    const doc = JSON.parse(localGet(PROFILES_KEY) ?? "null") as unknown;
    if (!isObj(doc) || doc.v !== 1 || !Array.isArray(doc.profiles)) return [];
    return doc.profiles.map(cleanProfile).filter((p): p is UserProfile => !!p).slice(0, MAX_PROFILES);
  } catch {
    return [];
  }
}

/** Saves the list; false when the browser refuses (storage full or blocked). */
export function saveProfiles(list: UserProfile[]): boolean {
  try {
    localSet(PROFILES_KEY, JSON.stringify({ v: 1, profiles: list.slice(0, MAX_PROFILES) }));
    return true;
  } catch {
    return false;
  }
}

/** A portable file: the profile only — no models, G-code, household or account data. */
export function exportProfile(p: UserProfile): string {
  return `${JSON.stringify({ kind: EXPORT_KIND, schema: PROFILE_SCHEMA, exportedAt: new Date().toISOString(), profile: p }, null, 1)}\n`;
}

export function isProfileExport(doc: unknown): doc is { kind: string; profile: unknown } {
  return isObj(doc) && doc.kind === EXPORT_KIND && doc.schema === PROFILE_SCHEMA;
}

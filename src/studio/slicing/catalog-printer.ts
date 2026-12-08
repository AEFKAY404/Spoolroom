"use client";

/**
 * The public slicer's printer choice (docs/PRINTER_REGISTRY.md): which catalog printer, process
 * and material are selected, remembered on this device only (localStorage, never sent anywhere),
 * and the resolved slicing profile for them.
 *
 * Nothing here runs until /slice is open: the index is fetched when the selector opens or when a
 * remembered printer needs resolving, and only that printer's own files are fetched after that.
 */
import { localGet, localSet } from "@/lib/local-store";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PrinterProfile } from "@/lib/printers/profile";
import { loadCatalogIndex, loadChain, loadVariantDetail } from "@/lib/printers/registry/client";
import type { Config, Derived } from "@/lib/printers/registry/derive";
import { catalogPrinter } from "@/lib/printers/registry/printer";
import { CATALOG_PIN } from "@/lib/printers/registry/pinned";
import { CATALOG_MATERIALS, type CatalogEntry, type CatalogIndex, type CatalogMaterial, type CatalogProcess, type CatalogVariantDetail } from "@/lib/printers/registry/types";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { MaterialType } from "@/lib/slicing/settings/schema";
import { checkProfile, profileAsCatalog, profileConfigs, USER_PREFIX, variantIdOf, type ProfileCheck, type UserProfile } from "@/lib/printers/user/profile";
import { loadProfiles, saveProfiles } from "@/lib/printers/user/store";

/** A profile on this device, with its check and (when usable) its catalog-shaped records. */
export interface UserPrinter {
  profile: UserProfile;
  check: ProfileCheck;
  entry: CatalogEntry;
  detail: CatalogVariantDetail | null;
}

export const PRINTER_PREFS_KEY = "spoolroom.printer.v1";
/** The catalog entry the reviewed SV06 profile stands for: the printer before one is chosen. */
export const DEFAULT_ENTRY = "sovol-sv06-0.4-nozzle";
const MAX_RECENT = 6;

export interface PrinterPrefs {
  v: 1;
  /** Catalog version the choice was made with: a different catalog keeps only the ids that still exist. */
  catalog: string;
  selected: string | null;
  recent: string[];
  /** Per printer: the process and material last used with it. */
  choices: Record<string, { process?: string; material?: CatalogMaterial }>;
}

const EMPTY: PrinterPrefs = { v: 1, catalog: CATALOG_PIN.version, selected: null, recent: [], choices: {} };
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length < 200;

/** Untrusted local data: only well-formed values survive. */
export function cleanPrinterPrefs(raw: unknown): PrinterPrefs {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return EMPTY;
  const r = raw as Record<string, unknown>;
  const choices: PrinterPrefs["choices"] = {};
  if (r.choices && typeof r.choices === "object") {
    for (const [k, v] of Object.entries(r.choices as Record<string, unknown>).slice(0, 50)) {
      if (!isId(k) || !v || typeof v !== "object") continue;
      const c = v as Record<string, unknown>;
      choices[k] = {
        ...(isId(c.process) ? { process: c.process } : {}),
        ...((CATALOG_MATERIALS as readonly unknown[]).includes(c.material) ? { material: c.material as CatalogMaterial } : {}),
      };
    }
  }
  return {
    v: 1,
    catalog: typeof r.catalog === "string" ? r.catalog : CATALOG_PIN.version,
    selected: isId(r.selected) ? r.selected : null,
    recent: Array.isArray(r.recent) ? r.recent.filter(isId).slice(0, MAX_RECENT) : [],
    choices,
  };
}

function load(): PrinterPrefs {
  try {
    return cleanPrinterPrefs(JSON.parse(localGet(PRINTER_PREFS_KEY) ?? "null"));
  } catch {
    return EMPTY;
  }
}
function save(p: PrinterPrefs) {
  try {
    localSet(PRINTER_PREFS_KEY, JSON.stringify(p));
  } catch {
    // storage unavailable: the choice just isn't remembered
  }
}

/** What the slicing hook needs from the chosen printer. */
export interface CatalogChoice {
  entry: CatalogEntry;
  status: "loading" | "ready" | "error";
  error: string | null;
  /** The slicing profile for printer + process + material (null until resolved). */
  profile: SlicingPrinterProfile | null;
  derived: Derived | null;
  detail: CatalogVariantDetail | null;
  processes: CatalogProcess[];
  process: string | null;
  materials: CatalogMaterial[];
  material: CatalogMaterial;
  setProcess: (id: string) => void;
  setMaterial: (m: CatalogMaterial) => void;
}

/** The plate for a catalog entry, in the printer's own G-code coordinates (printableArea). */
export function plateFor(entry: CatalogEntry, detail: CatalogVariantDetail | null): PrinterProfile {
  const b = detail?.bed;
  return {
    id: `catalog:${entry.id}`,
    name: entry.displayName,
    model: entry.model,
    bedX: b ? b.x1 - b.x0 : entry.volume[0],
    bedY: b ? b.y1 - b.y0 : entry.volume[1],
    maxZ: entry.volume[2],
    origin: "front_left",
    ...(b && (b.x0 !== 0 || b.y0 !== 0) ? { bedMin: [b.x0, b.y0] as [number, number] } : {}),
    nozzleMm: entry.nozzle,
    excluded: detail?.excluded ?? [],
  };
}

export function useCatalogPrinter(enabled: boolean) {
  const [prefs, setPrefs] = useState<PrinterPrefs>(EMPTY);
  const [index, setIndex] = useState<CatalogIndex | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [wantIndex, setWantIndex] = useState(false);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [storageError, setStorageError] = useState(false);

  // A printer named in the link (/slice?printer=<catalog id>, from the printer directory).
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
    setPrefs(load());
    setProfiles(loadProfiles());
    const url = new URL(window.location.href);
    const id = url.searchParams.get("printer");
    if (id && /^[\w.+-]{1,120}$/.test(id) && !id.startsWith(USER_PREFIX)) {
      setLinked(id);
      setWantIndex(true);
    }
    if (id !== null) {
      url.searchParams.delete("printer");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, [enabled]);

  const update = useCallback((f: (p: PrinterPrefs) => PrinterPrefs) => setPrefs((p) => {
    const n = f(p);
    save(n);
    return n;
  }), []);

  // ---- custom and imported printers (this device only) ----------------------------------
  const writeProfiles = useCallback((f: (l: UserProfile[]) => UserProfile[]) => setProfiles((l) => {
    const n = f(l);
    setStorageError(!saveProfiles(n));
    return n;
  }), []);
  const users: UserPrinter[] = useMemo(() => profiles.map((profile) => {
    const check = checkProfile(profile);
    const c = profileAsCatalog(profile, check)!;
    return { profile, check, entry: c.entry, detail: c.detail ?? null };
  }), [profiles]);
  /** Saves a new or edited profile: an edit bumps the revision (old G-code becomes outdated). */
  const saveProfile = useCallback((p: UserProfile) => writeProfiles((l) => {
    const old = l.find((x) => x.id === p.id);
    const next = { ...p, rev: old ? old.rev + 1 : p.rev, updatedAt: new Date().toISOString() };
    return old ? l.map((x) => (x.id === p.id ? next : x)) : [next, ...l];
  }), [writeProfiles]);
  const deleteProfile = useCallback((id: string) => {
    writeProfiles((l) => l.filter((x) => x.id !== id));
    const eid = `${USER_PREFIX}${id}`;
    update((p) => ({ ...p, selected: p.selected === eid ? null : p.selected, recent: p.recent.filter((x) => x !== eid), choices: Object.fromEntries(Object.entries(p.choices).filter(([k]) => k !== eid)) }));
  }, [writeProfiles, update]);
  // The index is needed when the selector opens, or to resolve a remembered printer.
  const needIndex = enabled && (wantIndex || prefs.selected !== null);
  useEffect(() => {
    if (!needIndex || index) return;
    let live = true;
    loadCatalogIndex().then((i) => live && setIndex(i), (e: Error) => live && setIndexError(e.message));
    return () => {
      live = false;
    };
  }, [needIndex, index]);

  const user = useMemo(() => users.find((u) => u.entry.id === prefs.selected) ?? null, [users, prefs.selected]);
  const entry = useMemo(() => {
    if (!prefs.selected) return null;
    if (prefs.selected.startsWith(USER_PREFIX)) return user && user.entry.status !== "unsupported" ? user.entry : null;
    if (!index) return null;
    const e = index.entries.find((x) => x.id === prefs.selected);
    return e && e.status !== "unsupported" ? e : null;
  }, [index, prefs.selected, user]);

  /** Selects a printer; `material` carries the current material over when the printer offers it. */
  const choose = useCallback((id: string, material?: CatalogMaterial) => update((p) => ({
    ...p, catalog: CATALOG_PIN.version, selected: id, recent: [id, ...p.recent.filter((x) => x !== id)].slice(0, MAX_RECENT),
    choices: material ? { ...p.choices, [id]: { ...p.choices[id], material } } : p.choices,
  })), [update]);
  const clear = useCallback(() => update((p) => ({ ...p, selected: null })), [update]);
  useEffect(() => {
    if (!linked || !index) return;
    const e = index.entries.find((x) => x.id === linked);
    // Only printers that can slice are selected; anything else leaves the choice as it was.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- apply the link once the index is here
    if (e && e.status !== "unsupported") choose(e.id);
    setLinked(null);
  }, [linked, index, choose]);

  // ---- resolve the chosen printer -------------------------------------------------------
  const [detail, setDetail] = useState<{ id: string; detail: CatalogVariantDetail } | null>(null);
  const [resolved, setResolved] = useState<{ key: string; profile: SlicingPrinterProfile; derived: Derived | null } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);

  useEffect(() => {
    if (!entry?.detail || detail?.id === entry.id) return;
    let live = true;
    loadVariantDetail(entry.detail).then((d) => live && setDetail({ id: entry.id, detail: d }), (e: Error) => live && setError({ key: entry.id, message: e.message }));
    return () => {
      live = false;
    };
  }, [entry, detail]);

  const d = user && entry === user.entry ? user.detail : entry && detail?.id === entry.id ? detail.detail : null;
  const choice = entry ? prefs.choices[entry.id] ?? {} : {};
  const materials: CatalogMaterial[] = useMemo(() => entry?.materials ?? [], [entry]);
  const material: CatalogMaterial = choice.material && materials.includes(choice.material) ? choice.material : materials.includes("PLA") ? "PLA" : materials[0] ?? "PLA";
  const processes = d?.processes ?? [];
  const process = d ? (processes.some((p) => p.id === choice.process) ? choice.process! : processes[0]?.id ?? null) : null;
  const key = entry ? `${user ? variantIdOf(user.profile) : entry.id}|${process ?? ""}|${material}` : "";

  useEffect(() => {
    if (!entry || resolved?.key === key) return;
    if (entry.reviewed) {
      // The reviewed SV06 profile: the same path as before the catalog existed.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- synchronous, no fetch
      setResolved({ key, profile: SV06_SLICING as SlicingPrinterProfile, derived: null });
      return;
    }
    if (!d || !process) return;
    if (user && entry === user.entry) {
      // A custom or imported printer: its own resolved configs, inline, through the same checks.
      const { printer, derived } = catalogPrinter({
        catalogVersion: "user",
        variant: { id: variantIdOf(user.profile), name: d.name, displayName: d.displayName, model: d.model, nozzle: d.nozzle, bed: d.bed, maxZ: d.maxZ, firmware: d.firmware, excluded: d.excluded, filamentDiameter: d.filamentDiameter, safety: d.safety, materials },
        process: { id: d.processes[0].id, name: d.processes[0].name, chain: [] },
        filament: { id: d.materials[material]!.id, name: d.materials[material]!.name, material, chain: [], nozzleRange: d.materials[material]!.nozzleRange, templateCommands: d.materials[material]!.templateCommands },
        machineChain: [],
        configs: profileConfigs(user.profile, material) as { machine: Config; process: Config; filament: Config },
        inline: true,
        ...(user.profile.limits ? { limits: user.profile.limits } : {}),
      });
      setResolved({ key, profile: printer, derived });
      return;
    }
    const proc = d.processes.find((p) => p.id === process)!;
    const fil = d.materials[material];
    if (!fil) return;
    let live = true;
    Promise.all([loadChain(d.chain), loadChain(proc.chain), loadChain(fil.chain)]).then(([machine, proc2, filament]) => {
      if (!live) return;
      const { printer, derived } = catalogPrinter({
        catalogVersion: CATALOG_PIN.version,
        variant: { id: d.id, name: d.name, displayName: d.displayName, model: d.model, nozzle: d.nozzle, bed: d.bed, maxZ: d.maxZ, firmware: d.firmware, excluded: d.excluded, filamentDiameter: d.filamentDiameter, safety: d.safety, materials, ...(d.multiMaterial ? { multiMaterial: d.multiMaterial } : {}) },
        process: { id: proc.id, name: proc.name, chain: proc.chain },
        filament: { id: fil.id, name: fil.name, material, chain: fil.chain, nozzleRange: fil.nozzleRange, templateCommands: fil.templateCommands },
        machineChain: d.chain,
        configs: { machine, process: proc2, filament },
      });
      setResolved({ key, profile: printer, derived });
    }, (e: Error) => live && setError({ key, message: e.message }));
    return () => {
      live = false;
    };
  }, [entry, d, process, material, key, resolved, materials, user]);

  const setProcess = useCallback((id: string) => entry && update((p) => ({ ...p, choices: { ...p.choices, [entry.id]: { ...p.choices[entry.id], process: id } } })), [entry, update]);
  const setMaterial = useCallback((m: CatalogMaterial) => entry && update((p) => ({ ...p, choices: { ...p.choices, [entry.id]: { ...p.choices[entry.id], material: m } } })), [entry, update]);

  const ready = resolved?.key === key ? resolved : null;
  const err = error && (error.key === key || error.key === entry?.id) ? error.message : null;
  const selection: CatalogChoice | null = entry ? {
    entry,
    status: ready ? "ready" : err ? "error" : "loading",
    error: err,
    profile: ready?.profile ?? null,
    derived: ready?.derived ?? null,
    detail: d,
    processes,
    process,
    materials,
    material,
    setProcess,
    setMaterial,
  } : null;

  // Stable identity: the plate is a dependency of the renderer and the plate store.
  const plate = useMemo(() => (entry ? plateFor(entry, d) : null), [entry, d]);
  // Other nozzles of the selected model (the reviewed SV06 until a printer is chosen).
  const currentId = entry?.id ?? (prefs.selected ? null : DEFAULT_ENTRY);
  const siblings = useMemo(() => {
    const cur = index && currentId ? index.entries.find((x) => x.id === currentId) : null;
    return cur ? index!.entries.filter((x) => x.modelId === cur.modelId).sort((a, b) => a.nozzle - b.nozzle || a.name.localeCompare(b.name)) : [];
  }, [index, currentId]);
  // The selector and the machine popover see custom printers next to the catalog's.
  const merged = useMemo(() => (index ? { ...index, entries: [...users.map((u) => u.entry), ...index.entries] } : null), [index, users]);
  return {
    prefs, index: merged, indexError, selection,
    users, saveProfile, deleteProfile, storageError,
    plate,
    siblings,
    currentId,
    /** The whole choice (printer, processes, materials), for Undo. */
    snapshot: () => prefs,
    restore: (p: PrinterPrefs) => update(() => p),
    /** The remembered printer is being looked up (don't show the default plate as if chosen). */
    pending: enabled && prefs.selected !== null && !index && !indexError,
    openIndex: () => setWantIndex(true),
    choose, clear,
  };
}

/** Settings base for a resolved choice: the presets' own values (or the reviewed SV06 preset). */
export function catalogBase(c: CatalogChoice) {
  if (c.derived) return c.derived.settings;
  return defaultSettings(c.material as MaterialType);
}

"use client";

/**
 * Projects in Studio (v2.5): a compact name control in the header with New, Open, Save, Save as,
 * Rename, Duplicate, Export and Close; a browser-local library; opt-in autosave with recovery;
 * and print recipes. Everything stays on this device — files the person saves, or this
 * browser's storage. Opening never registers a print or touches filament accounting.
 */
import { inPractice, localGet, localSet } from "@/lib/local-store";
import { BookOpen, ChevronDown, FolderOpen, Link2, Save, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { cleanInputs } from "@/lib/budget/budget";
import { analyzeMesh } from "@/lib/mesh/analysis";
import type { MeshAsset } from "@/lib/mesh/types";
import { PROJECT_EXT, PROJECT_SCHEMA, ProjectError, validateProject, type PackInput, type ProjectV1, type UnpackedProject } from "@/lib/project/format";
import { Autosave, idbBackend, ProjectLibrary, QuotaExceeded, storageEstimate, type ProjectSummary } from "@/lib/project/library";
import { useRegisterCommands, type Command } from "../commands/registry";
import { makeRecipe, parseRecipe, planRecipe, RECIPE_EXT, recipeFromFragment, recipeToFragment, RecipeError, type Recipe, type RecipePlan } from "@/lib/project/recipe";
import { cleanProfile, loadProfiles, saveProfiles } from "@/lib/printers/user/store";
import { USER_PREFIX } from "@/lib/printers/user/profile";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import type { SettingsSupport } from "@/lib/slicing/settings/validate";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { MeshEntity, Plate } from "../scene/workspace";
import type { PrepareSnapshot, PrepareStore } from "../prepare/store";
import { Modal } from "../slicing/custom-printer";
import type { ProjectSlicing, RestoredSlice } from "../slicing/use-slicing";
import { packInWorker, unpackInWorker } from "./project-io";

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "2.5.0";
const AUTOSAVE_KEY = "spoolroom.autosave.v1";
const BUDGET_KEY = "spoolroom.budget.v1";

export interface ProjectSlicingApi {
  exportProject: () => ProjectSlicing;
  importProject: (x: { printer: ProjectV1["printer"]; settings: ProjectV1["settings"]; slices: RestoredSlice[] }) => void;
}
export interface RecipeApi {
  settings: PrintSettings;
  profile: SlicingPrinterProfile | null;
  printerName: string;
  catalogId: string | null;
  quality: string;
  changes: () => Partial<PrintSettings>;
  apply: (next: PrintSettings, name: string) => void;
  /** v2.7.2: the active plate's automatic materials, and setting them from a recipe. */
  materials?: Recipe["materials"];
  setMaterials: (m: NonNullable<Recipe["materials"]>, name: string) => void;
}

interface Meta { id: string; name: string; created: string; handle: FileSystemFileHandle | null; inLibrary: boolean }
const newMeta = (): Meta => ({ id: `prj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: "Untitled project", created: new Date().toISOString(), handle: null, inLibrary: false });
const safeName = (s: string) => (s.replace(/[^\w.\- ()]+/g, "_").slice(0, 80) || "project");
type FsWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]>;
};
const PICKER_TYPES = [{ description: "Spoolroom project", accept: { "application/octet-stream": [PROJECT_EXT] } }];

function download(bytes: Uint8Array | string, name: string, type: string) {
  const blob = new Blob([typeof bytes === "string" ? bytes : (bytes as Uint8Array<ArrayBuffer>)], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Workspace + slicing state → the project description and its geometry (paths by asset). */
function describe(store: PrepareStore, slicing: ProjectSlicingApi, meta: Meta, opts: { slices: boolean; baseline: boolean }): { input: PackInput; gcodeFiles: Map<string, File> } {
  const w = store.exportWorkspace();
  const sl = slicing.exportProject();
  const pathOf = new Map(w.assets.map((a, i) => [a.id, `geometry/${a.id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60)}-${i}.f32`]));
  const geometry = new Map(w.assets.map((a) => [pathOf.get(a.id)!, a.positions]));
  // Painting (schema 2): one file per painted object and kind, named by content so autosave
  // stores it once until it changes.
  const paint = new Map<string, Uint8Array>();
  const paintPath = (o: MeshEntity, kind: "support" | "seam" | "material") => {
    const v = o.paint?.[kind];
    const tris = (w.assets.find((a) => a.id === o.assetId)?.positions.length ?? 0) / 9;
    if (!v || v.length !== tris || !v.some((x) => x)) return undefined;
    const path = `paint/${o.id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 50)}-${kind}-${fnv(v)}.u8`;
    paint.set(path, v);
    return path;
  };
  const gcodeFiles = new Map<string, File>();
  const slices = opts.slices ? sl.slices.map((s, i) => { const path = `gcode/slice-${i}.gcode`; gcodeFiles.set(path, s.file); return { plateId: s.plateId, path, fingerprint: s.fingerprint, engine: s.engine, settingsHash: s.settingsHash, slicedAt: new Date().toISOString(), engineReported: s.engineReported, warnings: s.warnings }; }) : [];
  if (opts.baseline && sl.baseline) gcodeFiles.set("gcode/baseline.gcode", sl.baseline.file);
  let budget: Record<string, unknown> | undefined;
  try { budget = cleanInputs(JSON.parse(localGet(BUDGET_KEY) ?? "null")) as unknown as Record<string, unknown>; } catch { budget = undefined; }
  return {
    gcodeFiles,
    input: {
      project: {
        app: APP_VERSION, name: meta.name, created: meta.created, modified: new Date().toISOString(),
        workspace: {
          plates: w.plates.map((p) => ({ id: p.id, name: p.name, ...(p.calibration ? { calibration: p.calibration } : {}), ...(p.colors ? { colors: p.colors } : {}), ...(p.materials ? { materials: p.materials } : {}) })),
          activePlate: w.activePlate,
          objects: w.objects.map((o) => {
            const sp = paintPath(o, "support"), sm = paintPath(o, "seam"), smat = paintPath(o, "material");
            return {
              id: o.id, name: o.name, assetId: o.assetId, format: o.format, plateId: o.plateId ?? w.plates[0].id, transform: o.transform, visible: o.visible, locked: !!o.locked, ...(o.role ? { role: o.role, parentId: o.parentId } : {}),
              ...(o.overrides && Object.keys(o.overrides).length ? { overrides: o.overrides as Record<string, string | number | boolean> } : {}),
              ...(o.ranges?.length ? { ranges: o.ranges as { min: number; max: number; overrides: Record<string, string | number | boolean> }[] } : {}),
              ...(o.layerProfile?.length ? { layerProfile: o.layerProfile } : {}),
              ...(sp || sm || smat ? { paint: { ...(sp ? { support: sp } : {}), ...(sm ? { seam: sm } : {}), ...(smat ? { material: smat } : {}) } } : {}),
              ...(o.slot && o.slot > 1 ? { slot: o.slot } : {}),
              ...(o.provenance ? { provenance: o.provenance } : {}),
              ...(o.text ? { text: o.text } : {}),
            };
          }),
        },
        assets: w.assets.map((a) => ({ id: a.id, name: a.name, format: a.format, fileName: a.fileName, sha256: a.sha256, unit: a.unit as "mm", sourceOffset: a.sourceOffset, triangles: a.positions.length / 9, path: pathOf.get(a.id)! })),
        printer: sl.printer, settings: sl.settings, ...(budget ? { budget } : {}),
        ...(slices.length ? { slices } : {}),
        ...(opts.baseline && sl.baseline ? { baseline: { path: "gcode/baseline.gcode", meta: sl.baseline.meta } } : {}),
      },
      geometry,
      paint,
    },
  };
}

/** FNV-1a (32-bit) of a byte array, as 8 hex digits: names painting files by content. */
function fnv(v: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

async function withGcode(d: ReturnType<typeof describe>): Promise<PackInput> {
  const gcode = new Map<string, Uint8Array>();
  for (const [path, f] of d.gcodeFiles) gcode.set(path, new Uint8Array(await f.arrayBuffer()));
  return { ...d.input, gcode };
}

export function useProject({ store, snap, slicing, recipes, support, notify, onOpened, active = true }: {
  store: PrepareStore | null;
  snap: PrepareSnapshot;
  slicing: ProjectSlicingApi;
  recipes: RecipeApi;
  support: SettingsSupport;
  /** The workspace on screen (its commands are the palette's). */
  active?: boolean;
  notify: (text: string) => void;
  /** After a project opens (to show Prepare and frame it). */
  onOpened: () => void;
}) {
  const [meta, setMeta] = useState<Meta>(newMeta);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [plan, setPlan] = useState<{ recipe: Recipe; plan: RecipePlan } | null>(null);
  const [recovery, setRecovery] = useState<{ at: string; project: unknown; geometry: Map<string, Float32Array | Uint8Array> } | null>(null);
  const [autosaveOn, setAutosaveOn] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<string | null>(null);
  const backend = useMemo(() => (typeof window === "undefined" ? null : idbBackend()), []);
  const library = useMemo(() => (backend ? new ProjectLibrary(backend) : null), [backend]);
  const autosave = useMemo(() => (backend ? new Autosave(backend) : null), [backend]);

  // What a save captures: if it differs from the last save, there are unsaved changes.
  const settingsKey = JSON.stringify(recipes.changes()) + recipes.quality + (recipes.catalogId ?? "");
  const key = useMemo(() => JSON.stringify([snap.state.plates, snap.state.entities.map((e) => e.kind === "mesh" ? [e.id, e.name, e.assetId, e.transform, e.plateId, e.visible, e.locked, e.role, e.parentId, e.overrides, e.ranges, e.layerProfile, e.paint?.support && fnv(e.paint.support), e.paint?.seam && fnv(e.paint.seam), e.paint?.material && fnv(e.paint.material), e.slot] : e.id), settingsKey]), [snap.state.plates, snap.state.entities, settingsKey]);
  const hasContent = snap.allMeshes.length > 0 || snap.state.plates.length > 1;
  const dirty = hasContent && key !== savedKey;
  const markSaved = useCallback(() => { setSavedKey(key); store?.markSaved(); }, [key, store]);
  const settleAfterOpen = useRef(false);
  useEffect(() => {
    // After opening, the first settled state is the saved one.
    if (!settleAfterOpen.current) return;
    const t = setTimeout(() => { settleAfterOpen.current = false; setSavedKey(key); }, 1500);
    return () => clearTimeout(t);
  }, [key]);

  // ---- open --------------------------------------------------------------------------------
  const openUnpacked = useCallback(async (u: UnpackedProject, from: { handle?: FileSystemFileHandle | null; inLibrary?: boolean; id?: string }) => {
    if (!store) return;
    const p = u.project;
    // A custom printer the project carries is added only if the person agrees; it's checked like any imported profile.
    if (p.printer.kind === "custom" && !loadProfiles().some((x) => `${USER_PREFIX}${x.id}` === (p.printer as { id: string }).id)) {
      const prof = p.printer.profile ? cleanProfile(p.printer.profile) : null;
      if (prof && window.confirm(`This project uses the custom printer “${p.printer.name}”, which isn't in this browser. Add it? It's checked like any imported profile and stays experimental.`)) saveProfiles([...loadProfiles(), prof]);
      else notify(`The custom printer “${p.printer.name}” isn't in this browser: the current printer is kept, and slices must be made again.`);
    }
    const assets: MeshAsset[] = p.assets.map((a) => {
      const positions = u.geometry.get(a.path)!;
      const { analysis, hull } = analyzeMesh(positions);
      return { id: a.id, name: a.name, format: a.format, fileName: a.fileName, sha256: a.sha256, unit: a.unit as MeshAsset["unit"], positions, preview: null, hull, sourceOffset: a.sourceOffset, analysis, warnings: [] };
    });
    const objects: MeshEntity[] = p.workspace.objects.map((o) => ({
      id: o.id, kind: "mesh", name: o.name, format: o.format, assetId: o.assetId, visible: o.visible, locked: o.locked, transform: o.transform,
      sizeMm: assets.find((a) => a.id === o.assetId)!.analysis.size, plateId: o.plateId, ...(o.role ? { role: o.role, parentId: o.parentId } : {}),
      ...(o.overrides ? { overrides: o.overrides } : {}), ...(o.ranges ? { ranges: o.ranges } : {}), ...(o.layerProfile ? { layerProfile: o.layerProfile } : {}),
      ...(o.paint ? { paint: { ...(o.paint.support && u.paint.get(o.paint.support) ? { support: u.paint.get(o.paint.support) } : {}), ...(o.paint.seam && u.paint.get(o.paint.seam) ? { seam: u.paint.get(o.paint.seam) } : {}), ...(o.paint.material && u.paint.get(o.paint.material) ? { material: u.paint.get(o.paint.material) } : {}) } } : {}),
      ...(o.slot ? { slot: o.slot } : {}),
      ...(o.provenance ? { provenance: o.provenance } : {}),
      ...(o.text ? { text: o.text } : {}),
    }));
    store.loadWorkspace({ plates: p.workspace.plates as Plate[], activePlate: p.workspace.activePlate, objects, assets });
    if (p.budget) try { localSet(BUDGET_KEY, JSON.stringify(cleanInputs(p.budget))); } catch { /* not remembered */ }
    const slices: RestoredSlice[] = (p.slices ?? []).map((s) => {
      const raw = s as unknown as { engineReported?: Record<string, number>; warnings?: unknown };
      const er = raw.engineReported && typeof raw.engineReported === "object" ? Object.fromEntries(Object.entries(raw.engineReported).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) : {};
      return { plateId: s.plateId, engine: { ...s.engine, name: "", license: "", source: "" } as RestoredSlice["engine"], file: new File([u.gcode.get(s.path)! as Uint8Array<ArrayBuffer>], `${safeName(p.name)}.gcode`, { type: "text/x-gcode" }), fingerprint: s.fingerprint, settingsHash: s.settingsHash, engineReported: er, warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w): w is string => typeof w === "string").slice(0, 20) : [] };
    });
    slicing.importProject({ printer: p.printer, settings: p.settings, slices });
    setMeta({ id: from.id ?? newMeta().id, name: p.name, created: p.created || new Date().toISOString(), handle: from.handle ?? null, inLibrary: !!from.inLibrary });
    settleAfterOpen.current = true;
    onOpened();
    notify(`Opened “${p.name}”: ${p.workspace.plates.length} plate${p.workspace.plates.length === 1 ? "" : "s"}, ${objects.filter((o) => !o.role).length} object${objects.length === 1 ? "" : "s"}.`);
  }, [store, slicing, notify, onOpened]);

  const confirmDiscard = () => !dirty || window.confirm("The current project has unsaved changes. Discard them?");
  const openBytes = useCallback(async (bytes: Uint8Array, from: { handle?: FileSystemFileHandle | null; inLibrary?: boolean; id?: string }) => {
    setBusy("Opening…");
    try {
      await openUnpacked(await unpackInWorker(bytes), from);
    } catch (e) {
      notify(e instanceof ProjectError ? e.message : `The project couldn't be opened: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }, [openUnpacked, notify]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const open = async () => {
    setMenu(false);
    if (!confirmDiscard()) return;
    const w = window as FsWindow;
    if (w.showOpenFilePicker) {
      try {
        const [h] = await w.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
        const f = await h.getFile();
        await openBytes(new Uint8Array(await f.arrayBuffer()), { handle: h });
      } catch (e) {
        if ((e as Error).name !== "AbortError") notify((e as Error).message);
      }
    } else inputRef.current?.click();
  };

  // ---- save ----------------------------------------------------------------------------------
  const pack = useCallback(async (opts = { slices: true, baseline: false }) => {
    if (!store) throw new Error("Nothing to save.");
    return packInWorker(await withGcode(describe(store, slicing, meta, opts)));
  }, [store, slicing, meta]);
  const summaryOf = (bytes: Uint8Array, m: Meta): ProjectSummary => ({ id: m.id, name: m.name, modified: new Date().toISOString(), plates: snap.state.plates.length, objects: snap.allMeshes.length, bytes: bytes.byteLength });
  const save = useCallback(async (as = false) => {
    if (!store || busy) return;
    setMenu(false);
    let m = meta;
    if (as) {
      const name = window.prompt("Save the project as:", meta.name === "Untitled project" ? "" : `${meta.name} copy`);
      if (!name?.trim()) return;
      m = { ...newMeta(), name: name.trim().slice(0, 120), created: meta.created };
    }
    setBusy("Saving…");
    try {
      const bytes = await pack();
      const w = window as FsWindow;
      if (!as && m.handle) {
        const wr = await (m.handle as unknown as { createWritable: () => Promise<{ write: (b: Uint8Array) => Promise<void>; close: () => Promise<void> }> }).createWritable();
        await wr.write(bytes);
        await wr.close();
      } else if (as && w.showSaveFilePicker) {
        try {
          const h = await w.showSaveFilePicker({ suggestedName: `${safeName(m.name)}${PROJECT_EXT}`, types: PICKER_TYPES });
          const wr = await (h as unknown as { createWritable: () => Promise<{ write: (b: Uint8Array) => Promise<void>; close: () => Promise<void> }> }).createWritable();
          await wr.write(bytes);
          await wr.close();
          m = { ...m, handle: h };
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
          throw e;
        }
      } else if (as) download(bytes, `${safeName(m.name)}${PROJECT_EXT}`, "application/octet-stream");
      // Always also kept in this browser's library (no account; remove it there any time).
      if (library) {
        try {
          await library.save(summaryOf(bytes, m), bytes);
          m = { ...m, inLibrary: true };
        } catch (e) {
          if (!m.handle) throw e instanceof QuotaExceeded ? e : new Error("This browser couldn't store the project. Use Save as to keep it as a file.");
        }
      }
      setMeta(m);
      markSaved();
      notify(m.handle ? `Saved “${m.name}”.` : `Saved “${m.name}” in this browser.`);
    } catch (e) {
      notify((e as Error).message || "Saving failed.");
    } finally {
      setBusy(null);
    }
  }, [store, busy, meta, pack, library, markSaved, notify, snap.state.plates.length, snap.allMeshes.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportProject = async (opts: { slices: boolean; baseline: boolean }) => {
    setExportOpen(false);
    setBusy("Exporting…");
    try {
      download(await pack(opts), `${safeName(meta.name)}${PROJECT_EXT}`, "application/octet-stream");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const reset = () => {
    setMenu(false);
    if (!store || !confirmDiscard()) return;
    store.clear();
    setMeta(newMeta());
    setSavedKey(null);
  };
  const rename = () => {
    setMenu(false);
    const name = window.prompt("Project name:", meta.name);
    if (!name?.trim()) return;
    setMeta((m) => ({ ...m, name: name.trim().slice(0, 120) }));
    if (meta.inLibrary) void library?.rename(meta.id, name.trim());
  };
  const duplicate = async () => {
    setMenu(false);
    if (!library) return;
    setBusy("Duplicating…");
    try {
      const m = { ...newMeta(), name: `${meta.name} copy` };
      const bytes = await pack();
      await library.save(summaryOf(bytes, m), bytes);
      notify(`Saved a copy, “${m.name}”, in this browser's projects.`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // ---- autosave and recovery ------------------------------------------------------------------------
  useEffect(() => {
    let on = false;
    try { on = localGet(AUTOSAVE_KEY) === "on"; } catch { on = false; }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- per-browser preference read once
    setAutosaveOn(on);
    // Autosave is opt-in and turning it off removes its data: with it off there is nothing to
    // recover, and the browser's storage isn't touched at all (no database is created).
    if (!autosave || !on) return;
    if (!inPractice()) autosave.read().then((r) => { if (r) setRecovery(r); }, () => {});
  }, [autosave]);
  const setAutosave = async (on: boolean) => {
    try { localSet(AUTOSAVE_KEY, on ? "on" : "off"); } catch { /* not remembered */ }
    setAutosaveOn(on);
    if (!on) {
      await autosave?.discard().catch(() => {});
      setAutosaveStatus(null);
      notify("Autosave is off, and its saved data was removed from this browser.");
    } else notify("Autosave is on: this workspace is kept in this browser as you work.");
  };
  useEffect(() => {
    if (!autosaveOn || !autosave || !store || !hasContent || recovery) return;
    const t = setTimeout(() => {
      const d = describe(store, slicing, meta, { slices: false, baseline: false });
      autosave.write({ format: "spoolroom-project", schema: PROJECT_SCHEMA, ...d.input.project, extensions: {} }, new Map<string, Float32Array | Uint8Array>([...d.input.geometry, ...(d.input.paint ?? [])]))
        .then(() => setAutosaveStatus(`Autosaved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`))
        .catch((e) => {
          setAutosaveStatus(null);
          if (e instanceof QuotaExceeded) { void setAutosave(false); notify("Autosave stopped: this browser's storage is full. Save the project as a file."); }
          else notify(`Autosave failed: ${(e as Error).message}`);
        });
    }, 2500);
    return () => clearTimeout(t);
  }, [key, autosaveOn, autosave, store, hasContent, recovery]); // eslint-disable-line react-hooks/exhaustive-deps
  const restoreRecovery = async () => {
    if (!recovery) return;
    try {
      const project = validateProject(recovery.project);
      const geometry = new Map<string, Float32Array>(), paint = new Map<string, Uint8Array>();
      for (const [k, v] of recovery.geometry) if (v instanceof Float32Array) geometry.set(k, v); else paint.set(k, v);
      await openUnpacked({ project, geometry, gcode: new Map(), paint }, {});
      setMeta((m) => ({ ...m, name: project.name }));
      settleAfterOpen.current = false;
      setSavedKey(null);
    } catch (e) {
      notify(e instanceof ProjectError ? `The recovered work couldn't be restored: ${e.message}` : (e as Error).message);
    }
    setRecovery(null);
  };
  const discardRecovery = async () => {
    await autosave?.discard().catch(() => {});
    setRecovery(null);
  };

  // ---- recipes ----------------------------------------------------------------------------------
  const showPlan = useCallback((r: Recipe) => {
    if (!recipes.profile) return notify("Choose a printer before applying a recipe.");
    setPlan({ recipe: r, plan: planRecipe(r, recipes.settings, recipes.profile, support, ORCAWASM.engineVersion) });
  }, [recipes.profile, recipes.settings, support, notify]);
  const buildRecipe = () => makeRecipe({
    name: meta.name === "Untitled project" ? `${recipes.printerName} recipe` : meta.name, printer: { name: recipes.printerName, nozzleMm: recipes.profile?.nozzleMm ?? 0.4, ...(recipes.catalogId && !recipes.catalogId.startsWith(USER_PREFIX) ? { catalogId: recipes.catalogId } : {}) },
    material: recipes.settings.materialType, quality: recipes.quality, settings: recipes.changes(), app: APP_VERSION, engine: { id: "orcawasm", version: ORCAWASM.engineVersion },
    ...(recipes.materials ? { materials: recipes.materials } : {}),
  });
  const exportRecipe = () => { setMenu(false); const r = buildRecipe(); download(JSON.stringify(r, null, 2), `${safeName(r.name)}${RECIPE_EXT}`, "application/json"); };
  const copyRecipeLink = async () => {
    setMenu(false);
    try {
      const url = `${location.origin}${location.pathname}#${recipeToFragment(buildRecipe())}`;
      await navigator.clipboard.writeText(url);
      notify("Recipe link copied. It holds the settings only — no models — and nothing is uploaded.");
    } catch (e) {
      notify(e instanceof RecipeError ? e.message : "Couldn't copy the link.");
    }
  };
  const recipeInput = useRef<HTMLInputElement | null>(null);
  // A recipe link: offered once the printer is known; the fragment is cleared either way.
  const linkRecipe = useRef<Recipe | null | undefined>(undefined);
  useEffect(() => {
    if (linkRecipe.current !== undefined) return;
    try {
      linkRecipe.current = recipeFromFragment(location.hash);
    } catch (e) {
      linkRecipe.current = null;
      notify((e as Error).message);
    }
    if (location.hash.includes("recipe=")) history.replaceState(null, "", location.pathname + location.search);
  }, [notify]);
  useEffect(() => {
    if (linkRecipe.current && recipes.profile) {
      const r = linkRecipe.current;
      linkRecipe.current = null;
      showPlan(r);
    }
  }, [recipes.profile, showPlan]);

  // ---- shortcuts ----------------------------------------------------------------------------------
  const saveRef = useRef(save);
  const activeRef = useRef(active);
  useEffect(() => { saveRef.current = save; activeRef.current = active; });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!activeRef.current || !(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      void saveRef.current(e.shiftKey);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  // Command palette (Experience & Learn).
  const projectCommands: Command[] = [
    { id: "project-save", title: "Save project", group: "Project", shortcut: "mod+s", run: () => { void save(false); } },
    { id: "project-save-as", title: "Save project as…", group: "Project", shortcut: "mod+shift+s", run: () => { void save(true); } },
    { id: "project-open", title: "Open project…", group: "Project", keywords: "spoolroom file", run: () => { void open(); } },
    { id: "recipe-export", title: "Export settings as a recipe", group: "Project", keywords: "share settings", run: exportRecipe },
    { id: "recipe-link", title: "Copy recipe link", group: "Project", keywords: "share settings url", run: () => { void copyRecipeLink(); } },
  ];
  useRegisterCommands("project", projectCommands, active);
  // ---- UI ----------------------------------------------------------------------------------------
  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-surface-2 disabled:opacity-40";
  const control: ReactNode = (
    <div className="relative">
      <button type="button" onClick={() => setMenu((o) => !o)} aria-expanded={menu} aria-haspopup="menu" data-testid="project-button"
        className="flex h-8 max-w-24 shrink items-center min-[1440px]:max-w-40 2xl:max-w-56 gap-1.5 rounded-lg px-2 text-[12.5px] font-medium hover:bg-surface-2" title={`${meta.name} — ${dirty ? "unsaved changes" : autosaveStatus ?? "saved"}`} aria-label={`Project: ${meta.name}`}>
        {/* Narrow headers show only the icon; the name is in the tooltip and the menu. */}
        <FolderOpen size={14} className="shrink-0 text-muted min-[1180px]:hidden" aria-hidden />
        <span className="hidden truncate min-[1180px]:inline" data-testid="project-name">{meta.name}</span>
        {dirty && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label="Unsaved changes" data-testid="project-dirty" />}
        <ChevronDown size={13} className="hidden shrink-0 text-muted min-[1180px]:block" />
      </button>
      {busy && <span className="absolute top-full left-2 mt-0.5 text-[10.5px] text-muted" role="status">{busy}</span>}
      {menu && (
        <div className="absolute top-full left-0 z-50 mt-1 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow)]" role="menu" data-testid="project-menu" onKeyDown={(e) => { if (e.key === "Escape") setMenu(false); }}>
          <button type="button" className={item} onClick={reset} data-testid="project-new">New project</button>
          <button type="button" className={item} onClick={() => void open()} data-testid="project-open"><FolderOpen size={13} /> Open…</button>
          <button type="button" className={item} onClick={() => { setMenu(false); setLibraryOpen(true); }} data-testid="project-library"><BookOpen size={13} /> Projects in this browser…</button>
          <div className="my-1 border-t border-line" />
          <button type="button" className={item} disabled={!hasContent} onClick={() => void save(false)} data-testid="project-save"><Save size={13} /> Save <span className="ml-auto text-[11px] text-muted">⌘S</span></button>
          <button type="button" className={item} disabled={!hasContent} onClick={() => void save(true)} data-testid="project-save-as">Save as… <span className="ml-auto text-[11px] text-muted">⇧⌘S</span></button>
          <button type="button" className={item} onClick={rename} data-testid="project-rename">Rename…</button>
          <button type="button" className={item} disabled={!hasContent} onClick={() => void duplicate()} data-testid="project-duplicate">Duplicate</button>
          <button type="button" className={item} disabled={!hasContent} onClick={() => { setMenu(false); setExportOpen(true); }} data-testid="project-export">Export file…</button>
          <button type="button" className={item} onClick={reset} data-testid="project-close">Close project</button>
          <div className="my-1 border-t border-line" />
          <button type="button" className={item} onClick={exportRecipe} data-testid="recipe-export">Export recipe…</button>
          <button type="button" className={item} onClick={() => void copyRecipeLink()} data-testid="recipe-link"><Link2 size={13} /> Copy recipe link</button>
          <button type="button" className={item} onClick={() => { setMenu(false); recipeInput.current?.click(); }} data-testid="recipe-import">Apply a recipe…</button>
          <div className="my-1 border-t border-line" />
          <label className={cn(item, "cursor-pointer")}><input type="checkbox" checked={autosaveOn} onChange={(e) => void setAutosave(e.target.checked)} data-testid="autosave-toggle" /> Autosave in this browser</label>
          <p className="px-2 pb-1 text-[11px] text-muted">{autosaveOn ? autosaveStatus ?? "On — models and settings are kept locally as you work." : "Off — nothing is kept unless you save."}</p>
        </div>
      )}
      <input ref={inputRef} type="file" accept={PROJECT_EXT} hidden data-testid="project-file-input" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) await openBytes(new Uint8Array(await f.arrayBuffer()), {});
      }} />
      <input ref={recipeInput} type="file" accept={`${RECIPE_EXT},application/json`} hidden data-testid="recipe-file-input" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        try {
          if (f.size > 256 * 1024) throw new RecipeError("That file is too large to be a recipe.");
          showPlan(parseRecipe(JSON.parse(await f.text())));
        } catch (err) {
          notify(err instanceof RecipeError ? err.message : "That file isn't a Spoolroom recipe.");
        }
      }} />
    </div>
  );

  const dialogs: ReactNode = (
    <>
      {libraryOpen && library && <LibraryDialog library={library} onClose={() => setLibraryOpen(false)} onOpen={async (id) => {
        if (!confirmDiscard()) return;
        const bytes = await library.load(id);
        setLibraryOpen(false);
        if (bytes) await openBytes(bytes, { inLibrary: true, id });
      }} />}
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} onExport={(o) => void exportProject(o)} />}
      {plan && <RecipeDialog plan={plan} onClose={() => setPlan(null)} onApply={() => { if (plan.plan.changes.length) recipes.apply(plan.plan.next, plan.recipe.name); if (plan.plan.materials) recipes.setMaterials(plan.plan.materials, plan.recipe.name); setPlan(null); }} />}
    </>
  );
  const recoveryBanner: ReactNode = recovery && !hasContent ? (
    <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-xl border border-accent/50 bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="alert" data-testid="recovery">
      <span>Unsaved work from {new Date(recovery.at).toLocaleString()} was kept in this browser.</span>
      <button type="button" className="font-medium underline underline-offset-4" onClick={() => void restoreRecovery()} data-testid="recovery-restore">Restore</button>
      <button type="button" className="text-muted underline underline-offset-4" onClick={() => void discardRecovery()} data-testid="recovery-discard">Discard</button>
    </div>
  ) : null;

  return { control, dialogs, recoveryBanner, dirty, name: meta.name };
}

function LibraryDialog({ library, onClose, onOpen }: { library: ProjectLibrary; onClose: () => void; onOpen: (id: string) => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    library.list().then(setList, (e: Error) => { setList([]); setError(e.message); });
    void storageEstimate().then(setUsage);
  }, [library]);
  useEffect(() => refresh(), [refresh]);
  const mb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  return (
    <Modal title="Projects in this browser" onClose={onClose} testid="library-dialog"
      footer={<><span className="mr-auto text-[11px] text-muted">{usage ? `Using ${mb(usage.usage)} of ${mb(usage.quota)} available to this site.` : ""}</span><button type="button" className="h-8 rounded-lg border border-line px-3 text-[12.5px]" onClick={onClose}><X size={13} className="inline" /> Close</button></>}>
      {error && <p className="text-[12.5px] text-danger" role="alert">{error}</p>}
      {!list ? <p className="text-[12.5px] text-muted">Loading…</p> : list.length === 0 ? <p className="text-[12.5px] text-muted">No projects saved in this browser yet. Save one from the project menu.</p> : (
        <ul className="flex flex-col divide-y divide-line" data-testid="library-list">
          {list.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2 text-[12.5px]" data-testid="library-item">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(p.id)} data-testid="library-open">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="num text-[11.5px] text-muted">{new Date(p.modified).toLocaleString()} · {p.plates} plate{p.plates === 1 ? "" : "s"} · {p.objects} object{p.objects === 1 ? "" : "s"} · {mb(p.bytes)}</span>
              </button>
              <button type="button" className="text-[12px] text-muted underline underline-offset-4" onClick={async () => { const n = window.prompt("Project name:", p.name); if (n?.trim()) { await library.rename(p.id, n.trim()); refresh(); } }}>Rename</button>
              <button type="button" className="rounded p-1 text-muted hover:text-danger" aria-label={`Delete ${p.name}`} onClick={async () => { if (window.confirm(`Delete “${p.name}” from this browser? This can't be undone.`)) { await library.remove(p.id); refresh(); } }} data-testid="library-delete"><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ExportDialog({ onClose, onExport }: { onClose: () => void; onExport: (o: { slices: boolean; baseline: boolean }) => void }) {
  const [slices, setSlices] = useState(true);
  const [baseline, setBaseline] = useState(false);
  return (
    <Modal title="Export project" onClose={onClose} testid="export-project-dialog"
      footer={<><button type="button" className="h-8 rounded-lg border border-line px-3 text-[12.5px]" onClick={onClose}>Cancel</button><button type="button" className="h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg" onClick={() => onExport({ slices, baseline })} data-testid="export-project-confirm">Export {PROJECT_EXT}</button></>}>
      <p className="text-[12.5px] text-muted">The file holds the plates, models, printer and settings. It never holds your account, household records or credentials.</p>
      <label className="mt-3 flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={slices} onChange={(e) => setSlices(e.target.checked)} /> Include current slices (checked again when opened; usable only if nothing changed)</label>
      <label className="mt-1.5 flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={baseline} onChange={(e) => setBaseline(e.target.checked)} /> Include the comparison baseline</label>
    </Modal>
  );
}

function RecipeDialog({ plan, onClose, onApply }: { plan: { recipe: Recipe; plan: RecipePlan }; onClose: () => void; onApply: () => void }) {
  const errors = plan.plan.issues.filter((i) => i.severity === "error");
  return (
    <Modal title={`Apply the recipe “${plan.recipe.name}”`} onClose={onClose} testid="recipe-dialog"
      footer={<><button type="button" className="h-8 rounded-lg border border-line px-3 text-[12.5px]" onClick={onClose}>Keep my settings</button><button type="button" className="h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40" disabled={errors.length > 0 || (plan.plan.changes.length === 0 && !plan.plan.materials)} onClick={onApply} data-testid="recipe-apply">Apply {plan.plan.changes.length} change{plan.plan.changes.length === 1 ? "" : "s"}{plan.plan.materials ? ` and ${plan.plan.materials.slots.length} materials` : ""}</button></>}>
      <p className="text-[12px] text-muted">For {plan.recipe.printer.name} · {plan.recipe.printer.nozzleMm} mm nozzle · {plan.recipe.material}{plan.recipe.provenance.engine.version ? ` · engine ${plan.recipe.provenance.engine.version}` : ""}</p>
      {plan.recipe.notes && <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12.5px] whitespace-pre-wrap">{plan.recipe.notes}</p>}
      {plan.plan.notes.length > 0 && <ul className="mt-2 flex flex-col gap-1 text-[12px] text-warn" data-testid="recipe-notes">{plan.plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {errors.length > 0 && <ul className="mt-2 flex flex-col gap-1 text-[12px] text-danger" role="alert" data-testid="recipe-errors">{errors.map((n) => <li key={n.code + n.message}>{n.message}</li>)}</ul>}
      <table className="mt-3 w-full text-[12.5px]" data-testid="recipe-changes">
        <tbody>{plan.plan.changes.map((c) => <tr key={c.id} className="border-t border-line/60"><td className="py-1 text-muted">{c.label}</td><td className="num py-1 text-right text-muted">{c.from}</td><td className="px-1 text-faint">→</td><td className="num py-1 text-right">{c.to}</td></tr>)}</tbody>
      </table>
      {plan.plan.materials && <p className="mt-2 text-[12.5px]" data-testid="recipe-materials">Plate materials: {plan.plan.materials.slots.map((m, i) => `${i + 1} ${m.label || m.material} ${m.nozzleTemp} °C`).join(" · ")} · flush ×{plan.plan.materials.purge.flushMultiplier}</p>}
      {plan.plan.changes.length === 0 && !plan.plan.materials && <p className="mt-2 text-[12.5px] text-muted">Your settings already match this recipe.</p>}
      <p className="mt-3 text-[11px] text-faint">Recipes hold settings only — no models or G-code — and are checked against your printer before anything changes.</p>
    </Modal>
  );
}

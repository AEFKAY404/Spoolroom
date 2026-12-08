"use client";

import { localGet, localSet } from "@/lib/local-store";
import { createPortal } from "react-dom";
import { portalTarget } from "../ui/portal";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleSlash, ClipboardCheck, Download, FlaskConical, Loader2, Lock, Scissors, X, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { estimateMassMg, toStoredAnalysis, type GcodeAnalysis } from "@/lib/gcode";
import type { PrinterProfile } from "@/lib/printers/profile";
import { compareSummaries, groupsFromToolpath, type SliceSummary } from "@/lib/slicing/compare";
import { validateSliceRequest, type SliceProgress, type SliceRequest, type SliceResult } from "@/lib/slicing/contract";
import { orcaCapabilities } from "@/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { validateGeneratedGcode, type GcodeValidation } from "@/lib/slicing/gcode-validate";
import { defaultSettings, MATERIAL_PRESETS, matchSlicingPrinter, materialFromName, QUALITY_PRESETS, SV06_SLICING, type QualityPresetId, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { MATERIAL_FIELDS, QUALITY_FIELDS, WIDTH_FIELDS } from "@/lib/slicing/settings/derived";
import { FIELD_BY_ID, FIELDS, SETTINGS_VERSION, type MaterialType, type PrintSettings, type SettingId } from "@/lib/slicing/settings/schema";
import { validateSettings } from "@/lib/slicing/settings/validate";
import { buildSliceConfig, type SliceConfig } from "@/lib/slicing/slice-config";
import { exportUnlocked, VALIDATION_STAGES, validationFileName, validationStageFor, validationStatus, type ValidationStage } from "@/lib/slicing/validation";
import { exportDecision, exportFileName, type ExportDecision } from "@/lib/slicing/export";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import type { DeviceBudget } from "../budget";
import { meshBudgetFor } from "../prepare/budget";
import type { PrepareSnapshot, PrepareStore } from "../prepare/store";
import type { CatalogEntry, CatalogIndex, CatalogMaterial } from "@/lib/printers/registry/types";
import { Section as InspectorSection, type StudioSpool } from "../ui/inspector";
import type { CatalogChoice, PrinterPrefs } from "./catalog-printer";
import { ConfigControl, MachinePopover, SettingsBody, SettingsPanel } from "./settings-panel";
import type { Choice, MachineInfo, QualityOption, SectionFocus, SettingsCtl, SettingsView } from "./settings-ctl";
import { SlicingClient, type EngineState } from "./client";
import { buildSliceRequest, plateSignature } from "./plate";
import { resolveCalibration } from "./calibration-plate";
import { colorPlan, colorUseOf, materialPlan, plateColors, plateMaterials } from "./color-changes";
import { materialCapability, materialUse, type MaterialSlot, type MaterialUse } from "@/lib/slicing/multi-material";
import { MaterialsPanel } from "./materials-panel";
import { OfflineControl } from "./offline-control";
import { IntentDialog } from "../explain/intent-ui";
import { useRegisterCommands, type Command } from "../commands/registry";
import { emitStudio } from "../learn/events";
import { inPractice } from "@/lib/local-store";
import type { PlateColors } from "../scene/workspace";
import { itemsFromChecks } from "@/lib/preflight/preflight";
import { gramsOf } from "@/lib/budget/budget";
import { compareWithBaseline, freezeBaseline, geometryKey, type Baseline, type BaselineStats } from "@/lib/slicing/baseline";
import { BaselineSection, type BaselineUI } from "./baseline-ui";
import type { ProjectPrinter } from "@/lib/project/format";
import { USER_PREFIX } from "@/lib/printers/user/profile";
import { loadProfiles } from "@/lib/printers/user/store";
import { useLab } from "./use-lab";
import { LabDialog, type LabController } from "./lab-ui";
import { PreflightList } from "../prepare/preflight-ui";
import { CalibrationCard, CalibrationDialog, recordResult } from "./calibration-ui";
import { buildCalibration, type CalibrationKind, type CalibrationParams } from "@/lib/calibration/calibration";
import { validatePlate } from "@/lib/mesh/validate";
import { zipStore } from "@/lib/files/zip-write";
import { checkSlicingSupport, engineInstalled } from "./support";

/**
 * Print configuration and local slicing inside Studio (docs/SLICER_ARCHITECTURE.md,
 * docs/PRINT_CONFIGURATION.md). The engine is downloaded only when the user prepares it or
 * slices. Generated G-code stays in memory, opens in the existing Preview, and is never stored
 * or uploaded; slicing never touches accounting — only an explicit registration does.
 */

const CAPS = orcaCapabilities("browser-worker");
/** Set at build time (next.config.ts): false when this build doesn't ship the slicing engine. */
const ENGINE_AVAILABLE = process.env.NEXT_PUBLIC_SLICING_ENGINE === "available";
const COMING_SOON = "Local slicing is coming soon.";
const PREFS_KEY = "spoolroom.slicing.v1";
const MAX_SUMMARIES = 8;

interface Prefs {
  v: 1;
  quality: QualityPresetId;
  overrides: Partial<PrintSettings>;
  presets: { name: string; quality: QualityPresetId; overrides: Partial<PrintSettings> }[];
  /** Customisations for a catalog printer + process + material (reset when any of them changes). */
  catalog?: { key: string; overrides: Partial<PrintSettings> };
}

/** Only known settings with values of the right type survive (untrusted local data). */
function cleanOverrides(o: unknown): Partial<PrintSettings> {
  const out: Record<string, unknown> = {};
  if (!o || typeof o !== "object") return out;
  for (const f of FIELDS) {
    const v = (o as Record<string, unknown>)[f.id];
    if (v === undefined) continue;
    if (f.kind === "number" && typeof v === "number" && Number.isFinite(v)) out[f.id] = v;
    else if (f.kind === "enum" && typeof v === "string" && f.options.some((x) => x.value === v)) out[f.id] = v;
    else if (f.kind === "bool" && typeof v === "boolean") out[f.id] = v;
  }
  delete out.filamentDiameter; // physical spool attributes always come from the spool
  delete out.density;
  return out as Partial<PrintSettings>;
}
function loadPrefs(): Prefs {
  const empty: Prefs = { v: 1, quality: "standard", overrides: {}, presets: [] };
  try {
    const raw = JSON.parse(localGet(PREFS_KEY) ?? "null");
    if (!raw || raw.v !== 1) return empty;
    const q = (k: unknown): QualityPresetId => (k === "fine" || k === "draft" ? k : "standard");
    return {
      v: 1,
      quality: q(raw.quality),
      overrides: cleanOverrides(raw.overrides),
      presets: Array.isArray(raw.presets) ? raw.presets.slice(0, 20).filter((p: { name?: unknown }) => typeof p?.name === "string").map((p: { name: string; quality: unknown; overrides: unknown }) => ({ name: p.name.slice(0, 60), quality: q(p.quality), overrides: cleanOverrides(p.overrides) })) : [],
      ...(raw.catalog && typeof raw.catalog.key === "string" && raw.catalog.key.length < 400 ? { catalog: { key: raw.catalog.key, overrides: cleanOverrides(raw.catalog.overrides) } } : {}),
    };
  } catch {
    return empty;
  }
}
function savePrefs(p: Prefs) {
  try {
    localSet(PREFS_KEY, JSON.stringify(p));
  } catch {
    // storage unavailable: settings just aren't remembered
  }
}

/** A project's slice as restored (checked against the plate before it becomes current). */
export interface RestoredSlice {
  plateId: string;
  file: File;
  fingerprint: string;
  engine: SliceResult["engine"];
  settingsHash: string;
  engineReported: SliceResult["engineReported"];
  warnings: string[];
}
export interface ProjectSlicing {
  printer: ProjectPrinter;
  settings: { quality: string; overrides: Record<string, unknown> };
  slices: RestoredSlice[];
  baseline: { file: File; meta: Record<string, unknown> } | null;
}
/** A custom printer's profile (for a project to carry it). */
const customProfileOf = (entryId: string) => loadProfiles().find((p) => `${USER_PREFIX}${p.id}` === entryId) ?? null;

export interface GeneratedSlice {
  /**
   * v2.7.1: filament per colour, measured from this G-code (only with colour changes): each
   * colour's starting height and the filament length extruded with it, and the manual swaps.
   */
  colorUse?: { segments: { color: string; label?: string; fromZ: number; lengthMm: number }[]; swaps: number; command: string };
  /** v2.7.2: the plate's materials when it was sliced, and what each printed (parsed from the G-code). */
  materials?: { slots: MaterialSlot[]; use: MaterialUse };
  file: File;
  signature: string;
  result: Omit<SliceResult, "gcode">;
  validation: GcodeValidation;
  summaryId: number;
  settings: PrintSettings;
  quality: QualityPresetId;
  /** The reviewed validation print this slice is, if it's exactly one (src/lib/slicing/validation.ts). */
  stage: ValidationStage | null;
  /** The visible objects' names when it was sliced (the download's file name). */
  names: string[];
  /** Overall size of the sliced objects on the plate, mm (X, Y, Z). */
  plateSizeMm: [number, number, number] | null;
  /** The plate it was sliced from (v2.0). */
  plateName: string;
}

const fmtBytes = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const fmtTime = (s: number | null | undefined) => {
  if (!s && s !== 0) return "—";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
const g1 = (mg: number) => `${(mg / 1000).toFixed(1)} g`;

/** Plain-language name of an upstream process ("0.08 mm SuperDetail" → "Super detail"). */
export function processName(label: string) {
  const n = label.replace(/^[\d.]+\s*mm\s*/i, "").trim() || label;
  const known: Record<string, string> = { SuperDetail: "Super detail", UltraDetail: "Ultra detail", Ultradetail: "Ultra detail", HighDetail: "High detail", SuperDraft: "Super draft", Superdraft: "Super draft", "High-Speed": "High speed", HSpeed: "High speed", FastDetail: "Fast detail" };
  return known[n] ?? n;
}

interface Toast { id: number; text: string; undo?: Snap }
/** Everything a replacing choice can change: the settings and (public slicer) the printer choice. */
interface Snap { prefs: Prefs; printer: PrinterPrefs | null }

/** What the machine popover can switch between. */
export interface MachineChoices {
  /** Public slicer: the printer catalog. */
  catalog?: {
    index: CatalogIndex | null;
    recent: string[];
    siblings: CatalogEntry[];
    currentId: string | null;
    choose: (id: string, material?: CatalogMaterial) => void;
    snapshot: () => PrinterPrefs;
    restore: (p: PrinterPrefs) => void;
    openIndex: () => void;
    openSelector: () => void;
  };
  /** Household: the printers saved in Spoolroom. */
  household?: { printers: PrinterProfile[]; id: string; choose: (id: string) => void };
}

const VIEW_KEY = "spoolroom.settings-view.v1";
const INITIAL_PREFS: Prefs = { v: 1, quality: "standard", overrides: {}, presets: [] };

export function useSlicing({ store, snap: plateSnap, printer, catalog = null, machine, spool, spools, setSpoolId, budget, active, initialSlice = null, previewFile, previewAnalysis, previewSummary, onGenerated, onBackToPrepare, onRegister, wide = true, onAddModel, onFocusGcode, onCompareOpen }: {
  store: PrepareStore | null;
  snap: PrepareSnapshot;
  printer: PrinterProfile;
  /** Public slicer: the printer chosen from the catalog (src/studio/slicing/catalog-printer.ts). */
  catalog?: CatalogChoice | null;
  /** Printers the machine popover offers (catalog or household). */
  machine?: MachineChoices;
  /** Desktop layout (≥ 1024 px): floating panel. Below that the settings are shown in the sheet. */
  wide?: boolean;
  /** Opens the model import (the first fix when the plate is empty). */
  onAddModel?: () => void;
  /** Preflight (v2.4): show a G-code check's location in Preview (layer height, point). */
  onFocusGcode?: (z: number | null, point: [number, number, number] | null) => void;
  /** Comparison (v2.4): open a file in Preview keeping the camera and the height on screen. */
  onCompareOpen?: (file: File) => void;
  spool: StudioSpool | null;
  spools: StudioSpool[];
  setSpoolId: (id: string | null) => void;
  budget: DeviceBudget | null;
  /** Prepare mode is showing. */
  active: boolean;
  /** Settings restored from a registered print; applied once, as customisations of the preset. */
  initialSlice?: { name: string; quality: QualityPresetId; settings: PrintSettings } | null;
  previewFile: File | null;
  previewAnalysis: GcodeAnalysis | null;
  previewSummary: ToolpathSummary | null;
  onGenerated: (file: File) => void;
  onBackToPrepare: () => void;
  /** Household only: register the generated print. Guests (no handler) see no registration. */
  onRegister?: (status: "queued" | "completed", sliceConfig: { config: SliceConfig; hash: string }) => void;
}) {
  // ---- engine ---------------------------------------------------------------------------
  const clientRef = useRef<SlicingClient | null>(null);
  const [client, setClient] = useState<SlicingClient | null>(null);
  const getClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new SlicingClient();
      setClient(clientRef.current);
    }
    return clientRef.current;
  }, []);
  useEffect(() => () => {
    clientRef.current?.dispose();
    clientRef.current = null;
  }, []);
  const idle: EngineState = useMemo(() => ({ status: "idle", progress: null, capabilities: null, error: null, initMs: null }), []);
  const engine = useSyncExternalStore(client?.subscribe ?? noopSubscribe, client?.getSnapshot ?? (() => idle), () => idle);
  // Browser capabilities exist only on the client: checked after hydration (no SSR mismatch).
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const support = useMemo(() => (mounted ? checkSlicingSupport(budget) : ({ ok: false, code: "checking", message: "Checking this browser…" } as const)), [budget, mounted]);
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    // Only browsers that can slice ask whether the engine is there: phones never contact it.
    if (!ENGINE_AVAILABLE || !active || installed !== null || !support.ok) return;
    let live = true;
    engineInstalled().then((ok) => live && setInstalled(ok));
    return () => {
      live = false;
    };
  }, [active, installed, support.ok]);

  // ---- settings -------------------------------------------------------------------------
  const [prefs, setPrefs] = useState<Prefs>(INITIAL_PREFS);
  const loaded = useRef(false);
  const [restoredFrom, setRestoredFrom] = useState<string | null>(null);
  useEffect(() => {
    const p = loadPrefs();
    if (initialSlice) {
      // Restored settings: everything that differs from the preset becomes a customisation
      // (diameter and density still come from the selected spool).
      const base = defaultSettings(initialSlice.settings.materialType, initialSlice.quality);
      const overrides = cleanOverrides(Object.fromEntries(Object.entries(initialSlice.settings).filter(([k, v]) => k === "materialType" || base[k as keyof PrintSettings] !== v)));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- applied once, after hydration
      setPrefs({ ...p, quality: initialSlice.quality, overrides });
      setRestoredFrom(initialSlice.name);
    } else setPrefs(p);
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);
  useEffect(() => {
    // Never the placeholder before the saved settings are read (a remount mustn't erase them).
    if (loaded.current && prefs !== INITIAL_PREFS) savePrefs(prefs);
  }, [prefs]);
  // A catalog printer (not the reviewed SV06, which keeps its own presets below) takes its
  // settings from the upstream presets; customisations are kept per printer + process + material.
  // A change of printer, process or material made here carries the person's other changes over
  // (key "*"), which the newly resolved profile then adopts.
  const cat = catalog && !catalog.entry.reviewed ? catalog : null;
  const catKey = cat?.profile?.id ?? null;
  const spoolMaterial = cat ? null : materialFromName(spool?.material);
  const material: MaterialType = cat ? (cat.material as MaterialType) : (prefs.overrides.materialType as MaterialType | undefined) ?? spoolMaterial ?? "PLA";
  const ov: Partial<PrintSettings> = useMemo(() => (cat ? (prefs.catalog && (prefs.catalog.key === "*" || prefs.catalog.key === catKey) ? prefs.catalog.overrides : {}) : prefs.overrides), [cat, catKey, prefs.catalog, prefs.overrides]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the carried changes now belong to the resolved profile
    if (cat && catKey && prefs.catalog?.key === "*") setPrefs((p) => (p.catalog?.key === "*" ? { ...p, catalog: { key: catKey, overrides: p.catalog.overrides } } : p));
  }, [cat, catKey, prefs.catalog?.key]);
  const setOv = useCallback((f: (o: Partial<PrintSettings>) => Partial<PrintSettings>) => setPrefs((p) => {
    if (!cat) return { ...p, overrides: f(p.overrides) };
    const key = p.catalog?.key === "*" ? "*" : catKey;
    if (!key) return p;
    return { ...p, catalog: { key, overrides: f(p.catalog?.key === key ? p.catalog.overrides : {}) } };
  }), [cat, catKey]);
  const base = useMemo(() => (cat?.derived ? { ...cat.derived.settings, materialType: material } : defaultSettings(material, prefs.quality, spool ? { material: spool.material, diameterMm: spool.diameterMm, density: spool.density } : null)), [cat, material, prefs.quality, spool]);
  const settings: PrintSettings = useMemo(() => ({ ...base, ...ov, materialType: material, filamentDiameter: base.filamentDiameter, density: base.density, version: SETTINGS_VERSION }), [base, ov, material]);
  const omit = (o: Partial<PrintSettings>, ids: readonly SettingId[]) => {
    const n = { ...o };
    for (const id of ids) delete n[id];
    return n;
  };
  const resetField = (id: SettingId) => setOv((o) => omit(o, [id]));
  const resetFields = (ids: readonly SettingId[]) => setOv((o) => omit(o, ids.filter((id) => id !== "materialType")));
  const modified = (id: SettingId) => id !== "filamentDiameter" && id !== "density" && id !== "materialType" && ov[id] !== undefined && ov[id] !== base[id];
  /** The person's changes (only those that differ from the preset). */
  const changes = (): Partial<PrintSettings> => Object.fromEntries(FIELDS.filter((f) => modified(f.id)).map((f) => [f.id, ov[f.id]]));

  // Profile values Spoolroom can't represent stay in effect until the person sets that setting.
  const touched = useMemo(() => (cat?.derived ? (Object.keys(ov) as SettingId[]).filter((k) => cat.derived!.foreign[k] !== undefined).sort() : []), [cat, ov]);
  const catProfile: SlicingPrinterProfile | null = useMemo(() => (cat?.profile?.catalog ? { ...cat.profile, catalog: { ...cat.profile.catalog, touched } } : null), [cat, touched]);
  const match = useMemo(() => (cat ? { profile: catProfile, conflicts: [] as string[] } : catalog?.entry.reviewed ? { profile: SV06_SLICING as SlicingPrinterProfile, conflicts: [] as string[] } : matchSlicingPrinter(printer)), [cat, catProfile, catalog, printer]);
  const settingIssues = useMemo(() => (match.profile ? validateSettings(settings, match.profile, CAPS.settings) : []), [settings, match.profile]);

  // ---- choices that replace settings: announced, with Undo --------------------------------
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);
  const snap = (): Snap => ({ prefs, printer: machine?.catalog?.snapshot() ?? null });
  const restore = (x: Snap) => {
    setPrefs(x.prefs);
    if (x.printer && machine?.catalog) machine.catalog.restore(x.printer);
    setToast(null);
  };
  const say = (text: string, undo?: Snap) => setToast({ id: Date.now(), text, undo });
  const labels = (ids: SettingId[]) => ids.map((id) => FIELD_BY_ID.get(id)!.label.toLowerCase()).join(", ");

  const qualities: QualityOption[] = useMemo(() => (cat
    ? cat.processes.map((x) => ({ id: x.id, name: processName(x.label), layerHeight: x.layerHeight, title: x.name }))
    : (["draft", "standard", "fine"] as QualityPresetId[]).map((k) => ({ id: k, name: QUALITY_PRESETS[k].label, layerHeight: QUALITY_PRESETS[k].values.layerHeight, title: QUALITY_PRESETS[k].blurb })))
    .sort((a, b) => b.layerHeight - a.layerHeight), [cat]);
  const quality = qualities.find((x) => x.id === (cat ? cat.process : prefs.quality)) ?? null;

  const chooseQuality = (id: string) => {
    const q = qualities.find((x) => x.id === id);
    if (!q || id === quality?.id) return;
    const before = snap();
    const replaces = cat ? QUALITY_FIELDS : (Object.keys(QUALITY_PRESETS[id as QualityPresetId].values) as SettingId[]);
    const lost = replaces.filter(modified);
    if (cat) {
      setPrefs((p) => ({ ...p, catalog: { key: "*", overrides: omit(changes(), replaces) } }));
      cat.setProcess(id);
    } else setPrefs((p) => ({ ...p, quality: id as QualityPresetId, overrides: omit(p.overrides, replaces) }));
    if (lost.length) say(`${q.name} replaced your ${labels(lost)}.`, before);
  };

  const materialOptions = cat ? cat.materials : (match.profile?.materials ?? SV06_SLICING.materials);
  const chooseMaterial = (m: MaterialType) => {
    if (m === material) return;
    if (!materialOptions.includes(m as never)) return;
    const before = snap();
    const lost = MATERIAL_FIELDS.filter(modified);
    if (cat) {
      setPrefs((p) => ({ ...p, catalog: { key: "*", overrides: omit(changes(), MATERIAL_FIELDS) } }));
      cat.setMaterial(m as never);
    } else setPrefs((p) => ({ ...p, overrides: { ...omit(p.overrides, MATERIAL_FIELDS), materialType: m } }));
    const temps = cat ? "temperatures and cooling from its profile" : `nozzle ${MATERIAL_PRESETS[m].values.nozzleTemp} °C · bed ${MATERIAL_PRESETS[m].values.bedTemp} °C`;
    say(`${m}: ${temps}${lost.length ? `. Replaced your ${labels(lost)}` : ""}.`, before);
  };
  const setField = <K extends SettingId>(id: K, v: PrintSettings[K]) => {
    if (id === "materialType") return chooseMaterial(v as MaterialType);
    // A value equal to the preset isn't a change: the setting follows the preset again.
    setOv((o) => {
      const n = { ...o, [id]: v };
      if (base[id] === v) delete n[id];
      return n;
    });
  };

  /** A catalog printer (or another nozzle of it): its profile sets quality and, for another nozzle, line widths. */
  /** `known`: an entry the index doesn't list yet (a custom printer saved a moment ago). */
  const choosePrinter = (id: string, known?: CatalogEntry) => {
    const api = machine?.catalog;
    if (!api) return machine?.household?.choose(id);
    if (id === api.currentId) return;
    const entry = known?.id === id ? known : api.index?.entries.find((x) => x.id === id);
    if (!entry || entry.status === "unsupported") return;
    const before = snap();
    const nozzleChange = Math.abs(entry.nozzle - (match.profile?.nozzleMm ?? printer.nozzleMm)) > 1e-6;
    const keepMaterial = entry.materials.includes(material as never);
    const replaces = [...QUALITY_FIELDS, ...(nozzleChange ? WIDTH_FIELDS : []), ...(keepMaterial ? [] : MATERIAL_FIELDS)];
    const lost = replaces.filter(modified);
    const carried = omit(changes(), replaces);
    const nextMaterial = keepMaterial ? material : (entry.materials.includes("PLA") ? "PLA" : entry.materials[0]);
    if (entry.reviewed) setPrefs((p) => ({ ...p, overrides: { ...carried, materialType: nextMaterial as MaterialType } }));
    else setPrefs((p) => ({ ...p, catalog: { key: "*", overrides: carried } }));
    api.choose(id, keepMaterial ? (material as never) : undefined);
    const parts = [`${entry.displayName}: ${nozzleChange ? "quality and line widths come" : "quality comes"} from its profile`];
    if (!keepMaterial) parts.push(`${material} isn't in its profile, so ${nextMaterial} is selected`);
    if (lost.length) parts.push(`It replaced your ${labels(lost)}`);
    say(`${parts.join(". ")}. Your other changes were kept.`, before);
  };

  const resetAll = () => {
    if (!FIELDS.some((f) => modified(f.id))) return;
    const before = snap();
    setOv((o) => (!cat && o.materialType ? { materialType: o.materialType } : {}));
    say(`Restored the ${quality?.name ?? "preset"} settings.`, before);
  };

  // Lab (v2.4) uses the same engine: while it runs, nothing else slices.
  const labBuildRef = useRef<(plateId: string, s: PrintSettings) => SliceRequest | null>(() => null);
  const lab = useLab({ getClient, profile: match.profile, caps: CAPS, isolated: mounted && window.crossOriginIsolated === true, buildRequest: (id, st) => labBuildRef.current(id, st) });
  // ---- plate readiness ------------------------------------------------------------------
  const visible = plateSnap.meshes.filter((m) => m.visible);
  const plateErrors = plateSnap.issues.filter((i) => i.severity === "error" && i.code !== "hidden");
  const plateWarnings = plateSnap.issues.filter((i) => i.severity !== "error" && i.code !== "hidden");
  const isolated = mounted && window.crossOriginIsolated === true;
  // A calibration plate (v2.3) slices with its test's settings and steps.
  const activeCal = useMemo(() => resolveCalibration(plateSnap.state.plates.find((p) => p.id === plateSnap.state.activePlate), plateSnap.meshes, settings), [plateSnap.state.plates, plateSnap.state.activePlate, plateSnap.meshes, settings]);
  // v2.7.1: the active plate's colour changes (a calibration plate has none).
  const activeColors = useMemo(() => plateColors(plateSnap.state.plates.find((p) => p.id === plateSnap.state.activePlate)), [plateSnap.state.plates, plateSnap.state.activePlate]);
  // v2.7.2: the active plate's automatic materials (qualified multi-material printers only).
  const activeMaterials = useMemo(() => (activeCal?.calibration ? undefined : plateMaterials(plateSnap.state.plates.find((p) => p.id === plateSnap.state.activePlate), match.profile)), [plateSnap.state.plates, plateSnap.state.activePlate, match.profile, activeCal]);
  const request = useMemo(() => {
    if (!store || !match.profile) return null;
    const r = buildSliceRequest(plateSnap.meshes, store.assets, activeCal?.settings ?? settings, match.profile, plateSnap.volumes);
    if (activeCal?.calibration) r.request.calibration = activeCal.calibration;
    else if (activeColors) r.request.colors = activeColors;
    if (activeMaterials) r.request.materials = activeMaterials;
    return r;
  }, [store, plateSnap.meshes, plateSnap.volumes, settings, match.profile, activeCal, activeColors, activeMaterials]);
  const requestIssues = useMemo(() => (request ? validateSliceRequest(request.request, CAPS, { crossOriginIsolated: isolated }) : []), [request, isolated]);
  // The slicing printer's id names printer, process and material: changing any invalidates the G-code.
  const signature = useMemo(() => (store ? plateSignature(plateSnap.meshes, store.assets, activeCal?.settings ?? settings, `${match.profile?.id ?? printer.id ?? printer.name}#${touched.join(",")}#${JSON.stringify(activeCal?.calibration ?? null)}${activeColors && !activeCal?.calibration ? `#${JSON.stringify(activeColors)}` : ""}${activeMaterials ? `#m${JSON.stringify(activeMaterials)}` : ""}`, plateSnap.volumes) : ""), [store, plateSnap.meshes, plateSnap.volumes, settings, printer, match.profile, touched, activeCal, activeColors, activeMaterials]);

  const blockers: string[] = [];
  if (!support.ok) blockers.push(support.message);
  else if (installed === false) blockers.push("The slicing engine isn't available on this deployment. (Developing locally? Run npm run engine:fetch.)");
  if (catalog && !match.profile) blockers.push(catalog.status === "error" ? `Couldn't load the ${catalog.entry.displayName} profile: ${catalog.error}` : `Loading the ${catalog.entry.displayName} profile…`);
  else if (!match.profile) blockers.push(`There's no reviewed slicing profile for “${printer.name}” yet. Slicing supports the original Sovol SV06.`);
  blockers.push(...match.conflicts.map((c) => `${c} Fix the printer in Settings before slicing.`));
  if (visible.length === 0) blockers.push(plateSnap.meshes.length ? "Every object is hidden." : "Add a model to the plate.");
  blockers.push(...plateErrors.map((i) => i.message));
  if (activeCal?.error) blockers.push(activeCal.error);
  blockers.push(...requestIssues.filter((i) => i.severity === "error" && i.code !== "cross_origin_isolation").map((i) => i.message));
  // Households slice for a real spool (its diameter and density). Guests have none: the
  // material preset's 1.75 mm and density are used, and the settings say so.
  if (!spool && onRegister) blockers.push("Choose a spool: its filament diameter and density are needed.");
  // Support volumes need supports on (the engine ignores enforcers otherwise).
  const enforcers = plateSnap.volumes.filter((v) => v.visible && v.role === "support-enforcer").length + plateSnap.meshes.filter((m) => m.visible && m.paint?.support?.some((x) => x === 1)).length;
  const volumeNote = enforcers && !settings.supportEnabled ? `${enforcers} support enforcer${enforcers === 1 ? "" : "s"} on this plate, but supports are off: turn supports on for them to have an effect.` : null;
  const busy = engine.status === "loading" || engine.status === "slicing" || lab.running;
  // Without the engine in this build, nothing else matters: one short, honest message.
  if (!ENGINE_AVAILABLE) blockers.splice(0, blockers.length, COMING_SOON);
  const canSlice = ENGINE_AVAILABLE && blockers.length === 0 && !busy;

  // ---- results ---------------------------------------------------------------------------
  // One result per plate (v2.0): editing a plate outdates only its own slice.
  const activePlate = plateSnap.state.activePlate;
  const [results, setResults] = useState<Map<string, GeneratedSlice>>(new Map());
  const generated = results.get(activePlate) ?? null;
  const setGenerated = (plateId: string, g: GeneratedSlice | null) => setResults((m) => {
    const n = new Map(m);
    if (g) n.set(plateId, g); else n.delete(plateId);
    return n;
  });
  // A deleted plate's result goes with it.
  useEffect(() => {
    const ids = new Set(plateSnap.state.plates.map((p) => p.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- prune results of removed plates
    if ([...results.keys()].some((k) => !ids.has(k))) setResults((m) => new Map([...m].filter(([k]) => ids.has(k))));
  }, [plateSnap.state.plates, results]);
  const [summaries, setSummaries] = useState<SliceSummary[]>([]);
  const [sliceError, setSliceError] = useState<string | null>(null);
  const seq = useRef(0);
  const outdated = !!generated && generated.signature !== signature;
  const showingGenerated = !!generated && previewFile === generated.file;

  // When Spoolroom's analysis of the generated file finishes, complete its summary.
  useEffect(() => {
    if (!generated || previewFile !== generated.file || !previewAnalysis) return;
    const s = previewAnalysis;
    const mass = spool ? estimateMassMg(toStoredAnalysis(s), spool.diameterMm, spool.density) : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- derived once the external analysis arrives
    setSummaries((list) => list.map((x) => (x.id === generated.summaryId ? {
      ...x,
      filamentMm: s.filamentLengthMm ?? null,
      massG: mass && mass.massMg !== null ? mass.massMg / 1000 : null,
      durationS: s.durationS ?? null,
      layers: s.layerCount ?? previewSummary?.layers ?? null,
      byGroup: previewSummary ? groupsFromToolpath(previewSummary) : x.byGroup,
    } : x)));
  }, [generated, previewFile, previewAnalysis, previewSummary, spool]);

  /** Slices one plate's objects; returns its result (stored under the plate). */
  const slicePlate = async (plateId: string, meshes: typeof plateSnap.meshes, sig: string, req: NonNullable<typeof request>["request"], open: boolean) => {
    if (!match.profile || !store) return null;
    const visible = meshes.filter((m) => m.visible);
    const c = getClient();
    // The request's own settings: a calibration plate's include its test's.
    const settings = req.settings;
    {
      const r = await c.slice(req);
      const text = new TextDecoder().decode(r.gcode);
      const validation = validateGeneratedGcode(text, match.profile, settings, req.calibration, colorPlan(req.colors), materialPlan(req.materials));
      const name = sliceFileName(visible.map((m) => m.name), settings);
      // A Blob can't hold a view of shared memory: copy if the engine ever hands one over.
      const bytes = r.gcode.buffer instanceof ArrayBuffer ? (r.gcode as Uint8Array<ArrayBuffer>) : new Uint8Array(r.gcode);
      const file = new File([bytes], name, { type: "text/x-gcode" });
      const { gcode: _g, ...meta } = r;
      void _g;
      const id = ++seq.current;
      setSummaries((list) => [...list.slice(-(MAX_SUMMARIES - 1)), {
        id, at: new Date().toISOString(), settings, settingsHash: r.settingsHash, filamentMm: null, massG: null, durationS: null, layers: null, byGroup: {},
        engine: { printTimeS: r.engineReported.printTimeS, filamentLengthMm: r.engineReported.filamentLengthMm, filamentMassG: r.engineReported.filamentMassG },
        gcodeBytes: r.gcode.byteLength,
      }]);
      const plate = store ? visible.map((m) => ({ sha256: store.assets.get(m.assetId)?.sha256 ?? "", scale: m.transform.scale, rotationDeg: m.transform.rotationDeg })) : [];
      const stage = validationStageFor(plate, settings, prefs.quality, match.profile.id);
      let plateSizeMm: GeneratedSlice["plateSizeMm"] = null;
      if (store && visible.length) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (const m of visible) {
          const b = store.boundsOf(m);
          for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.min[k]); hi[k] = Math.max(hi[k], b.max[k]); }
        }
        plateSizeMm = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
      }
      const colorUse = colorUseOf(text, req.colors, match.profile);
      const mats = req.materials ? { slots: req.materials.slots, use: materialUse(text, req.materials.slots.length) } : undefined;
      const g: GeneratedSlice = { ...(colorUse ? { colorUse } : {}), ...(mats ? { materials: mats } : {}), file, signature: sig, result: meta, validation, summaryId: id, settings, quality: prefs.quality, stage, names: visible.map((m) => m.name), plateSizeMm, plateName: plateSnap.state.plates.find((p) => p.id === plateId)?.name ?? "" };
      setGenerated(plateId, g);
      emitStudio({ type: "slice-complete", ok: true, blocked: validation.checks.some((c) => c.status === "fail"), materials: req.materials?.slots.length ?? 1 }, inPractice() ? "practice" : "main");
      if (open) onGenerated(file);
      return g;
    }
  };

  const slice = async () => {
    if (!ENGINE_AVAILABLE || !canSlice || !request || !match.profile) return;
    setSliceError(null);
    try {
      await slicePlate(activePlate, plateSnap.meshes, signature, request.request, true);
    } catch (e) {
      const err = e as Error;
      if (err.name !== "AbortError") { setSliceError(err.message || "Slicing failed."); emitStudio({ type: "slice-failed", message: err.message || "Slicing failed." }, inPractice() ? "practice" : "main"); }
    }
  };

  // ---- every plate (v2.0) ----------------------------------------------------------------
  const platesWithObjects = plateSnap.state.plates.filter((p) => plateSnap.allMeshes.some((m) => m.visible && (m.plateId ?? plateSnap.state.plates[0].id) === p.id));
  const plateSig = (plateId: string) => {
    const on = (m: { plateId?: string }) => (m.plateId ?? plateSnap.state.plates[0].id) === plateId;
    const meshes = plateSnap.allMeshes.filter(on);
    const volumes = plateSnap.allVolumes.filter(on);
    const plate = plateSnap.state.plates.find((p) => p.id === plateId);
    const cal = resolveCalibration(plate, meshes, settings);
    const colors = cal?.calibration ? undefined : plateColors(plate);
    const materials = cal?.calibration ? undefined : plateMaterials(plate, match.profile);
    return { meshes, volumes, cal, colors, materials, sig: store ? plateSignature(meshes, store.assets, cal?.settings ?? settings, `${match.profile?.id ?? printer.id ?? printer.name}#${touched.join(",")}#${JSON.stringify(cal?.calibration ?? null)}${colors ? `#${JSON.stringify(colors)}` : ""}${materials ? `#m${JSON.stringify(materials)}` : ""}`, volumes) : "" };
  };
  /** Plates whose slice is current (sliced, unchanged since). */
  const currentPlates = platesWithObjects.filter((p) => results.get(p.id)?.signature === plateSig(p.id).sig);
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const sliceAll = async () => {
    if (!ENGINE_AVAILABLE || !store || !match.profile || busy || batch) return;
    setSliceError(null);
    const todo = platesWithObjects.filter((p) => results.get(p.id)?.signature !== plateSig(p.id).sig);
    setBatch({ done: 0, total: todo.length });
    try {
      for (let i = 0; i < todo.length; i++) {
        const p = todo[i];
        const { meshes, volumes, sig, cal, colors, materials } = plateSig(p.id);
        if (cal?.error) throw new Error(`${p.name}: ${cal.error}`);
        // Each plate is checked as Prepare checks it: nothing outside the printable area.
        const issues = validatePlate(meshes.filter((m) => m.visible).map((m) => ({ id: m.id, name: m.name, bounds: store.boundsOf(m), visible: m.visible })), printer);
        if (issues.some((x) => x.severity === "error")) throw new Error(`${p.name} has a problem to fix first: ${issues.find((x) => x.severity === "error")!.message}`);
        const req = buildSliceRequest(meshes, store.assets, cal?.settings ?? settings, match.profile, volumes);
        if (cal?.calibration) req.request.calibration = cal.calibration;
        else if (colors) req.request.colors = colors;
        if (materials) req.request.materials = materials;
        // The same pre-slice checks as a single plate (skirt/brim room, engine limits).
        const bad = validateSliceRequest(req.request, CAPS, { crossOriginIsolated: isolated }).find((x) => x.severity === "error" && x.code !== "cross_origin_isolation");
        if (bad) throw new Error(`${p.name}: ${bad.message}`);
        await slicePlate(p.id, meshes, sig, req.request, p.id === activePlate || i === todo.length - 1 && !todo.some((x) => x.id === activePlate));
        setBatch({ done: i + 1, total: todo.length });
      }
    } catch (e) {
      const err = e as Error;
      if (err.name !== "AbortError") setSliceError(err.message || "Slicing failed.");
    } finally {
      setBatch(null);
    }
  };
  const decisionOf = (g: GeneratedSlice) => exportDecision(validationStatus(match.profile?.id, g.settings.materialType), g.validation, { outdated: false, engineWarnings: g.result.warnings });
  const packaged = currentPlates.map((p) => ({ plate: p, g: results.get(p.id)! }));
  const canDownloadAll = platesWithObjects.length > 1 && packaged.length === platesWithObjects.length && packaged.every(({ g }) => decisionOf(g).kind !== "blocked");
  const [allOpen, setAllOpen] = useState(false);
  const zipName = () => `${(platesWithObjects[0] ? exportFileName(results.get(platesWithObjects[0].id)?.names ?? ["plates"]) : "plates").replace(/\.gcode$/i, "")} plates.zip`;
  const downloadAll = async () => {
    const files = await Promise.all(packaged.map(async ({ plate, g }, i) => ({ name: `${String(i + 1).padStart(2, "0")} ${plate.name} - ${exportFileName(g.names)}`, data: new Uint8Array(await g.file.arrayBuffer()) })));
    const blob = new Blob([zipStore(files).buffer as ArrayBuffer], { type: "application/zip" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = zipName();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const requestDownloadAll = () => {
    if (!canDownloadAll) return;
    if (packaged.every(({ g }) => decisionOf(g).kind === "validated")) void downloadAll();
    else setAllOpen(true);
  };
  const plateStatus = (plateId: string): "empty" | "none" | "current" | "outdated" => {
    if (!platesWithObjects.some((p) => p.id === plateId)) return "empty";
    const r = results.get(plateId);
    if (!r) return "none";
    return r.signature === plateSig(plateId).sig ? "current" : "outdated";
  };

  // Export (src/lib/slicing/export.ts): blocked by any failed safety check or an outdated
  // slice; a plain download for physically validated profiles; otherwise experimental, after
  // a confirmation. The bytes are exactly the generated file shown in Preview, saved locally:
  // nothing is uploaded, and no reservation, job, spool or ledger entry is touched.
  const decision: ExportDecision | null = generated
    ? exportDecision(validationStatus(match.profile?.id, generated.settings.materialType), generated.validation, { outdated, engineWarnings: generated.result.warnings })
    : null;
  const save = (name: string) => {
    if (!generated) return;
    emitStudio({ type: "export-confirmed", validated: decision?.kind === "validated" }, inPractice() ? "practice" : "main");
    const url = URL.createObjectURL(generated.file);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const download = () => {
    if (!generated || !decision || decision.kind === "blocked") return;
    save(exportFileName(generated.names));
  };
  const downloadValidation = () => {
    if (!generated?.stage || !decision || decision.kind === "blocked") return;
    save(validationFileName(generated.stage, generated.result.settingsHash));
  };

  // A validation print: the reviewed model alone on the plate, with exactly the reviewed settings.
  const [stageError, setStageError] = useState<string | null>(null);
  const loadStage = async (stage: ValidationStage) => {
    if (!store || !budget) return;
    setStageError(null);
    if (plateSnap.meshes.length && !window.confirm(`Load the validation print “${stage.title}”? It replaces the models on the plate and sets the reviewed SV06 PLA settings. The files on your device aren't affected.`)) return;
    try {
      const r = await fetch(stage.file, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const file = new File([await r.blob()], stage.fileName, { type: "model/stl" });
      store.clear();
      store.import([file], meshBudgetFor(budget));
      setPrefs((p) => ({ ...p, quality: stage.quality, overrides: { materialType: stage.material, ...stage.overrides } }));
    } catch (e) {
      setStageError(`Couldn't load the validation model (${(e as Error).message}).`);
    }
  };

  // ---- UI ---------------------------------------------------------------------------------
  // Why Slice is unavailable, beside the button (the full list stays in the inspector).
  const [whyOpen, setWhyOpen] = useState(false);
  const blocked = !canSlice && !busy && blockers.length > 0;
  const plateProblem = plateErrors.find((i) => i.ids.length > 0) ?? null;
  const fixFirst = () => {
    if (!plateSnap.meshes.length && onAddModel) return onAddModel();
    if (plateProblem && store) {
      store.select(plateProblem.ids[0]);
      for (const id of plateProblem.ids.slice(1)) store.select(id, true);
      return;
    }
    setWhyOpen((o) => !o);
  };
  const sliceButton: ReactNode = (
    <div className="relative flex items-center gap-2">
      {blocked && (
        <button type="button" onClick={fixFirst} title={blockers.join("\n")} data-testid="slice-blocker"
          className="hidden max-w-[16rem] truncate rounded-md px-1.5 py-1 text-[12px] text-ink-2 hover:bg-surface-2 hover:text-ink min-[1280px]:block">
          {shortReason(blockers[0])}
        </button>
      )}
      <button type="button" onClick={slice} disabled={!canSlice} title={blockers[0] ?? (busy ? "Slicing…" : "Generate G-code for this plate on this device")}
        className={cn("flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold", canSlice || busy ? "bg-accent text-accent-ink" : "cursor-not-allowed border border-line bg-surface-2 text-muted")} data-testid="slice-plate">
        {engine.status === "slicing" ? <Loader2 size={15} className="animate-spin" /> : <Scissors size={15} />}
        <span className="hidden sm:inline">{engine.status === "slicing" ? "Slicing…" : generated && !outdated ? "Slice again" : <>Slice<span className="min-[1024px]:hidden min-[1180px]:inline"> plate</span></>}</span>
      </button>
      {whyOpen && blocked && (
        <div className="absolute top-[calc(100%+8px)] right-0 z-50 w-72 rounded-xl border border-line bg-surface p-3 text-[12.5px] shadow-[var(--shadow)]" role="dialog" aria-label="Why slicing is unavailable">
          <ul className="flex flex-col gap-1.5">{blockers.map((x) => <li key={x} className="flex gap-1.5 text-ink-2"><CircleSlash size={13} className="mt-0.5 shrink-0 text-muted" aria-hidden />{x}</li>)}</ul>
          <button type="button" onClick={() => setWhyOpen(false)} className="mt-2 text-[12px] text-muted underline underline-offset-4">Close</button>
        </div>
      )}
    </div>
  );

  const overlay: ReactNode = (busy || engine.status === "error" || sliceError) ? (
    <div className="absolute top-3 left-1/2 z-20 w-[min(92%,26rem)] -translate-x-1/2" data-testid="slice-progress">
      {busy && <ProgressCard state={engine} onCancel={() => clientRef.current?.cancel()} />}
      {!busy && (engine.status === "error" || sliceError) && (
        <div className="rounded-xl border border-danger/40 bg-surface p-3 text-[13px] shadow-[var(--shadow)]" role="alert" data-testid="slice-error">
          <p className="font-medium text-danger">{engine.status === "error" ? "The slicing engine stopped" : "Slicing failed"}</p>
          <p className="mt-1 text-muted">{engine.status === "error" ? engine.error?.message : sliceError}</p>
          <div className="mt-2 flex gap-3">
            {engine.status === "error" && <button type="button" className="font-medium underline underline-offset-4" onClick={() => clientRef.current?.retry().catch(() => {})}>Retry</button>}
            <button type="button" className="text-muted underline underline-offset-4" onClick={() => setSliceError(null)}>Dismiss</button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  // ---- print settings UI (docs/design/slicer-controls) ------------------------------------
  const unlockedNow = exportUnlocked(match.profile?.id, settings.materialType);
  const catApi = machine?.catalog;
  const entryById = (id: string | null) => (id && catApi?.index ? catApi.index.entries.find((x) => x.id === id) ?? null : null);
  const currentEntry = cat?.entry ?? entryById(catApi?.currentId ?? null) ?? catalog?.entry ?? null;
  const prof = match.profile;
  const machineInfo: MachineInfo = currentEntry ? {
    name: currentEntry.displayName,
    model: currentEntry.model,
    short: shortName(currentEntry.model, currentEntry.vendor),
    nozzle: currentEntry.nozzle,
    firmware: prof?.firmware ?? currentEntry.firmware,
    volume: currentEntry.volume,
    experimental: ENGINE_AVAILABLE && !unlockedNow,
    status: cat ? cat.status : "ready",
  } : {
    name: prof?.name ?? printer.name,
    model: prof?.model ?? printer.model ?? printer.name,
    short: shortName(prof?.model ?? printer.model ?? printer.name, null),
    nozzle: prof?.nozzleMm ?? printer.nozzleMm,
    firmware: prof?.firmware ?? null,
    volume: [printer.bedX, printer.bedY, printer.maxZ],
    experimental: ENGINE_AVAILABLE && !!prof && !unlockedNow,
    status: prof ? "ready" : "none",
  };
  const nozzleChoices: Choice[] = (catApi?.siblings ?? []).map((e, _i, all) => ({
    id: e.id,
    label: all.filter((x) => x.nozzle === e.nozzle).length > 1 ? variantLabel(e) : `${e.nozzle} mm`,
    disabled: e.status === "unsupported",
    title: e.status === "unsupported" ? `Not available: ${e.reasons[0] ?? "unsupported"}` : e.displayName,
  }));
  const printerChoices: Choice[] = catApi
    ? [...new Set([catApi.currentId, ...catApi.recent].filter((x): x is string => !!x))].map(entryById).filter((e): e is CatalogEntry => !!e && e.status !== "unsupported")
      // one row per model: the nozzle is chosen below
      .filter((e, i, all) => all.findIndex((x) => x.modelId === e.modelId) === i)
      .slice(0, 6)
      .map((e) => ({ id: e.modelId === currentEntry?.modelId ? currentEntry.id : e.id, label: e.model, detail: `${e.volume.join(" × ")} mm · ${firmwareLabel(e.firmware)}` }))
    : (machine?.household?.printers ?? []).map((x) => ({ id: x.id ?? "default", label: x.name, detail: `${x.bedX} × ${x.bedY} × ${x.maxZ} mm · ${x.nozzleMm} mm nozzle` }));
  const printerChoiceId = catApi ? (currentEntry?.id ?? null) : (machine?.household?.id ?? null);
  const notes = [
    ...(cat ? [] : MATERIAL_PRESETS[material].notes),
    ...(spoolMaterial && spoolMaterial !== material ? [`The spool is ${spoolMaterial}, but ${material} settings are selected.`] : []),
    ...(!spoolMaterial && spool && !cat ? [`“${spool.material}” isn't a material Spoolroom recognises; choose the closest one and check the temperatures.`] : []),
    ...(cat?.derived && prof?.catalog?.filamentName ? [`Filament profile “${prof.catalog.filamentName}”.`] : []),
  ];
  const fields = useMemo(() => FIELDS.filter((f) => f.section !== "printer" && CAPS.settings.supported.includes(f.id)), []);
  const [intentOpen, setIntentOpen] = useState(false);
  const ctl: SettingsCtl = {
    openIntent: () => setIntentOpen(true),
    settings, base, issues: settingIssues, modified, modCount: FIELDS.filter((f) => modified(f.id)).length,
    setField, resetField, resetFields, resetAll,
    qualities, quality, chooseQuality,
    layerRange: { min: Math.max(0.04, prof?.layerHeight.min ?? 0.04), max: Math.min(0.8, prof?.layerHeight.max ?? 0.8) },
    material,
    materials: (["PLA", "PLA+", "PETG", "TPU", "ABS", "ASA", "PA", "PC"] as MaterialType[]).map((m) => ({ value: m, disabled: !materialOptions.includes(m as never), title: materialOptions.includes(m as never) ? undefined : `Not in the ${machineInfo.model} profile` })),
    chooseMaterial,
    machine: machineInfo,
    nozzles: nozzleChoices,
    nozzleId: currentEntry?.id ?? null,
    printers: printerChoices,
    printerId: printerChoiceId,
    choosePrinter,
    browsePrinters: catApi?.openSelector,
    spool: onRegister ? {
      options: spools.map((x) => ({ id: x.id, label: `${x.name} · ${x.material}` })),
      id: spool?.id ?? null,
      choose: setSpoolId,
      note: spool ? `${spool.diameterMm} mm · ${spool.density} g/cm³ · you have ${g1(spool.availableMg)} available` : "Choose a spool: its filament diameter and density are needed.",
    } : undefined,
    filamentNote: onRegister ? null : `Filament: ${settings.filamentDiameter} mm, ${settings.density} g/cm³ (typical ${material}). Weights are estimates at this density.`,
    notes,
    profileNote: (id) => (cat?.derived?.foreign[id] && !touched.includes(id) ? cat.derived.foreign[id]! : null),
    restoredFrom,
    fields,
    optionsFor: (f) => f.options.filter((o) => !CAPS.settings.options[f.id] || CAPS.settings.options[f.id]!.includes(o.value)),
    saved: cat ? null : {
      list: prefs.presets.map((x) => ({ name: x.name, quality: QUALITY_PRESETS[x.quality].label })),
      save: (name) => setPrefs((x) => ({ ...x, presets: [...x.presets.filter((y) => y.name !== name), { name, quality: x.quality, overrides: cleanOverrides(x.overrides) }].slice(-20) })),
      apply: (name) => {
        const pr = prefs.presets.find((y) => y.name === name);
        if (!pr) return;
        const before = snap();
        setPrefs((x) => ({ ...x, quality: pr.quality, overrides: { ...pr.overrides } }));
        say(`Applied “${name}”.`, before);
      },
      remove: (name) => setPrefs((x) => ({ ...x, presets: x.presets.filter((y) => y.name !== name) })),
    },
  };

  // The panel: open state, last view (remembered on this device), focus restored on close.
  const [view, setViewState] = useState<SettingsView>("recommended");
  useEffect(() => {
    try {
      const v = localGet(VIEW_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a per-device preference, read after hydration
      if (v === "custom" || v === "recommended") setViewState(v);
    } catch {
      // storage unavailable: Recommended
    }
  }, []);
  const setView = (v: SettingsView) => {
    setViewState(v);
    setPanel((p) => (p ? { focus: null } : p));
    try {
      localSet(VIEW_KEY, v);
    } catch {
      // not remembered
    }
  };
  const [panel, setPanel] = useState<{ focus: SectionFocus | null } | null>(null);
  const [machineOpen, setMachineOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const machineRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = () => requestAnimationFrame(() => {
    const a = document.activeElement;
    if ((!a || a === document.body) && opener.current?.isConnected) opener.current.focus();
  });
  const openPanel = (focus: SectionFocus | null, asView?: SettingsView) => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest("[role=dialog]")) opener.current = document.activeElement;
    setMachineOpen(false);
    if (asView === "recommended" && view !== "recommended") setView("recommended");
    // A section's summary item opens Recommended, where that section is.
    setPanel({ focus });
    if (focus && view === "custom") setViewState("recommended");
  };
  const closePanel = useCallback(() => {
    setPanel(null);
    restoreFocus();
  }, []);
  // Shown inside the printer popover on desktop: plate, levelling and physical validation.
  const machineDetails: ReactNode = prof ? (
    <>
      <div className="border-t border-line px-4 py-3 text-[12px]" data-testid="machine-plate">
        <p className="text-[12px] font-medium text-ink-2">Build plate</p>
        <p className="mt-1 text-ink-2"><span className="num">{prof.bedX} × {prof.bedY} × {prof.maxZ} mm</span> · {prof.firmware}</p>
        <p className="mt-0.5 text-muted">{prof.levelling}</p>
      </div>
      {ENGINE_AVAILABLE && prof && !unlockedNow && VALIDATION_STAGES.some((x) => x.printerId === prof.id) && (
          <div className="border-t border-line px-4 py-3" data-testid="validation-prints">
            <p className="text-[12px] text-muted">Nothing sliced here has been test-printed on a {prof.name} yet, so its G-code downloads are experimental. Start with these reviewed prints (PLA, supervised) to validate the profile:</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {VALIDATION_STAGES.filter((x) => x.printerId === prof.id).map((x) => (
                <button key={x.id} type="button" onClick={() => { closeMachine(); loadStage(x); }} className="flex items-center justify-between rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left text-[12.5px] hover:bg-surface-2" data-testid={`validation-load-${x.id}`}>
                  <span><span className="num text-muted">{x.n} ·</span> {x.title}</span>
                  <span className="text-[11.5px] text-muted">Load</span>
                </button>
              ))}
            </div>
            {stageError && <p className="mt-1.5 text-[12px] text-danger" role="alert">{stageError}</p>}
          </div>
      )}
    </>
  ) : null;

  const openMachine = () => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest("[role=dialog]")) opener.current = document.activeElement;
    catApi?.openIndex();
    setPanel(null);
    setMachineOpen(true);
  };
  const closeMachine = useCallback(() => {
    setMachineOpen(false);
    restoreFocus();
  }, []);
  // Leaving Prepare (or the desktop layout) closes the floating surfaces.
  const [shownIn, setShownIn] = useState(active && wide);
  if (shownIn !== (active && wide)) {
    setShownIn(active && wide);
    if (!(active && wide)) {
      setPanel(null);
      setMachineOpen(false);
    }
  }

  const configControl = (preview: boolean): ReactNode => (
    <ConfigControl ctl={ctl} sliced={preview && generated ? generated.settings : null} panelOpen={!!panel} panelFocus={panel?.focus ?? null} machineOpen={machineOpen}
      rootRef={capsuleRef} machineRef={machineRef}
      onMachine={() => (machineOpen ? closeMachine() : openMachine())}
      onSummary={(f) => (panel?.focus === f ? closePanel() : openPanel(f))}
      onToggle={() => (panel ? closePanel() : openPanel(null))}
      onBackToPrepare={() => {
        onBackToPrepare();
        openPanel(null);
      }} />
  );
  const floating: ReactNode = wide && active ? (
    <>
      {panel && <SettingsPanel ctl={ctl} view={view} focus={panel.focus} setView={setView} onClose={closePanel} anchor={capsuleRef} onOpenMachine={openMachine} />}
      {machineOpen && <MachinePopover ctl={ctl} anchor={machineRef} onClose={closeMachine} onOpenSettings={() => openPanel(null)} details={machineDetails} />}
    </>
  ) : null;
  const toastNode: ReactNode = toast && mounted ? createPortal(
    <div key={toast.id} data-settings-toast="" className="pointer-events-auto fixed bottom-5 left-1/2 z-[60] flex w-max max-w-[min(560px,calc(100%-2rem))] -translate-x-1/2 animate-rise items-center gap-3 rounded-xl border border-line bg-surface/95 py-2 pr-2 pl-3.5 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" aria-live="polite" data-testid="settings-toast">
      <span className="min-w-0 text-ink-2">{toast.text}</span>
      {toast.undo && <button type="button" onClick={() => restore(toast.undo!)} className="shrink-0 rounded-md px-2 py-1 font-medium text-ink hover:bg-surface-2" data-testid="settings-undo">Undo</button>}
      <button type="button" onClick={() => setToast(null)} className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2" aria-label="Dismiss"><X size={13} aria-hidden /></button>
    </div>,
    portalTarget(),
  ) : null;
  // Below 1024 px the settings live in the bottom sheet (the existing mobile workspace).
  const mobileSettings: ReactNode = (
    <div className="flex flex-col" data-testid="print-settings" data-view={view}>
      <SettingsBody ctl={ctl} view={view} focus={null} setView={setView} narrow />
    </div>
  );

  // The inspector's printer and slicing sections (plate information, not settings).
  // v2.7.2: the plate's materials (qualified multi-material printers, or a plate that still has some).
  const mmPlate = plateSnap.state.plates.find((p) => p.id === plateSnap.state.activePlate);
  const mmUI = store && match.profile && mmPlate && !mmPlate.calibration && (mmPlate.materials || (match.profile.multiMaterial?.qualified && match.profile.tools?.kind !== "single")) ? (
    <MaterialsPanel profile={match.profile} capability={materialCapability(match.profile)} value={mmPlate.materials ?? null} settings={settings}
      issues={requestIssues.filter((x) => x.code.startsWith("materials")).map((x) => x.message)} set={(m, label) => store.setPlateMaterials(mmPlate.id, m, label)} />
  ) : null;
  const plateSection: ReactNode = (
    <>
      {!wide && <>
      <InspectorSection title="Printer" aside={machineInfo.experimental ? <span className="inline-flex items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[10.5px] font-medium text-warn" title="Generated G-code hasn't been validated on a physical printer yet"><FlaskConical size={11} /> Experimental</span> : null}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-[12.5px]" data-testid="slicing-printer"><span className="font-medium">{prof?.name ?? catalog?.entry.displayName ?? printer.name}</span>{prof && <span className="text-muted"> · {prof.nozzleMm} mm nozzle · {prof.bedX} × {prof.bedY} × {prof.maxZ} mm · {prof.firmware}</span>}</p>
          {wide && <button type="button" onClick={openMachine} className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 text-[11.5px] font-medium hover:bg-surface-2" data-testid="change-printer">Change</button>}
        </div>
        {prof && <p className="mt-1 text-[11.5px] text-muted">{prof.levelling}</p>}
        {!wide && catApi && <button type="button" onClick={catApi.openSelector} className="mt-2 h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium" data-testid="change-printer">Change printer</button>}
      </InspectorSection>
      {ENGINE_AVAILABLE && prof && !unlockedNow && VALIDATION_STAGES.some((x) => x.printerId === prof.id) && (
        <InspectorSection title="Physical validation">
          <div data-testid="validation-prints">
            <p className="text-[12px] text-muted">Nothing sliced here has been test-printed on a {prof.name} yet, so its G-code downloads are experimental. Start with these reviewed prints (PLA, supervised) to validate the profile:</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {VALIDATION_STAGES.filter((x) => x.printerId === prof.id).map((x) => (
                <button key={x.id} type="button" onClick={() => loadStage(x)} className="flex items-center justify-between rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left text-[12.5px] hover:bg-surface-2" data-testid={`validation-load-${x.id}`}>
                  <span><span className="num text-muted">{x.n} ·</span> {x.title}</span>
                  <span className="text-[11.5px] text-muted">Load</span>
                </button>
              ))}
            </div>
            {stageError && <p className="mt-1.5 text-[12px] text-danger" role="alert">{stageError}</p>}
          </div>
        </InspectorSection>
      )}
      </>}
      {mmUI && <InspectorSection title="Materials">{mmUI}</InspectorSection>}
      <InspectorSection title="Slicing">
        {wide && (
          <button type="button" onClick={openMachine} className="mb-2 block w-full truncate text-left text-[12.5px] hover:text-ink" data-testid="slicing-printer" title="Printer, plate and validation">
            <span className="font-medium">{prof?.name ?? catalog?.entry.displayName ?? printer.name}</span>{prof && <span className="text-muted"> · {prof.nozzleMm} mm nozzle · {prof.firmware}</span>}
          </button>
        )}
        <div data-testid="slice-readiness">
          {settingIssues.filter((i) => !i.field).map((i) => <p key={i.message} className="mb-1.5 text-[12px] text-danger">{i.message}</p>)}
          {blockers.length > 0 ? (
            <ul className="mb-2 flex flex-col gap-1">
              {blockers.map((b) => <li key={b} className="flex gap-1.5 text-[12px] text-ink-2"><CircleSlash size={13} className="mt-0.5 shrink-0 text-muted" aria-hidden />{b}</li>)}
            </ul>
          ) : <p className="mb-2 flex items-center gap-1.5 text-[12px] text-ok"><CheckCircle2 size={13} aria-hidden /> Ready to slice{settingIssues.some((i) => i.severity === "warning") ? " — see the notes in Print settings" : ""}.</p>}
          {[...(volumeNote ? [volumeNote] : []), ...plateWarnings.map((w) => w.message), ...requestIssues.filter((i) => i.severity === "warning" && !settingIssues.some((x) => x.message === i.message)).map((i) => i.message)].slice(0, 6).map((w) => <p key={w} className="mb-1 flex gap-1.5 text-[12px] text-warn"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{w}</p>)}
          {(request?.hidden ?? []).length > 0 && <p className="mb-1 text-[12px] text-muted">Hidden objects aren&apos;t sliced: {request!.hidden.join(", ")}.</p>}
          {ENGINE_AVAILABLE && support.ok && installed !== false && engine.status === "idle" && (
            <button type="button" onClick={() => getClient().prepare().catch(() => {})} className="mb-2 text-[12px] text-muted underline underline-offset-4" title={`Downloads about ${Math.round(ORCAWASM.artifacts.wasm.bytes / 1048576)} MB once`}>Prepare the slicing engine now</button>
          )}
          {ENGINE_AVAILABLE && !support.ok && "canReload" in support && support.canReload && <button type="button" onClick={() => window.location.reload()} className="mb-2 block text-[12px] font-medium underline underline-offset-4">Reload Studio</button>}
          {ENGINE_AVAILABLE && support.ok && support.untested && <p className="mb-2 flex gap-1.5 text-[12px] text-warn" data-testid="slice-browser-untested"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{support.untested}</p>}
          {ENGINE_AVAILABLE && support.ok && installed !== false && <OfflineControl prepareEngine={() => getClient().prepare()} />}
          {engine.status === "ready" && engine.capabilities && <p className="mb-2 text-[11.5px] text-muted">Engine ready: {engine.capabilities.engine.name} {engine.capabilities.engine.version} ({engine.capabilities.engine.build}).</p>}
          {!wide && (
            <button type="button" onClick={slice} disabled={!canSlice} className="mb-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="slice-plate-panel">
              <Scissors size={16} /> {generated && !outdated ? "Slice again" : "Slice plate"}
            </button>
          )}
          {generated && outdated && <p className="mb-2 text-[12px] text-warn" data-testid="slice-outdated">The plate or settings changed since the last slice — slice again to update the G-code.</p>}
          {ENGINE_AVAILABLE && <p className="text-[11px] text-muted">Slicing runs on this device with {ORCAWASM.name} {ORCAWASM.engineVersion} ({ORCAWASM.license} · <a className="underline" href="/open-source" target="_blank" rel="noreferrer">source &amp; licences</a>). Nothing is uploaded. Experimental — not yet validated on a real printer.</p>}
        </div>
      </InspectorSection>
    </>
  );

  const current = generated ? summaries.find((s) => s.id === generated.summaryId) ?? null : null;
  const previous = current ? summaries[summaries.findIndex((s) => s.id === current.id) - 1] ?? null : null;
  // Download (src/lib/slicing/export.ts): the toolbar's primary action in Preview. Experimental
  // profiles always go through the confirmation; a blocked decision never downloads.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saved, setSaved] = useState(0);
  const resultMg = generated && previewAnalysis && showingGenerated
    ? estimateMassMg(toStoredAnalysis(previewAnalysis), spool?.diameterMm ?? generated.settings.filamentDiameter, spool?.density ?? generated.settings.density).massMg ?? null
    : null;
  const requestDownload = () => {
    if (!decision || decision.kind === "blocked") return;
    if (decision.kind === "experimental") return setConfirmOpen(true);
    download();
    setSaved((n) => n + 1);
  };
  const printerName = match.profile?.name ?? printer.name;
  const allDialog: ReactNode = allOpen && packaged[0] ? (
    <ExperimentalExportDialog g={packaged[0].g} analysis={null} estMg={null} spool={spool} printerName={printerName} fileName={zipName()}
      warnings={[...new Set(packaged.flatMap(({ g }) => decisionOf(g).warnings))]}
      packageNote={`${packaged.length} plates, each its own validated G-code file, unchanged: ${packaged.map(({ plate }) => plate.name).join(", ")}. The figures below are for ${packaged[0].plate.name}.`}
      onCancel={() => setAllOpen(false)} onConfirm={() => { void downloadAll(); setAllOpen(false); }} />
  ) : null;
  const exportDialog: ReactNode = allDialog ?? (confirmOpen && generated && decision ? (
    <ExperimentalExportDialog g={generated} analysis={previewAnalysis} estMg={resultMg} spool={spool} printerName={printerName} fileName={exportFileName(generated.names)} warnings={decision.warnings}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => { download(); setSaved((n) => n + 1); setConfirmOpen(false); }} />
  ) : null);

  // The result strip: what the slice produced, where the settings summary sits in Prepare.
  const resultStrip: ReactNode = showingGenerated && generated && decision ? (() => {
    const v = generated.validation;
    const failed = v.checks.filter((c) => c.status === "fail").length;
    const warned = v.checks.filter((c) => c.status === "warn").length;
    const lengthMm = previewAnalysis?.filamentLengthMm ?? null;
    const metric = (value: ReactNode, label: string, testId?: string) => (
      <div className="flex shrink-0 flex-col items-center leading-tight">
        <span className="num text-[17px] font-medium" data-testid={testId}>{value}</span>
        <span className="text-[10.5px] text-muted">{label}</span>
      </div>
    );
    const q = qualities.find((x) => x.id === (cat ? cat.process : generated.quality));
    return (
      <div className="flex min-w-0 items-center gap-5" data-testid="result-strip" data-outdated={outdated ? "true" : "false"}>
        {outdated ? (
          <p className="flex items-center gap-1.5 rounded-lg border border-warn/50 bg-warn-soft px-2.5 py-1 text-[12.5px] text-warn" role="status" data-testid="result-outdated">
            <AlertTriangle size={14} aria-hidden /> Out of date: the plate or settings changed. Slice again before downloading.
          </p>
        ) : (
          <>
            {metric(previewAnalysis ? fmtTime(previewAnalysis.durationS) : "…", "print time", "result-time")}
            {metric(resultMg !== null ? g1(resultMg) : previewAnalysis ? "—" : "…", lengthMm ? `filament · ${(lengthMm / 1000).toFixed(2)} m` : "filament", "result-weight")}
            {metric(previewAnalysis?.layerCount ?? "…", "layers", "result-layers")}
            <span className="h-7 w-px shrink-0 bg-line" aria-hidden />
            <span className={cn("flex shrink-0 items-center gap-1.5 text-[12.5px]", failed ? "text-danger" : warned ? "text-warn" : "text-ok")} data-testid="result-checks-status">
              {failed ? <XCircle size={14} aria-hidden /> : warned ? <AlertTriangle size={14} aria-hidden /> : <CheckCircle2 size={14} aria-hidden />}
              {failed ? `${failed} check${failed > 1 ? "s" : ""} failed` : warned ? `${warned} warning${warned > 1 ? "s" : ""}` : `All ${v.checks.length} checks passed`}
            </span>
            <span className="hidden truncate text-[12px] text-muted @min-[760px]:inline">{printerName} · {generated.settings.materialType}{q ? ` · ${q.name} ${generated.settings.layerHeight.toFixed(2)}` : ""}</span>
          </>
        )}
      </div>
    );
  })() : null;
  const resultActions: ReactNode = showingGenerated && generated && decision ? (
    <div className="flex items-center gap-2">
      {exportUnlocked(match.profile?.id, generated.settings.materialType)
        ? <span className="hidden items-center gap-1 rounded-full border border-ok/50 px-2 py-0.5 text-[11px] font-medium text-ok min-[1180px]:inline-flex" data-testid="export-status"><CheckCircle2 size={11} aria-hidden /> Validated profile</span>
        : <span className="hidden items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[11px] font-medium text-warn min-[1180px]:inline-flex" data-testid="export-status" title="Not physically validated: the download asks you to confirm"><FlaskConical size={11} aria-hidden /> Experimental</span>}
      {outdated ? (
        <button type="button" onClick={slice} disabled={!canSlice} className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="reslice">
          <Scissors size={14} aria-hidden /> Slice again
        </button>
      ) : null}
      <button type="button" onClick={requestDownload} disabled={decision.kind === "blocked"} data-testid="download-gcode"
        title={decision.kind === "blocked" ? decision.reasons.join(" ") : `Save ${exportFileName(generated.names)} to this device`}
        className={cn("flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold", decision.kind === "blocked" ? "cursor-not-allowed border border-line bg-surface-2 text-muted" : "bg-accent text-accent-ink")}>
        {decision.kind === "blocked" ? <Lock size={14} aria-hidden /> : <Download size={14} aria-hidden />} Download<span className="hidden min-[1180px]:inline">&nbsp;G-code{decision.kind === "experimental" ? " (experimental)" : ""}</span>
      </button>
    </div>
  ) : null;

  // ---- comparison baseline (v2.4) ------------------------------------------------------------
  const [baseline, setBaselineState] = useState<Baseline | null>(null);
  const geoKey = (meshes: typeof plateSnap.meshes) => {
    const volumes = plateSnap.volumes.filter((v) => meshes.some((m) => m.id === v.parentId));
    const model = (m: (typeof meshes)[number]) => (m.role || m.overrides || m.ranges || m.layerProfile || m.paint || m.slot ? plateSignature([m], store?.assets ?? new Map(), {} as PrintSettings, "") : undefined);
    return geometryKey([...meshes, ...volumes].map((m) => ({ assetSha: store?.assets.get(m.assetId)?.sha256 ?? "", assetId: m.assetId, transform: m.transform, visible: m.visible, model: model(m) })));
  };
  const statsOf = (g: GeneratedSlice, sum: SliceSummary | null): BaselineStats => {
    const dg = (mm: number | null | undefined) => (mm === null || mm === undefined ? null : gramsOf(mm, g.settings.filamentDiameter, g.settings.density));
    return {
      durationS: sum?.durationS ?? null, filamentMm: sum?.filamentMm ?? null, grams: sum?.massG ?? dg(sum?.filamentMm), layers: sum?.layers ?? null,
      supportG: sum && Object.keys(sum.byGroup).length ? dg(sum.byGroup.support ?? 0) : null,
      ...(g.materials ? {
        purgeG: g.materials.use.slots.reduce((a, x) => a + (dg(x.towerMm) ?? 0), 0),
        toolChanges: g.materials.use.toolChanges,
        materialsG: g.materials.use.slots.map((x) => dg(x.modelMm + x.supportMm + x.towerMm) ?? 0),
      } : {}),
    };
  };
  const curStats = generated ? statsOf(generated, current) : null;
  const canSetBaseline = !!generated && showingGenerated && !outdated && curStats?.durationS !== null && curStats?.durationS !== undefined;
  const setAsBaseline = () => {
    if (!generated || !canSetBaseline || !match.profile) return;
    emitStudio({ type: "tool-used", tool: "compare" }, inPractice() ? "practice" : "main");
    const v = generated.validation;
    setBaselineState(freezeBaseline({
      id: `b${generated.summaryId}`, at: new Date().toISOString(), plateId: activePlate, plateName: generated.plateName,
      geometryKey: geoKey(plateSnap.meshes), printer: { id: match.profile.id, name: printerName, nozzleMm: match.profile.nozzleMm },
      material: generated.settings.materialType, settings: { ...generated.settings }, engine: { ...generated.result.engine },
      calibration: activeCal?.calibration ? JSON.stringify(activeCal.calibration) : null, stats: curStats!,
      checks: { failed: v.checks.filter((c) => c.status === "fail").length, warned: v.checks.filter((c) => c.status === "warn").length, total: v.checks.length },
      file: generated.file,
    }));
  };
  const comparison = baseline && generated && curStats && baseline.file !== generated.file ? compareWithBaseline(baseline, {
    plateId: activePlate, geometryKey: geoKey(plateSnap.meshes), printerId: match.profile?.id ?? "", material: generated.settings.materialType,
    engineVersion: generated.result.engine.version, settings: generated.settings, stats: curStats, calibration: activeCal?.calibration ? JSON.stringify(activeCal.calibration) : null,
  }) : null;
  const viewingBaseline = !!baseline && previewFile === baseline.file;
  const baselineUI = {
    baseline, comparison, canSet: canSetBaseline, set: setAsBaseline, clear: () => {
      if (viewingBaseline && generated) (onCompareOpen ?? onGenerated)(generated.file);
      setBaselineState(null);
    },
    show: () => { if (baseline) (onCompareOpen ?? onGenerated)(baseline.file); },
    showCurrent: () => { if (generated) (onCompareOpen ?? onGenerated)(generated.file); },
    viewing: viewingBaseline,
  };

  // ---- Spoolroom Lab (v2.4) -----------------------------------------------------------------
  useEffect(() => {
    labBuildRef.current = (plateId, st) => {
      if (!store || !match.profile) return null;
      const { meshes, volumes, colors, materials } = plateSig(plateId);
      if (!meshes.some((m) => m.visible)) return null;
      const req = buildSliceRequest(meshes, store.assets, st, match.profile, volumes).request;
      // v2.7.1: Lab varies settings; the plate's colour changes stay part of every run.
      if (colors) req.colors = colors;
      if (materials) req.materials = materials;
      return req;
    };
  });
  const [labOpen, setLabOpen] = useState(false);
  const [labView, setLabView] = useState<{ file: File; label: string } | null>(null);
  const viewingLab = !!labView && previewFile === labView.file;
  const labController: LabController | null = match.profile ? {
    exp: lab.exp, running: lab.running, activePlate, settings, profile: match.profile, support: CAPS.settings,
    plates: platesWithObjects.map((p) => ({ id: p.id, name: p.name, disabled: p.calibration ? "Calibration plates use their own settings: Lab can't vary them." : null })),
    purgeFor: (id) => plateSig(id).materials?.purge ?? null,
    start: lab.start, cancel: lab.cancel, retry: lab.retry, clear: lab.clear,
    inspect: (i) => {
      const row = lab.exp?.rows[i];
      if (!row) return;
      void lab.regenerate(i).then((f) => {
        if (!f) return;
        setLabView({ file: f, label: `${lab.exp!.param.label}: ${row.candidate.label}` });
        setLabOpen(false);
        (onCompareOpen ?? onGenerated)(f);
      }, (e: Error) => setSliceError(e.message));
    },
    apply: (i) => {
      const c = lab.exp?.rows[i]?.candidate;
      if (!c) return;
      if (c.purge) {
        // v2.7.2: a purge candidate changes the plate's purge settings (one undo step).
        const pl = plateSnap.state.plates.find((p) => p.id === lab.exp!.plateId);
        if (store && pl?.materials) store.setPlateMaterials(pl.id, { ...pl.materials, purge: { ...pl.materials.purge, ...c.purge } }, `Lab: ${c.label}`);
        say(`Applied ${c.label} from Lab to ${pl?.name ?? "the plate"}. Slice again to use it.`);
        return;
      }
      const before = snap();
      const changed = (Object.keys(c.settings) as SettingId[]).filter((k) => (c.settings as PrintSettings)[k] !== settings[k]);
      for (const k of changed) setField(k, (c.settings as PrintSettings)[k] as never);
      say(`Applied ${c.label} from Lab. Slice again to use it.`, before);
    },
  } : null;
  const labUI = {
    available: !!labController && ENGINE_AVAILABLE && platesWithObjects.length > 0,
    /** Spoolroom Learn: candidates sliced in the current experiment. */
    doneRows: lab.exp?.rows.filter((r) => r.status === "done").length ?? 0,
    /** The parameter of the current experiment. */
    param: lab.exp?.param.id ?? null,
    open: () => { setLabOpen(true); emitStudio({ type: "tool-used", tool: "lab" }, inPractice() ? "practice" : "main"); },
    running: lab.running,
    dialog: labOpen && labController ? <LabDialog c={labController} onClose={() => setLabOpen(false)} /> : null,
    banner: viewingLab && labView ? (
      <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-accent/50 bg-surface/95 px-3 py-1.5 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" data-testid="lab-banner">
        <span className="rounded bg-accent-soft px-1.5 py-px text-[10.5px] font-semibold tracking-wide text-accent uppercase">Lab</span>
        <span className="text-muted">{labView.label}. Not the current slice; it can&apos;t be downloaded.</span>
        <button type="button" className="font-medium underline underline-offset-4" onClick={() => setLabOpen(true)} data-testid="lab-reopen">Back to Lab</button>
        {generated && <button type="button" className="font-medium underline underline-offset-4" onClick={() => (onCompareOpen ?? onGenerated)(generated.file)} data-testid="lab-back">Current slice</button>}
      </div>
    ) : null,
  };

  const resultPanel: ReactNode = showingGenerated && generated ? (
    <ResultPanel
      g={generated} outdated={outdated} current={current} previous={previous} spool={spool}
      downloadValidation={downloadValidation} decision={decision!} printerName={printerName}
      register={onRegister ? (status) => onRegister(status, buildSliceConfig(generated.settings, generated.quality, generated.result.engine, match.profile?.id ?? printer.name)) : undefined}
      unlocked={exportUnlocked(match.profile?.id, generated.settings.materialType)} estMg={resultMg} saved={saved}
      download={wide ? null : requestDownload} onFocus={onFocusGcode} baseline={baselineUI} openLab={labUI.available ? labUI.open : undefined}
    />
  ) : null;

  // ---- guided calibration (v2.3) -----------------------------------------------------------
  const [calOpen, setCalOpen] = useState(false);
  const openCalibration = useCallback(() => setCalOpen(true), []);
  const calProf = match.profile;
  const calPrinter = calProf ? { maxSpeed: calProf.maxSpeedXY, layerMax: calProf.layerHeight.max, nozzle: calProf.nozzleMm } : null;
  const calRange: [number, number] = calProf?.catalog?.nozzleRange ?? MATERIAL_PRESETS[settings.materialType].nozzleRange;
  const createCalibration = (kind: CalibrationKind, params: CalibrationParams) => {
    if (!store || !calPrinter) return;
    const t = buildCalibration(kind, params, settings, calPrinter);
    store.addCalibrationPlate(t.name, t.positions, { kind, params, printer: calPrinter, baseFlow: settings.flowRatio });
    emitStudio({ type: "tool-used", tool: "calibration" }, inPractice() ? "practice" : "main");
    setCalOpen(false);
  };
  const applyCalibration = (changes: Partial<PrintSettings>, value: number) => {
    const before = snap();
    for (const [k, v] of Object.entries(changes)) setField(k as SettingId, v as never);
    const kind = activeCal?.test?.kind;
    const text = Object.entries(changes).map(([k, v]) => `${FIELD_BY_ID.get(k as SettingId)!.label.toLowerCase()} ${String(v)}`).join(", ");
    if (kind) recordResult({ printer: calProf?.name ?? printer.name, material: settings.materialType, kind, value, applied: text });
    say(`Applied ${text}. It's saved with your settings in this browser.`, before);
  };
  const activePlateObj = plateSnap.state.plates.find((p) => p.id === activePlate);
  const calibration = {
    available: !!(store && calPrinter && ENGINE_AVAILABLE),
    open: openCalibration,
    dialog: calOpen && calPrinter ? <CalibrationDialog settings={settings} printer={calPrinter} range={calRange} maxTemp={calProf!.maxNozzleTempC} onCreate={createCalibration} onClose={() => setCalOpen(false)} /> : null,
    card: activeCal?.test && activePlateObj ? <CalibrationCard key={activePlateObj.id} name={activePlateObj.name} resolved={activeCal} settings={settings} onApply={applyCalibration} /> : null,
  };
  
  // Command palette (Experience & Learn): slicing, settings, Lab, calibration and comparison.
  const sliceCommands: Command[] = [
    { id: "slice", title: generated && !outdated ? "Slice again" : "Slice plate", group: "Studio", keywords: "engine gcode", unavailable: canSlice ? null : blockers[0] ?? (busy ? "The engine is busy." : "Slicing isn't available here."), run: () => { void slice(); } },
    { id: "slice-all", title: "Slice every plate", group: "Plates", unavailable: ENGINE_AVAILABLE && !busy && !batch && platesWithObjects.length > 1 ? null : "Needs two or more plates with objects.", run: () => { void sliceAll(); } },
    { id: "printer", title: "Choose printer, nozzle and material…", group: "Settings", keywords: "machine catalog filament", run: openMachine },
    { id: "intent", title: "Print intent…", group: "Settings", keywords: "goal preset decorative functional prototype detail flexible economy", unavailable: match.profile ? null : "Choose a printer first.", run: () => setIntentOpen(true) },
    { id: "settings", title: "Open print settings", group: "Settings", keywords: "quality infill walls supports adhesion", run: () => openPanel(null) },
    { id: "download", title: "Download G-code…", group: "Project", keywords: "export save", unavailable: generated && showingGenerated ? null : "Slice the plate first.", run: requestDownload },
    { id: "lab", title: "Open Spoolroom Lab", group: "Lab", keywords: "experiment sweep compare", unavailable: labUI.available ? null : "Add a model to a plate first.", run: labUI.open },
    { id: "calibration", title: "Guided calibration…", group: "Calibration", keywords: "temperature flow test", unavailable: calibration.available ? null : "Choose a printer first.", run: openCalibration },
  ];
  useRegisterCommands("slicing", sliceCommands, active && !!store);
  // Budget (v2.4): each plate's estimated filament (its last slice; out of date when the plate changed since).
  const plateTotals = platesWithObjects.map((p) => {
    const g = results.get(p.id);
    if (!g) return { name: p.name, grams: null, current: false, active: p.id === activePlate };
    const sum = summaries.find((x) => x.id === g.summaryId);
    const mm = sum?.filamentMm ?? g.result.engineReported.filamentLengthMm ?? null;
    return { name: p.name, grams: mm === null ? null : gramsOf(mm, g.settings.filamentDiameter, g.settings.density), current: g.signature === plateSig(p.id).sig, active: p.id === activePlate };
  });

  // ---- projects (v2.5) --------------------------------------------------------------------------
  /** What a project saves from slicing: printer choice, settings, and each plate's current slice. */
  const exportProject = (): ProjectSlicing => {
    const snapP = machine?.catalog?.snapshot() ?? null;
    const sel = snapP?.selected ?? null;
    const printerOut: ProjectPrinter = machine?.household ? { kind: "household", name: printer.name }
      : !sel ? { kind: "default" }
        : sel.startsWith(USER_PREFIX) ? { kind: "custom", id: sel, name: printerName, ...(customProfileOf(sel) ? { profile: customProfileOf(sel) } : {}) }
          : { kind: "catalog", id: sel, ...(snapP!.choices[sel]?.process ? { process: snapP!.choices[sel].process } : {}), ...(snapP!.choices[sel]?.material ? { material: snapP!.choices[sel].material } : {}) };
    const slices = platesWithObjects.flatMap((p) => {
      const g = results.get(p.id);
      if (!g || g.signature !== plateSig(p.id).sig) return [];
      return [{ plateId: p.id, file: g.file, fingerprint: g.signature, engine: g.result.engine, settingsHash: g.result.settingsHash, engineReported: g.result.engineReported, warnings: g.result.warnings }];
    });
    return {
      printer: printerOut,
      settings: { quality: cat ? cat.process ?? prefs.quality : prefs.quality, overrides: { ...changes(), ...(cat ? {} : { materialType: material }) } },
      slices,
      baseline: baseline ? { file: baseline.file, meta: { at: baseline.at, plateName: baseline.plateName, stats: baseline.stats, printer: baseline.printer, material: baseline.material, engine: baseline.engine } } : null,
    };
  };
  const [pendingSlices, setPendingSlices] = useState<{ slices: RestoredSlice[]; until: number } | null>(null);
  /** Applies a project's printer and settings; its slices are checked once those have settled. */
  const importProject = (x: { printer: ProjectPrinter; settings: { quality: string; overrides: Record<string, unknown> }; slices: RestoredSlice[] }) => {
    const overrides = cleanOverrides(x.settings.overrides);
    const api = machine?.catalog;
    if (api && (x.printer.kind === "catalog" || x.printer.kind === "custom" || x.printer.kind === "default")) {
      const cur = api.snapshot();
      const id = x.printer.kind === "default" ? null : x.printer.id;
      const choices = { ...cur.choices };
      if (x.printer.kind === "catalog" && id) choices[id] = { ...(x.printer.process ? { process: x.printer.process } : {}), ...(x.printer.material ? { material: x.printer.material as never } : {}) };
      api.restore({ ...cur, selected: id, choices });
    }
    const q: QualityPresetId = x.settings.quality === "fine" || x.settings.quality === "draft" ? x.settings.quality : "standard";
    const isCatalog = x.printer.kind === "catalog" || x.printer.kind === "custom";
    setPrefs((p) => (isCatalog ? { ...p, catalog: { key: "*", overrides } } : { ...p, quality: q, overrides }));
    setResults(new Map());
    setBaselineState(null);
    setPendingSlices({ slices: x.slices, until: Date.now() + 20_000 });
  };
  // Restoring slices: only when the plate, settings, printer and engine are exactly what made them;
  // the checks run again on the restored G-code. Anything else must be sliced again.
  const restoreRef = useRef<() => void>(() => {});
  useEffect(() => { restoreRef.current = () => {
    if (!pendingSlices || !store) return;
    const waiting = !match.profile || (catalog && catalog.status === "loading");
    if (waiting && Date.now() < pendingSlices.until) return;
    let kept = 0;
    const dropped: string[] = [];
    void (async () => {
      for (const s of pendingSlices.slices) {
        const plate = plateSnap.state.plates.find((p) => p.id === s.plateId);
        const ps = plate ? plateSig(s.plateId) : null;
        const sameEngine = s.engine.id === CAPS.engine.id && s.engine.version === CAPS.engine.version && s.engine.build === CAPS.engine.build;
        if (!plate || !ps || !match.profile || ps.sig !== s.fingerprint || !sameEngine) { dropped.push(plate?.name ?? "a plate"); continue; }
        const st = ps.cal?.settings ?? settings;
        const text = await s.file.text();
        const validation = validateGeneratedGcode(text, match.profile, st, ps.cal?.calibration ?? undefined, colorPlan(ps.colors), materialPlan(ps.materials));
        const visible = ps.meshes.filter((m) => m.visible);
        const id = ++seq.current;
        setSummaries((list) => [...list.slice(-(MAX_SUMMARIES - 1)), { id, at: new Date().toISOString(), settings: st, settingsHash: s.settingsHash, filamentMm: null, massG: null, durationS: null, layers: null, byGroup: {}, engine: { printTimeS: s.engineReported.printTimeS, filamentLengthMm: s.engineReported.filamentLengthMm, filamentMassG: s.engineReported.filamentMassG }, gcodeBytes: s.file.size }]);
        const colorUse = colorUseOf(text, ps.colors, match.profile);
        setGenerated(s.plateId, {
          ...(colorUse ? { colorUse } : {}),
          ...(ps.materials ? { materials: { slots: ps.materials.slots, use: materialUse(text, ps.materials.slots.length) } } : {}),
          file: s.file, signature: ps.sig, validation, summaryId: id, settings: st, quality: prefs.quality, stage: null, names: visible.map((m) => m.name), plateSizeMm: null, plateName: plate.name,
          result: { engine: CAPS.engine, settingsHash: s.settingsHash, experimental: true, engineReported: s.engineReported, warnings: s.warnings, stages: [], timings: { sliceMs: 0, totalMs: 0 } },
        });
        kept++;
      }
      if (dropped.length) say(`${dropped.length === 1 ? `${dropped[0]}'s slice is` : `${dropped.length} plates' slices are`} out of date (the plate, settings, printer or engine differ): slice again before downloading.`);
      else if (kept) say(`Restored ${kept} slice${kept === 1 ? "" : "s"}; the checks ran again.`);
    })();
    setPendingSlices(null);
  }; });
  useEffect(() => {
    restoreRef.current();
  }, [pendingSlices, match.profile, catalog?.status]);

  // ---- colour changes by height (v2.7.1) -------------------------------------------------
  const colorPlate = plateSnap.state.plates.find((p) => p.id === plateSnap.state.activePlate);
  const capability = match.profile ? materialCapability(match.profile) : null;
  const colorChanges = store && capability && colorPlate && !colorPlate.calibration && (capability.mode === "manual" || colorPlate.colors)
    ? {
        capability,
        colors: colorPlate.colors ?? null,
        /** The preview shows this plate's own slice (markers belong to its layers). */
        onPlateSlice: showingGenerated,
        set: (c: PlateColors | undefined, label?: string) => store.setPlateColors(colorPlate.id, c, label),
      }
    : null;
  // Print Intent (Experience & Learn): a goal → fixed setting changes, applied as one undoable step.
  const applyNamed = (next: PrintSettings, label: string) => {
    const before = snap();
    const ids = (Object.keys(next) as SettingId[]).filter((k) => (k as string) !== "version" && k !== "filamentDiameter" && k !== "density" && next[k] !== settings[k]);
    for (const k of ids) setField(k, next[k] as never);
    say(`${label} (${ids.length} setting${ids.length === 1 ? "" : "s"}).`, before);
  };
  const intentDialog: ReactNode = intentOpen && match.profile ? (
    <IntentDialog settings={settings} profile={match.profile} support={CAPS.settings} apply={(next, name) => applyNamed(next, `Applied the print intent “${name}”`)} onClose={() => setIntentOpen(false)} />
  ) : null;
  return { colorChanges, calibration, plateTotals, baseline: baselineUI, lab: labUI, inspectProfile: match.profile, project: { exportProject, importProject, restoring: !!pendingSlices },
    recipes: {
      settings, profile: match.profile, printerName, catalogId: machine?.catalog?.snapshot().selected ?? null, quality: cat ? cat.process ?? prefs.quality : prefs.quality, changes,
      /** v2.7.2: the active plate's materials (shared with a recipe) and setting them from one. */
      materials: activeMaterials,
      setMaterials: (m: NonNullable<typeof activeMaterials>, name: string) => { if (store && colorPlate) store.setPlateMaterials(colorPlate.id, m, `Recipe: ${name}`); },
      /** Applies a confirmed recipe plan's changes (one undo-able step in the toast). */
      apply: (next: PrintSettings, name: string) => applyNamed(next, `Applied the recipe “${name}”`),
    },
    plates: { status: plateStatus, sliceAll, batch, canSliceAll: ENGINE_AVAILABLE && !busy && !batch && platesWithObjects.length > 1, canDownloadAll, requestDownloadAll, resultFor: (id: string) => results.get(id) ?? null, count: platesWithObjects.length }, sliceButton, overlay, configControl, floating, toast: toastNode, mobileSettings, plateSection, choosePrinter, openPanel, resultPanel, resultStrip, resultActions, exportDialog: <>{exportDialog}{intentDialog}</>, generated, outdated, showingGenerated, engine, settings, summaries };
}

const noopSubscribe = () => () => {};

/** A blocker as a few words for the toolbar ("Add a model."  → "Add a model"). */
function shortReason(r: string) {
  const first = r.split(/(?<=[.!?])\s/)[0].replace(/[.:]$/, "");
  return first.length > 60 ? `${first.slice(0, 57)}…` : first;
}

export function sliceFileName(names: string[], s: PrintSettings) {
  const base = (names[0] ?? "plate").replace(/\.[a-z0-9]+$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 40) || "plate";
  const more = names.length > 1 ? `+${names.length - 1}` : "";
  return `${base}${more}_${s.materialType.replace("+", "plus")}_${s.layerHeight}mm_${s.infillDensity}pct_spoolroom-experimental.gcode`;
}

// ---- Progress -----------------------------------------------------------------------------

function ProgressCard({ state, onCancel }: { state: EngineState; onCancel: () => void }) {
  const p: SliceProgress | null = state.progress;
  const pct = p?.fraction !== null && p?.fraction !== undefined ? Math.round(p.fraction * 100) : null;
  return (
    <div className="rounded-xl border border-line bg-surface/95 p-3 shadow-[var(--shadow)] backdrop-blur" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-3 text-[12.5px]">
        <span className="min-w-0 truncate font-medium">{state.status === "loading" ? "Preparing the slicing engine" : "Slicing on this device"}</span>
        <span className="num shrink-0 text-muted">{p?.phase === "download" && p.bytes !== undefined && p.totalBytes ? `${fmtBytes(p.bytes)} / ${fmtBytes(p.totalBytes)}` : pct !== null ? `${pct}%` : ""}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Slicing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
        {pct !== null ? <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} /> : <div className="h-full w-1/3 animate-pulse bg-accent/60" />}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-[12px] text-muted">
        <span className="min-w-0 truncate" data-testid="slice-stage">{p?.message ?? "Starting…"}</span>
        <button type="button" onClick={onCancel} className="shrink-0 font-medium text-ink underline underline-offset-4" data-testid="slice-cancel">Cancel</button>
      </div>
    </div>
  );
}

// ---- Helpers ------------------------------------------------------------------------------

/** "Creality K1" by "Creality" → "K1"; a model without its vendor prefix, for tight toolbars. */
function shortName(model: string, vendor: string | null) {
  const v = vendor ?? model.split(" ")[0];
  const rest = model.toLowerCase().startsWith(`${v.toLowerCase()} `) ? model.slice(v.length + 1) : model;
  return rest.trim() || model;
}
/** A variant's distinguishing words when two share a nozzle size ("0.4 High-Speed"). */
function variantLabel(e: CatalogEntry) {
  let r = e.name.toLowerCase().startsWith(e.model.toLowerCase()) ? e.name.slice(e.model.length) : e.name;
  r = r.replace(/\bnozzle\b/i, "").replace(/\s+/g, " ").trim().replace(/^[-–]\s*/, "");
  if (!r) return `${e.nozzle} mm`;
  if (/^[\d.]+$/.test(r)) return `${r} mm`;
  return /^\d/.test(r) ? r : `${e.nozzle} ${r}`;
}
const firmwareLabel = (f: string) => ({ marlin: "Marlin", marlin2: "Marlin 2", klipper: "Klipper", reprapfirmware: "RepRapFirmware", other: "Other" } as Record<string, string>)[f] ?? f;

// ---- Result panel -------------------------------------------------------------------------

function ResultPanel({ g, outdated, current, previous, spool, downloadValidation, decision, printerName, register, unlocked, estMg, saved, download, onFocus, baseline, openLab }: {
  g: GeneratedSlice; outdated: boolean; current: SliceSummary | null; previous: SliceSummary | null; spool: StudioSpool | null;
  downloadValidation: () => void; decision: ExportDecision; printerName: string;
  register?: (s: "queued" | "completed") => void; unlocked: boolean; estMg: number | null; saved: number;
  /** Phones and tablets: the download sits here (the toolbar has no room for the result strip). */
  download: (() => void) | null;
  onFocus?: (z: number | null, point: [number, number, number] | null) => void;
  baseline: BaselineUI;
  openLab?: () => void;
}) {
  const [checksOpen, setChecksOpen] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [ack, setAck] = useState(false);
  const v = g.validation;
  const failed = v.checks.filter((c) => c.status === "fail");
  const warned = v.checks.filter((c) => c.status === "warn");
  const after = estMg !== null && spool ? spool.availableMg - estMg : null;
  const cmp = current && previous ? compareSummaries(previous, current) : null;
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const blocked = decision.kind === "blocked";
  const fileName = exportFileName(g.names);
  return (
    <div className="border-b border-line" data-testid="slice-result">
      <div className="px-4 py-3">
        {download && (
          <button type="button" onClick={download} disabled={blocked}
            className="mb-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="download-gcode">
            {blocked ? <Lock size={15} /> : <Download size={15} />} Download G-code{decision.kind === "experimental" ? " (experimental)" : ""}
          </button>
        )}
        <p className="truncate font-mono text-[11px] text-muted" data-testid="download-filename">{fileName} · {fmtBytes(g.file.size)}</p>
        {saved > 0 && <p className="mt-1 text-[12px] text-muted" role="status" data-testid="download-saved">Saved to this device{saved > 1 ? ` (${saved}×)` : ""}. Nothing was reserved or recorded.</p>}
        {blocked && (
          <div className="mt-2 rounded-lg border border-danger/40 bg-danger/5 px-2.5 py-2 text-[12px]" role="alert" data-testid="download-blocked">
            <p className="font-medium text-danger">Download blocked</p>
            <ul className="mt-1 list-disc pl-4 text-ink">{decision.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
        {!unlocked && <p className="mt-2 text-[12px] text-muted">Not yet validated on a real {printerName}: review it before printing.</p>}
        {outdated && download && <p className="mt-2 rounded-lg border border-warn/50 bg-warn/5 px-2.5 py-1.5 text-[12px] text-warn" role="alert" data-testid="result-outdated">Out of date: the plate or settings changed after this slice. Slice again before downloading or registering.</p>}
        {register && (
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12.5px]">
            <dt className="text-muted">Spool</dt><dd className="truncate text-right">{spool?.name ?? "—"}</dd>
            <dt className="text-muted">You have</dt><dd className="num text-right">{spool ? g1(spool.availableMg) : "—"}</dd>
            <dt className="text-muted">After this print</dt><dd className={cn("num text-right", after !== null && after < 0 && "text-danger")} data-testid="result-after">{after !== null ? g1(after) : "—"}</dd>
          </dl>
        )}
      </div>

      <div className="border-t border-line px-4 py-3">
        <button type="button" onClick={() => setChecksOpen((o) => !o)} className="flex w-full items-center justify-between text-[12.5px]" aria-expanded={checksOpen} data-testid="result-checks-toggle">
          <span className="flex items-center gap-1.5 font-medium">
            {failed.length ? <XCircle size={15} className="text-danger" /> : warned.length ? <AlertTriangle size={15} className="text-warn" /> : <CheckCircle2 size={15} className="text-ok" />}
            {failed.length ? `${failed.length} check${failed.length > 1 ? "s" : ""} failed` : warned.length ? `${warned.length} warning${warned.length > 1 ? "s" : ""}` : `All ${v.checks.length} checks passed`}
          </span>
          <ChevronDown size={14} className={cn("transition-transform", checksOpen && "rotate-180")} />
        </button>
        {(failed.length > 0 || warned.length > 0) && (
          <div className="mt-2" data-testid="result-preflight">
            <PreflightList showObject={false} focused={focused} rows={itemsFromChecks(v.checks).map((it) => ({
              ...it,
              ...(it.where?.kind === "gcode" && onFocus ? { show: () => { setFocused(it.key); onFocus((it.where as { z: number | null }).z, (it.where as { point: [number, number, number] | null }).point); } } : {}),
            }))} />
          </div>
        )}
        {checksOpen && (
          <ul className="mt-2 flex flex-col gap-1.5" data-testid="result-checks">
            {v.checks.map((c) => (
              <li key={c.id} className="text-[12px]">
                <span className={cn("font-medium", c.status === "fail" ? "text-danger" : c.status === "warn" ? "text-warn" : "text-ink")}>{c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✕"} {c.label}</span>
                <span className="block text-[11.5px] text-muted">{c.detail}</span>
              </li>
            ))}
            <li className="text-[11px] text-faint">Automatic checks look for obvious problems. They don&apos;t prove a file is safe for your printer.</li>
          </ul>
        )}
        {g.result.warnings.length > 0 && <ul className="mt-2">{g.result.warnings.map((w) => <li key={w} className="text-[12px] text-warn">Engine: {w}</li>)}</ul>}
      </div>

      <BaselineSection b={baseline} openLab={openLab} />
      {cmp && !baseline.baseline && (
        <div className="border-t border-line px-4 py-3" data-testid="slice-compare">
          <h4 className="mb-1.5 text-[12px] font-medium text-ink-2">Compared with the previous slice</h4>
          <ul className="flex flex-col gap-1 text-[12.5px]">
            {cmp.deltas.filter((d) => d.from !== null || d.to !== null).map((d) => (
              <li key={d.label} className="flex items-center justify-between">
                <span className="text-muted">{d.label}</span>
                <span className="num">{fmtDelta(d)}</span>
              </li>
            ))}
          </ul>
          {cmp.changes.length > 0 && <p className="mt-1.5 text-[11.5px] text-muted">Changed: {cmp.changes.slice(0, 6).map((c) => `${c.label} ${c.from} → ${c.to}`).join(" · ")}{cmp.changes.length > 6 ? " …" : ""}</p>}
        </div>
      )}

      {!unlocked && g.stage && (
        <div className="border-t border-line px-4 py-3" data-testid="validation-export">
          <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-ink-2"><ClipboardCheck size={12} /> Validation print {g.stage.n}: {g.stage.title}</h4>
          <p className="mt-1.5 text-[12px] text-muted">This is a reviewed test file, for a supervised print that checks the profile. It isn&apos;t a validated, printer-ready file.</p>
          {!sheetOpen ? (
            <button type="button" className={cn(btn, "mt-2")} onClick={() => setSheetOpen(true)} disabled={blocked} data-testid="validation-review">Review inspection sheet</button>
          ) : (
            <div className="mt-2 text-[12px]" data-testid="validation-sheet">
              {([["Before printing", g.stage.sheet.before], ["While it prints", g.stage.sheet.during], ["It passes when", g.stage.sheet.pass]] as const).map(([h, items]) => (
                <div key={h} className="mb-2">
                  <p className="font-medium">{h}</p>
                  <ul className="mt-0.5 list-disc pl-4 text-muted">{items.map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
              ))}
              <label className="mt-1 flex items-start gap-2">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" data-testid="validation-ack" />
                <span>I&apos;ve checked the list above. I&apos;ll start this print myself, stay with it, and stop it if anything looks wrong.</span>
              </label>
              <button type="button" className={cn(btn, "mt-2")} onClick={downloadValidation} disabled={!ack || blocked} data-testid="download-validation"><Download size={14} /> Download validation file</button>
            </div>
          )}
        </div>
      )}

      {register && <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-3">
        <>
        <button type="button" className={btn} onClick={() => register("queued")} disabled={outdated || v.blocking} data-testid="register-planned">Register planned print</button>
        <button type="button" className={btn} onClick={() => register("completed")} disabled={outdated || v.blocking} data-testid="register-completed">Register completed print</button>
        <p className="w-full text-[11.5px] text-muted">Downloading doesn&apos;t reserve filament or record a print. Register it when you print it.</p>
        </>
      </div>}
      <details className="border-t border-line px-4 py-3 text-[12px]" data-testid="result-details">
        <summary className="cursor-pointer text-ink-2">Details</summary>
        <p className="mt-2 text-muted">Sliced on this device by {g.result.engine.name} {g.result.engine.version} in {(g.result.timings.totalMs / 1000).toFixed(1)} s.</p>
        <p className="mt-1 font-mono text-[11px] text-muted" title="Identifies the engine build, printer profile and every setting (not the model)" data-testid="result-settings-hash">{g.result.engine.build} · settings {g.result.settingsHash.slice(0, 12)}</p>
        <p className="mt-1 text-muted">
          Times and weights are Spoolroom&apos;s own analysis of this file (what registration uses). The engine reported {g.result.engineReported.filamentLengthMm ? `${(g.result.engineReported.filamentLengthMm / 1000).toFixed(2)} m` : "—"}
          {g.result.engineReported.printTimeS ? ` and ${fmtTime(g.result.engineReported.printTimeS)}` : ""}. Slicing hasn&apos;t reserved anything.
        </p>
      </details>
    </div>
  );
}

/**
 * Confirmation before an experimental (not physically validated) download: the print's key
 * facts, every warning, and an explicit acknowledgement that isn't a certification.
 */
function ExperimentalExportDialog({ g, analysis, estMg, spool, printerName, fileName, warnings, onCancel, onConfirm, packageNote }: {
  g: GeneratedSlice; analysis: GcodeAnalysis | null; estMg: number | null; spool: StudioSpool | null; printerName: string; fileName: string; warnings: string[];
  onCancel: () => void; onConfirm: () => void;
  /** Several plates in one package (v2.0): what it holds. */
  packageNote?: string;
}) {
  const [ack, setAck] = useState(false);
  const st = g.validation.stats;
  const s = g.settings;
  const lengthMm = analysis?.filamentLengthMm ?? g.result.engineReported.filamentLengthMm ?? null;
  const durationS = analysis?.durationS ?? g.result.engineReported.printTimeS ?? null;
  const size = g.plateSizeMm;
  const main: [string, string, string][] = [
    ["Printer", printerName, "export-printer"],
    ["Material", `${s.materialType}${spool ? ` · ${spool.name}` : ""}`, "export-material"],
    ["Temperatures", `${s.nozzleTemp} °C nozzle · ${s.bedTemp} °C bed`, "export-temps"],
    ["Print time", durationS !== null ? fmtTime(durationS) : "—", "export-time"],
    ["Filament", [estMg !== null ? g1(estMg) : null, lengthMm !== null ? `${(lengthMm / 1000).toFixed(2)} m` : null].filter(Boolean).join(" · ") || "—", "export-filament"],
  ];
  const details: [string, string, string][] = [
    ["Nozzle", `${s.nozzleTempFirstLayer} °C first layer, ${s.nozzleTemp} °C after (highest in file ${st.maxNozzleTemp} °C)`, "export-nozzle"],
    ["Bed", `${s.bedTempFirstLayer} °C first layer, ${s.bedTemp} °C after (highest in file ${st.maxBedTemp} °C)`, "export-bed"],
    ["Layers", String(analysis?.layerCount ?? st.layers), "export-layers"],
    ["Model size", size ? `${size.map((v) => v.toFixed(1)).join(" × ")} mm${g.names.length > 1 ? ` (${g.names.length} objects)` : ""}` : "—", "export-size"],
  ];
  // A portal: the inspector panel's backdrop blur makes `fixed` relative to the panel, where
  // Studio's timeline would cover the dialog. On <body> it overlays the whole page.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="export-title" data-testid="export-dialog"
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <div className="max-h-[90vh] w-full max-w-md overflow-auto rounded-2xl border border-line bg-surface p-5 text-[13px] shadow-[var(--shadow)]">
        <h2 id="export-title" className="flex items-center gap-1.5 text-[15px] font-semibold"><FlaskConical size={16} className="text-warn" /> Download experimental G-code</h2>
        <p className="mt-1.5 text-warn" data-testid="export-warning-text">
          This G-code hasn&apos;t been physically validated on the {printerName}. Spoolroom&apos;s automatic checks passed, but they can&apos;t see your printer, its firmware or its condition.
        </p>
        {packageNote && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2" data-testid="export-package">{packageNote}</p>}
        {g.colorUse && g.colorUse.swaps > 0 && (
          <p className="mt-2 rounded-lg border border-warn/50 px-3 py-2" data-testid="export-swaps">
            <span className="font-medium">{g.colorUse.swaps} manual filament swap{g.colorUse.swaps === 1 ? "" : "s"}:</span> the printer pauses ({g.colorUse.command}) before the layer at {g.colorUse.segments.slice(1).map((x) => `${x.fromZ.toFixed(2)} mm`).join(", ")}. Stay near the printer, swap the filament and resume as your printer expects.
          </p>
        )}
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {main.map(([k, val, id]) => (
            <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right" data-testid={id}>{val}</dd></div>
          ))}
          <dt className="text-muted">Validation</dt><dd className="text-right text-warn" data-testid="export-validation">{`Not physically validated on the ${printerName} with ${s.materialType}`}</dd>
        </dl>
        <details className="mt-2 rounded-lg border border-line px-3 py-2" data-testid="export-details">
          <summary className="cursor-pointer text-[12.5px] text-ink-2">Details</summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12.5px]">
            {details.map(([k, val, id]) => (
              <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right" data-testid={id}>{val}</dd></div>
            ))}
          </dl>
        </details>
        <div className="mt-3" data-testid="export-warnings">
          <p className="font-medium">{warnings.length ? `Warnings (${warnings.length})` : "Warnings"}</p>
          {warnings.length
            ? <ul className="mt-0.5 list-disc pl-4 text-warn">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            : <p className="text-muted">The automatic checks found no warnings.</p>}
        </div>
        <label className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-sunken p-2.5">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-testid="export-ack" />
          <span>I understand this file is experimental and not validated for my printer. I&apos;ll review it before printing, start the print myself and stay with it. This doesn&apos;t certify the profile.</span>
        </label>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-line bg-surface px-3 font-medium" data-testid="export-cancel" autoFocus>Cancel</button>
          <button type="button" onClick={onConfirm} disabled={!ack} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3 font-semibold text-accent-ink disabled:opacity-40" data-testid="export-confirm">
            <Download size={14} /> Download {fileName.length > 28 ? "G-code" : fileName}
          </button>
        </div>
      </div>
    </div>,
    portalTarget(),
  );
}

function fmtDelta(d: { from: number | null; to: number | null; ratio: number | null; unit: string }) {
  const f = (x: number | null) => {
    if (x === null) return "—";
    if (d.unit === "s") return fmtTime(x);
    if (d.unit === "g") return `${x.toFixed(1)} g`;
    if (d.unit === "m") return `${(x / 1000).toFixed(2)} m`;
    return String(x);
  };
  const pct = d.ratio !== null && Number.isFinite(d.ratio) ? ` (${d.ratio >= 0 ? "+" : ""}${Math.round(d.ratio * 100)}%)` : "";
  return `${f(d.from)} → ${f(d.to)}${pct}`;
}

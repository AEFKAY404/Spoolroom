"use client";

import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleSlash, ClipboardCheck, Download, FlaskConical, Loader2, Lock, RotateCcw, Scissors, Search, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { estimateMassMg, toStoredAnalysis, type GcodeAnalysis } from "@/lib/gcode";
import type { PrinterProfile } from "@/lib/printers/profile";
import { compareSummaries, groupsFromToolpath, type SliceSummary } from "@/lib/slicing/compare";
import { validateSliceRequest, type SliceProgress, type SliceResult } from "@/lib/slicing/contract";
import { orcaCapabilities } from "@/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { validateGeneratedGcode, type GcodeValidation } from "@/lib/slicing/gcode-validate";
import { defaultSettings, MATERIAL_PRESETS, matchSlicingPrinter, materialFromName, QUALITY_PRESETS, SV06_SLICING, type QualityPresetId, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { FIELDS, SECTIONS, SETTINGS_VERSION, type Field, type MaterialType, type PrintSettings, type SettingId } from "@/lib/slicing/settings/schema";
import { validateSettings, type SettingIssue } from "@/lib/slicing/settings/validate";
import { buildSliceConfig, type SliceConfig } from "@/lib/slicing/slice-config";
import { exportUnlocked, VALIDATION_STAGES, validationFileName, validationStageFor, validationStatus, type ValidationStage } from "@/lib/slicing/validation";
import { exportDecision, exportFileName, type ExportDecision } from "@/lib/slicing/export";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import type { DeviceBudget } from "../budget";
import { meshBudgetFor } from "../prepare/budget";
import type { PrepareSnapshot, PrepareStore } from "../prepare/store";
import type { StudioSpool } from "../ui/inspector";
import type { CatalogChoice } from "./catalog-printer";
import { SlicingClient, type EngineState } from "./client";
import { buildSliceRequest, plateSignature } from "./plate";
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
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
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
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // storage unavailable: settings just aren't remembered
  }
}

export interface GeneratedSlice {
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
}

const fmtBytes = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const fmtTime = (s: number | null | undefined) => {
  if (!s && s !== 0) return "—";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
const g1 = (mg: number) => `${(mg / 1000).toFixed(1)} g`;

export function useSlicing({ store, snap, printer, catalog = null, onChangePrinter, spool, spools, setSpoolId, budget, active, initialSlice = null, previewFile, previewAnalysis, previewSummary, onGenerated, onBackToPrepare, onRegister }: {
  store: PrepareStore | null;
  snap: PrepareSnapshot;
  printer: PrinterProfile;
  /** Public slicer: the printer chosen from the catalog (src/studio/slicing/catalog-printer.ts). */
  catalog?: CatalogChoice | null;
  /** Opens the printer selector (public slicer). */
  onChangePrinter?: () => void;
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
  const [prefs, setPrefs] = useState<Prefs>(() => ({ v: 1, quality: "standard", overrides: {}, presets: [] }));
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
    if (loaded.current) savePrefs(prefs);
  }, [prefs]);
  // A catalog printer (not the reviewed SV06, which keeps its own presets below) takes its
  // settings from the upstream presets; customisations are kept per printer + process + material.
  const cat = catalog && !catalog.entry.reviewed ? catalog : null;
  const catKey = cat?.profile?.id ?? null;
  const spoolMaterial = cat ? null : materialFromName(spool?.material);
  const material: MaterialType = cat ? (cat.material as MaterialType) : (prefs.overrides.materialType as MaterialType | undefined) ?? spoolMaterial ?? "PLA";
  const ov: Partial<PrintSettings> = useMemo(() => (cat ? (catKey && prefs.catalog?.key === catKey ? prefs.catalog.overrides : {}) : prefs.overrides), [cat, catKey, prefs.catalog, prefs.overrides]);
  const setOv = useCallback((f: (o: Partial<PrintSettings>) => Partial<PrintSettings>) => setPrefs((p) => {
    if (!cat) return { ...p, overrides: f(p.overrides) };
    if (!catKey) return p;
    return { ...p, catalog: { key: catKey, overrides: f(p.catalog?.key === catKey ? p.catalog.overrides : {}) } };
  }), [cat, catKey]);
  const base = useMemo(() => (cat?.derived ? { ...cat.derived.settings, materialType: material } : defaultSettings(material, prefs.quality, spool ? { material: spool.material, diameterMm: spool.diameterMm, density: spool.density } : null)), [cat, material, prefs.quality, spool]);
  const settings: PrintSettings = useMemo(() => ({ ...base, ...ov, materialType: material, filamentDiameter: base.filamentDiameter, density: base.density, version: SETTINGS_VERSION }), [base, ov, material]);
  const setField = useCallback(<K extends SettingId>(id: K, v: PrintSettings[K]) => {
    if (cat && id === "materialType") return cat.setMaterial(v as never);
    setOv((o) => ({ ...o, [id]: v }));
  }, [cat, setOv]);
  const resetField = (id: SettingId) => setOv((o) => {
    const n = { ...o };
    delete n[id];
    return n;
  });
  const resetSection = (section: string) => setOv((o) => {
    const n = { ...o };
    for (const f of FIELDS) if (f.section === section && f.id !== "materialType") delete n[f.id];
    return n;
  });
  const resetAll = () => setOv((o) => (!cat && o.materialType ? { materialType: o.materialType } : {}));
  const modified = (id: SettingId) => id !== "filamentDiameter" && id !== "density" && (!cat || id !== "materialType") && ov[id] !== undefined && ov[id] !== base[id];

  // Profile values Spoolroom can't represent stay in effect until the person sets that setting.
  const touched = useMemo(() => (cat?.derived ? (Object.keys(ov) as SettingId[]).filter((k) => cat.derived!.foreign[k] !== undefined).sort() : []), [cat, ov]);
  const catProfile: SlicingPrinterProfile | null = useMemo(() => (cat?.profile?.catalog ? { ...cat.profile, catalog: { ...cat.profile.catalog, touched } } : null), [cat, touched]);
  const match = useMemo(() => (cat ? { profile: catProfile, conflicts: [] as string[] } : catalog?.entry.reviewed ? { profile: SV06_SLICING as SlicingPrinterProfile, conflicts: [] as string[] } : matchSlicingPrinter(printer)), [cat, catProfile, catalog, printer]);
  const settingIssues = useMemo(() => (match.profile ? validateSettings(settings, match.profile, CAPS.settings) : []), [settings, match.profile]);

  // ---- plate readiness ------------------------------------------------------------------
  const visible = snap.meshes.filter((m) => m.visible);
  const plateErrors = snap.issues.filter((i) => i.severity === "error" && i.code !== "hidden");
  const plateWarnings = snap.issues.filter((i) => i.severity !== "error" && i.code !== "hidden");
  const isolated = mounted && window.crossOriginIsolated === true;
  const request = useMemo(() => (store && match.profile ? buildSliceRequest(snap.meshes, store.assets, settings, match.profile) : null), [store, snap.meshes, settings, match.profile]);
  const requestIssues = useMemo(() => (request ? validateSliceRequest(request.request, CAPS, { crossOriginIsolated: isolated }) : []), [request, isolated]);
  // The slicing printer's id names printer, process and material: changing any invalidates the G-code.
  const signature = useMemo(() => (store ? plateSignature(snap.meshes, store.assets, settings, `${match.profile?.id ?? printer.id ?? printer.name}#${touched.join(",")}`) : ""), [store, snap.meshes, settings, printer, match.profile, touched]);

  const blockers: string[] = [];
  if (!support.ok) blockers.push(support.message);
  else if (installed === false) blockers.push("The slicing engine isn't available on this deployment. (Developing locally? Run npm run engine:fetch.)");
  if (catalog && !match.profile) blockers.push(catalog.status === "error" ? `Couldn't load the ${catalog.entry.displayName} profile: ${catalog.error}` : `Loading the ${catalog.entry.displayName} profile…`);
  else if (!match.profile) blockers.push(`There's no reviewed slicing profile for “${printer.name}” yet. Slicing supports the original Sovol SV06.`);
  blockers.push(...match.conflicts.map((c) => `${c} Fix the printer in Settings before slicing.`));
  if (visible.length === 0) blockers.push(snap.meshes.length ? "Every object is hidden." : "Add a model to the plate.");
  blockers.push(...plateErrors.map((i) => i.message));
  blockers.push(...requestIssues.filter((i) => i.severity === "error" && i.code !== "cross_origin_isolation").map((i) => i.message));
  // Households slice for a real spool (its diameter and density). Guests have none: the
  // material preset's 1.75 mm and density are used, and the settings say so.
  if (!spool && onRegister) blockers.push("Choose a spool: its filament diameter and density are needed.");
  const busy = engine.status === "loading" || engine.status === "slicing";
  // Without the engine in this build, nothing else matters: one short, honest message.
  if (!ENGINE_AVAILABLE) blockers.splice(0, blockers.length, COMING_SOON);
  const canSlice = ENGINE_AVAILABLE && blockers.length === 0 && !busy;

  // ---- results ---------------------------------------------------------------------------
  const [generated, setGenerated] = useState<GeneratedSlice | null>(null);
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

  const slice = async () => {
    if (!ENGINE_AVAILABLE || !canSlice || !request || !match.profile) return;
    setSliceError(null);
    const c = getClient();
    try {
      const r = await c.slice(request.request);
      const text = new TextDecoder().decode(r.gcode);
      const validation = validateGeneratedGcode(text, match.profile, settings);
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
      setGenerated({ file, signature, result: meta, validation, summaryId: id, settings, quality: prefs.quality, stage, names: visible.map((m) => m.name), plateSizeMm });
      onGenerated(file);
    } catch (e) {
      const err = e as Error;
      if (err.name !== "AbortError") setSliceError(err.message || "Slicing failed.");
    }
  };

  // Export (src/lib/slicing/export.ts): blocked by any failed safety check or an outdated
  // slice; a plain download for physically validated profiles; otherwise experimental, after
  // a confirmation. The bytes are exactly the generated file shown in Preview, saved locally:
  // nothing is uploaded, and no reservation, job, spool or ledger entry is touched.
  const unlocked = exportUnlocked(match.profile?.id, settings.materialType);
  const decision: ExportDecision | null = generated
    ? exportDecision(validationStatus(match.profile?.id, generated.settings.materialType), generated.validation, { outdated, engineWarnings: generated.result.warnings })
    : null;
  const save = (name: string) => {
    if (!generated) return;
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
    if (snap.meshes.length && !window.confirm(`Load the validation print “${stage.title}”? It replaces the models on the plate and sets the reviewed SV06 PLA settings. The files on your device aren't affected.`)) return;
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
  const sliceButton: ReactNode = (
    <button type="button" onClick={slice} disabled={!canSlice} title={blockers[0] ?? (busy ? "Slicing…" : "Generate G-code for this plate on this device")}
      className="flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="slice-plate">
      {engine.status === "slicing" ? <Loader2 size={15} className="animate-spin" /> : <Scissors size={15} />}
      <span className="hidden sm:inline">{engine.status === "slicing" ? "Slicing…" : generated && !outdated ? "Slice again" : "Slice plate"}</span>
    </button>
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

  const settingsPanel: ReactNode = (
    <SettingsPanel
      settings={settings} base={base} prefs={prefs} setPrefs={setPrefs} setField={setField} resetField={resetField} resetSection={resetSection} resetAll={resetAll}
      modified={modified} issues={settingIssues} material={material} spoolMaterial={spoolMaterial} spool={spool} spools={spools} setSpoolId={setSpoolId}
      printer={printer} match={match} engine={engine} support={support} installed={installed} blockers={blockers} plateWarnings={plateWarnings.map((w) => w.message)}
      hidden={request?.hidden ?? []} canSlice={canSlice} slice={slice} prepareEngine={() => getClient().prepare().catch(() => {})} generated={generated} outdated={outdated} restoredFrom={restoredFrom}
      requestWarnings={requestIssues.filter((i) => i.severity === "warning" && !settingIssues.some((s) => s.message === i.message)).map((i) => i.message)}
      unlocked={unlocked} loadStage={loadStage} stageError={stageError} engineAvailable={ENGINE_AVAILABLE} household={!!onRegister}
      cat={cat} onChangePrinter={onChangePrinter} touched={touched}
    />
  );

  const current = generated ? summaries.find((s) => s.id === generated.summaryId) ?? null : null;
  const previous = current ? summaries[summaries.findIndex((s) => s.id === current.id) - 1] ?? null : null;
  const resultPanel: ReactNode = showingGenerated && generated ? (
    <ResultPanel
      g={generated} outdated={outdated} current={current} previous={previous} spool={spool} analysis={previewAnalysis}
      download={download} downloadValidation={downloadValidation} decision={decision!} printerName={match.profile?.name ?? printer.name} reslice={slice} canSlice={canSlice} back={onBackToPrepare} unlocked={exportUnlocked(match.profile?.id, generated.settings.materialType)}
      register={onRegister ? (status) => onRegister(status, buildSliceConfig(generated.settings, generated.quality, generated.result.engine, match.profile?.id ?? printer.name)) : undefined}
    />
  ) : null;

  return { sliceButton, overlay, settingsPanel, resultPanel, generated, outdated, showingGenerated, engine, settings, summaries };
}

const noopSubscribe = () => () => {};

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

// ---- Settings panel -----------------------------------------------------------------------

function SettingsPanel(p: {
  settings: PrintSettings; base: PrintSettings; prefs: Prefs; setPrefs: (f: (p: Prefs) => Prefs) => void;
  setField: <K extends SettingId>(id: K, v: PrintSettings[K]) => void; resetField: (id: SettingId) => void; resetSection: (s: string) => void; resetAll: () => void;
  modified: (id: SettingId) => boolean; issues: SettingIssue[]; material: MaterialType; spoolMaterial: MaterialType | null; spool: StudioSpool | null; spools: StudioSpool[];
  setSpoolId: (id: string | null) => void; printer: PrinterProfile; match: ReturnType<typeof matchSlicingPrinter>; engine: EngineState; support: ReturnType<typeof checkSlicingSupport>;
  installed: boolean | null; blockers: string[]; plateWarnings: string[]; requestWarnings: string[]; hidden: string[]; canSlice: boolean; slice: () => void; prepareEngine: () => void;
  generated: GeneratedSlice | null; outdated: boolean; restoredFrom: string | null;
  unlocked: boolean; loadStage: (s: ValidationStage) => void; stageError: string | null; engineAvailable: boolean;
  /** Households pick a spool; guests slice with the material preset's filament values. */
  household: boolean;
  /** A catalog printer (public slicer): process and material come from its upstream presets. */
  cat: CatalogChoice | null;
  onChangePrinter?: () => void;
  /** Settings with a profile-only value that the person has set themselves. */
  touched: SettingId[];
}) {
  const [advanced, setAdvanced] = useState(false);
  const [query, setQuery] = useState("");
  const [presetName, setPresetName] = useState("");
  const errorsFor = (id: SettingId) => p.issues.filter((i) => i.field === id);
  const anyModified = FIELDS.some((f) => p.modified(f.id));
  const generalIssues = p.issues.filter((i) => !i.field);
  const q = query.trim().toLowerCase();
  const fields = FIELDS.filter((f) => (advanced ? true : f.basic) && f.section !== "printer")
    .filter((f) => !q || `${f.label} ${f.description} ${f.section}`.toLowerCase().includes(q));
  const notes = p.cat ? [] : MATERIAL_PRESETS[p.material].notes;
  const prof = p.match.profile;
  const firmware = prof?.firmware ?? "Marlin";
  const filamentName = prof?.catalog?.filamentName;

  return (
    <div data-testid="print-settings">
      <div className="border-b border-line px-4 py-3">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Print settings</h3>
          {p.engineAvailable && <span className="inline-flex items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[10.5px] font-medium text-warn" title="Generated G-code hasn't been validated on a physical printer yet"><FlaskConical size={11} /> Experimental</span>}
        </div>
        <div className="mt-2 flex items-start gap-2">
          <p className="min-w-0 flex-1 text-[12.5px]" data-testid="slicing-printer"><span className="font-medium">{prof?.name ?? p.cat?.entry.displayName ?? p.printer.name}</span>{prof && <span className="text-muted"> · {prof.nozzleMm} mm nozzle · {prof.bedX} × {prof.bedY} × {prof.maxZ} mm · {firmware}</span>}</p>
          {p.onChangePrinter && <button type="button" onClick={p.onChangePrinter} className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 text-[11.5px] font-medium hover:bg-surface-2" data-testid="change-printer">Change</button>}
        </div>
        {prof && <p className="mt-1 text-[11.5px] text-faint">{prof.levelling}</p>}
        {p.household ? <>
        <label className="mt-2.5 flex items-center gap-2 text-[12.5px]">
          <span className="w-16 shrink-0 text-muted">Spool</span>
          <select value={p.spool?.id ?? ""} onChange={(e) => p.setSpoolId(e.target.value || null)} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2" aria-label="Spool for slicing" data-testid="slice-spool">
            {p.spools.length === 0 && <option value="">No spools</option>}
            {p.spools.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.material}</option>)}
          </select>
        </label>
        {p.spool && <p className="mt-1 pl-[4.5rem] text-[11.5px] text-muted">{p.spool.diameterMm} mm · {p.spool.density} g/cm³ · you have {g1(p.spool.availableMg)} available</p>}
        </> : <p className="mt-2.5 text-[11.5px] text-muted" data-testid="guest-filament">Filament: {p.settings.filamentDiameter} mm, {p.settings.density} g/cm³ (typical {p.material}). Weights are estimates at this density.</p>}
        {p.cat ? <>
        <label className="mt-2.5 flex items-center gap-2 text-[12.5px]">
          <span className="w-16 shrink-0 text-muted">Profile</span>
          <select value={p.cat.process ?? ""} onChange={(e) => p.cat!.setProcess(e.target.value)} disabled={!p.cat.processes.length} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2" aria-label="Print profile" data-testid="slice-process">
            {p.cat.processes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <p className="mt-1 pl-[4.5rem] text-[11px] text-faint">{filamentName ? <>Filament profile “{filamentName}”. </> : null}Changing the printer, profile or material starts again from its presets.</p>
        </> : (
        <div className="mt-2.5 flex items-center gap-2 text-[12.5px]">
          <span className="w-16 shrink-0 text-muted">Quality</span>
          <div className="flex flex-1 rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Quality preset">
            {(Object.keys(QUALITY_PRESETS) as QualityPresetId[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={p.prefs.quality === k} title={QUALITY_PRESETS[k].blurb} data-testid={`quality-${k}`}
                onClick={() => p.setPrefs((x) => {
                  // A quality preset sets its own fields: drop customisations of those.
                  const o = { ...x.overrides };
                  for (const id of Object.keys(QUALITY_PRESETS[k].values) as SettingId[]) delete o[id];
                  return { ...x, quality: k, overrides: o };
                })}
                className={cn("flex-1 rounded-md px-2 py-1 text-[12px] font-medium", p.prefs.quality === k ? "bg-surface shadow-sm" : "text-muted hover:text-ink")}>{QUALITY_PRESETS[k].label}</button>
            ))}
          </div>
        </div>
        )}
        {p.spoolMaterial && p.spoolMaterial !== p.material && (
          <p className="mt-2 text-[12px] text-warn" role="note">The spool is {p.spoolMaterial}, but {p.material} settings are selected. <button type="button" className="underline underline-offset-4" onClick={() => p.resetField("materialType")}>Use {p.spoolMaterial}</button></p>
        )}
        {!p.spoolMaterial && p.spool && <p className="mt-2 text-[12px] text-muted">“{p.spool.material}” isn&apos;t a material Spoolroom recognises; choose the closest one below and check the temperatures.</p>}
        {notes.map((n) => <p key={n} className="mt-1.5 text-[11.5px] text-muted">{n}</p>)}
        {p.restoredFrom && <p className="mt-2 rounded-lg border border-line bg-sunken px-2.5 py-1.5 text-[12px]" data-testid="settings-restored">Settings from “{p.restoredFrom}” — import the model again to slice it with them.</p>}
      </div>

      {p.engineAvailable && p.match.profile && !p.unlocked && VALIDATION_STAGES.some((s) => s.printerId === p.match.profile!.id) && (
        <section className="border-b border-line px-4 py-3" data-testid="validation-prints">
          <h4 className="flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase"><ClipboardCheck size={12} /> Physical validation</h4>
          <p className="mt-1.5 text-[12px] text-muted">
            Nothing sliced here has been test-printed on a {p.match.profile.name} yet, so its G-code downloads are experimental. Start with these reviewed prints (PLA, supervised) to validate the profile:
          </p>
          <div className="mt-2 flex flex-col gap-1.5">
            {VALIDATION_STAGES.filter((s) => s.printerId === p.match.profile!.id).map((s) => (
              <button key={s.id} type="button" onClick={() => p.loadStage(s)} className="flex items-center justify-between rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left text-[12.5px] hover:bg-surface-2" data-testid={`validation-load-${s.id}`}>
                <span><span className="num text-muted">{s.n} ·</span> {s.title}</span>
                <span className="text-[11.5px] text-muted">Load</span>
              </button>
            ))}
          </div>
          {p.stageError && <p className="mt-1.5 text-[12px] text-danger" role="alert">{p.stageError}</p>}
        </section>
      )}

      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <div className="flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Settings detail">
          <button type="button" role="radio" aria-checked={!advanced} onClick={() => setAdvanced(false)} className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium", !advanced ? "bg-surface shadow-sm" : "text-muted")}>Basic</button>
          <button type="button" role="radio" aria-checked={advanced} onClick={() => setAdvanced(true)} className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium", advanced ? "bg-surface shadow-sm" : "text-muted")} data-testid="settings-advanced">Advanced</button>
        </div>
        {advanced && (
          <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-surface px-2">
            <Search size={13} className="text-muted" aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a setting" className="h-7 min-w-0 flex-1 bg-transparent text-[12.5px] outline-none" aria-label="Find a setting" data-testid="settings-search" />
          </label>
        )}
      </div>

      {SECTIONS.filter((s) => s.id !== "printer").map((sec) => {
        const fs = fields.filter((f) => f.section === sec.id);
        if (!fs.length) return null;
        const secModified = fs.some((f) => p.modified(f.id));
        return (
          <section key={sec.id} className="border-b border-line px-4 py-3" data-testid={`settings-${sec.id}`}>
            <div className="mb-1.5 flex items-center justify-between">
              <h4 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">{sec.label}</h4>
              {advanced && secModified && <button type="button" className="text-[11.5px] text-muted underline underline-offset-4" onClick={() => p.resetSection(sec.id)}>Reset section</button>}
            </div>
            {advanced && <p className="mb-2 text-[11.5px] text-faint">{sec.blurb}</p>}
            <div className="flex flex-col gap-2">
              {fs.map((f) => <FieldRow key={f.id} f={f} p={p} issues={errorsFor(f.id)} />)}
            </div>
          </section>
        );
      })}
      {fields.length === 0 && <p className="px-4 py-3 text-[12.5px] text-muted">No setting matches “{query}”.</p>}

      <div className="border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!anyModified} onClick={p.resetAll} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium disabled:opacity-40" data-testid="settings-restore"><RotateCcw size={13} /> Restore preset defaults</button>
        </div>
        {!p.cat && <><div className="mt-2.5 flex items-center gap-1.5">
          <input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Name these settings" maxLength={60} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-[12.5px]" aria-label="Preset name" />
          <button type="button" disabled={!presetName.trim()} className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium disabled:opacity-40" data-testid="preset-save"
            onClick={() => {
              const name = presetName.trim();
              p.setPrefs((x) => ({ ...x, presets: [...x.presets.filter((y) => y.name !== name), { name, quality: x.quality, overrides: cleanOverrides(x.overrides) }].slice(-20) }));
              setPresetName("");
            }}>Save</button>
        </div>
        {p.prefs.presets.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1" data-testid="preset-list">
            {p.prefs.presets.map((pr) => (
              <li key={pr.name} className="flex items-center gap-2 text-[12.5px]">
                <button type="button" className="min-w-0 flex-1 truncate text-left underline-offset-4 hover:underline" onClick={() => p.setPrefs((x) => ({ ...x, quality: pr.quality, overrides: { ...pr.overrides } }))}>{pr.name}</button>
                <span className="text-[11px] text-faint">{QUALITY_PRESETS[pr.quality].label}</span>
                <button type="button" className="text-[11.5px] text-muted underline underline-offset-4" onClick={() => p.setPrefs((x) => ({ ...x, presets: x.presets.filter((y) => y.name !== pr.name) }))}>Delete</button>
              </li>
            ))}
          </ul>
        )}
        </>}
        <p className="mt-2 text-[11px] text-faint">Settings{p.cat ? ", printer and profile choices" : " and presets"} are remembered in this browser only. They never include your models.</p>
      </div>

      <div className="px-4 py-3" data-testid="slice-readiness">
        {generalIssues.map((i) => <p key={i.message} className="mb-1.5 text-[12px] text-danger">{i.message}</p>)}
        {p.blockers.length > 0 ? (
          <ul className="mb-2 flex flex-col gap-1">
            {p.blockers.map((b) => <li key={b} className="flex gap-1.5 text-[12px] text-ink-2"><CircleSlash size={13} className="mt-0.5 shrink-0 text-muted" aria-hidden />{b}</li>)}
          </ul>
        ) : null}
        {[...p.plateWarnings, ...p.requestWarnings.filter((w) => !p.issues.some((i) => i.message === w))].slice(0, 6).map((w) => <p key={w} className="mb-1 flex gap-1.5 text-[12px] text-warn"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{w}</p>)}
        {p.hidden.length > 0 && <p className="mb-1 text-[12px] text-muted">Hidden objects aren&apos;t sliced: {p.hidden.join(", ")}.</p>}
        {p.engineAvailable && p.support.ok && p.installed !== false && p.engine.status === "idle" && (
          <button type="button" onClick={p.prepareEngine} className="mb-2 text-[12px] text-muted underline underline-offset-4" title={`Downloads about ${Math.round(ORCAWASM.artifacts.wasm.bytes / 1048576)} MB once`}>Prepare the slicing engine now</button>
        )}
        {p.engineAvailable && !p.support.ok && p.support.canReload && <button type="button" onClick={() => window.location.reload()} className="mb-2 text-[12px] font-medium underline underline-offset-4">Reload Studio</button>}
        {p.engineAvailable && p.support.ok && p.support.untested && <p className="mb-2 flex gap-1.5 text-[12px] text-warn" data-testid="slice-browser-untested"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{p.support.untested}</p>}
        {p.engine.status === "ready" && p.engine.capabilities && <p className="mb-2 text-[11.5px] text-faint">Engine ready: {p.engine.capabilities.engine.name} {p.engine.capabilities.engine.version} ({p.engine.capabilities.engine.build}).</p>}
        <button type="button" onClick={p.slice} disabled={!p.canSlice} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="slice-plate-panel">
          <Scissors size={16} /> {p.generated && !p.outdated ? "Slice again" : "Slice plate"}
        </button>
        {p.generated && p.outdated && <p className="mt-2 text-[12px] text-warn" data-testid="slice-outdated">The plate or settings changed since the last slice — slice again to update the G-code.</p>}
        {p.engineAvailable && <p className="mt-2 text-[11px] text-faint">Slicing runs on this device with {ORCAWASM.name} {ORCAWASM.engineVersion} ({ORCAWASM.license} · <a className="underline" href="/open-source" target="_blank" rel="noreferrer">source &amp; licences</a>). Nothing is uploaded. Experimental — not yet validated on a real printer.</p>}
      </div>
    </div>
  );
}

function FieldRow({ f, p, issues }: { f: Field; p: Parameters<typeof SettingsPanel>[0]; issues: SettingIssue[] }) {
  const v = p.settings[f.id];
  const activeOk = !f.activeWhen || f.activeWhen(p.settings);
  const mod = p.modified(f.id);
  const id = `set-${f.id}`;
  const control = (() => {
    if (f.id === "materialType") {
      return (
        <select id={id} value={String(v)} onChange={(e) => p.setField("materialType", e.target.value as MaterialType)} className="h-8 w-28 rounded-md border border-line bg-surface px-1.5 text-[12.5px]" data-testid={id}>
          {f.kind === "enum" && f.options.filter((o) => !p.cat || p.cat.materials.includes(o.value as never)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    if (f.kind === "bool") {
      return <input id={id} type="checkbox" checked={Boolean(v)} disabled={!activeOk} onChange={(e) => p.setField(f.id, e.target.checked as never)} className="size-4 accent-[var(--accent)]" data-testid={id} />;
    }
    if (f.kind === "enum") {
      return (
        <select id={id} value={String(v)} disabled={!activeOk || f.fromSpool} onChange={(e) => p.setField(f.id, e.target.value as never)} className="h-8 w-32 rounded-md border border-line bg-surface px-1.5 text-[12.5px] disabled:opacity-50" data-testid={id}>
          {f.options.filter((o) => !CAPS.settings.options[f.id] || CAPS.settings.options[f.id]!.includes(o.value)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }
    return <NumInput id={id} value={Number(v)} field={f} disabled={!activeOk || !!f.fromSpool} onCommit={(n) => p.setField(f.id, n as never)} />;
  })();
  return (
    <div className={cn(!activeOk && "opacity-60")}>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-[12.5px]">
          {mod && <span className="mr-1 inline-block size-1.5 rounded-full bg-accent align-middle" aria-label="Changed from the preset" />}
          {f.label}
        </label>
        {control}
        <button type="button" onClick={() => p.resetField(f.id)} disabled={!mod} className={cn("flex size-6 items-center justify-center rounded text-muted hover:text-ink", !mod && "invisible")} aria-label={`Reset ${f.label}`} title={`Reset to ${String(p.base[f.id])}`}><RotateCcw size={12} /></button>
      </div>
      {f.description && <p className="mt-0.5 text-[11px] text-faint">{!activeOk && f.inactiveReason ? f.inactiveReason : f.description}</p>}
      {p.cat?.derived?.foreign[f.id] && !p.touched.includes(f.id) && <p className="mt-0.5 text-[11px] text-ink-2" data-testid={`profile-note-${f.id}`}>{p.cat.derived.foreign[f.id]}</p>}
      {issues.map((i) => <p key={i.code + i.message} className={cn("mt-0.5 text-[11.5px]", i.severity === "error" ? "text-danger" : "text-warn")} data-testid={`issue-${f.id}`}>{i.message}</p>)}
    </div>
  );
}

function NumInput({ id, value, field, disabled, onCommit }: { id: string; value: number; field: Field & { kind: "number" }; disabled?: boolean; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(n)) onCommit(field.integer ? Math.round(n) : n);
  };
  return (
    <span className="flex w-28 items-center gap-1 rounded-md border border-line bg-surface px-1.5 focus-within:border-ink">
      <input id={id} inputMode="decimal" disabled={disabled} value={draft ?? String(value)} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setDraft(null); }}
        className="num h-7 w-full min-w-0 bg-transparent text-right text-[12.5px] outline-none disabled:opacity-60" data-testid={id} aria-describedby={undefined} />
      <span className="shrink-0 text-[10.5px] text-faint">{field.unit}</span>
    </span>
  );
}

// ---- Result panel -------------------------------------------------------------------------

function ResultPanel({ g, outdated, current, previous, spool, analysis, download, downloadValidation, decision, printerName, reslice, canSlice, back, register, unlocked }: {
  g: GeneratedSlice; outdated: boolean; current: SliceSummary | null; previous: SliceSummary | null; spool: StudioSpool | null; analysis: GcodeAnalysis | null;
  download: () => void; downloadValidation: () => void; decision: ExportDecision; printerName: string;
  reslice: () => void; canSlice: boolean; back: () => void; register?: (s: "queued" | "completed") => void; unlocked: boolean;
}) {
  const [checksOpen, setChecksOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saved, setSaved] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [ack, setAck] = useState(false);
  const v = g.validation;
  const failed = v.checks.filter((c) => c.status === "fail");
  const warned = v.checks.filter((c) => c.status === "warn");
  // The spool's diameter and density when there is one; otherwise the print settings' own.
  const estMg = analysis ? estimateMassMg(toStoredAnalysis(analysis), spool?.diameterMm ?? g.settings.filamentDiameter, spool?.density ?? g.settings.density).massMg ?? null : null;
  const after = estMg !== null && spool ? spool.availableMg - estMg : null;
  const cmp = current && previous ? compareSummaries(previous, current) : null;
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const blocked = decision.kind === "blocked";
  const experimental = decision.kind === "experimental";
  const fileName = exportFileName(g.names);
  const onDownload = () => {
    if (blocked) return;
    if (experimental) return setConfirmOpen(true);
    download();
    setSaved((n) => n + 1);
  };
  return (
    <div className="border-b border-line" data-testid="slice-result">
      <div className="px-4 py-3">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Generated G-code</h3>
          {unlocked
            ? <span className="inline-flex items-center gap-1 rounded-full border border-ok/50 px-2 py-0.5 text-[10.5px] font-medium text-ok" data-testid="export-status"><CheckCircle2 size={11} /> Validated profile</span>
            : <span className="inline-flex items-center gap-1 rounded-full border border-warn/50 px-2 py-0.5 text-[10.5px] font-medium text-warn" data-testid="export-status"><FlaskConical size={11} /> Experimental</span>}
        </div>
        <button type="button" onClick={onDownload} disabled={blocked}
          className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-[13.5px] font-semibold text-accent-ink disabled:opacity-40" data-testid="download-gcode"
          title={blocked ? "Download blocked — see why below" : `Save ${fileName} to this device`}>
          {blocked ? <Lock size={15} /> : <Download size={15} />} Download G-code{experimental ? " (experimental)" : ""}
        </button>
        <p className="mt-1 truncate text-center font-mono text-[10.5px] text-faint" data-testid="download-filename">{fileName} · {fmtBytes(g.file.size)}</p>
        {saved > 0 && <p className="mt-1 text-center text-[11.5px] text-muted" role="status" data-testid="download-saved">Saved to this device{saved > 1 ? ` (${saved}×)` : ""}. Nothing was reserved or recorded.</p>}
        {blocked && (
          <div className="mt-2 rounded-lg border border-danger/40 bg-danger/5 px-2.5 py-2 text-[12px]" role="alert" data-testid="download-blocked">
            <p className="font-medium text-danger">Download blocked</p>
            <ul className="mt-1 list-disc pl-4 text-ink">{decision.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
        <p className="mt-2 text-[12px] text-muted">Sliced on this device by {g.result.engine.name} {g.result.engine.version} in {(g.result.timings.totalMs / 1000).toFixed(1)} s.{unlocked ? "" : ` Not yet validated on a real ${printerName} — review it before printing.`}</p>
        <p className="mt-1 font-mono text-[10.5px] text-faint" title="Identifies the engine build, printer profile and every setting (not the model)" data-testid="result-settings-hash">{g.result.engine.build} · settings {g.result.settingsHash.slice(0, 12)}</p>
        {outdated && <p className="mt-2 rounded-lg border border-warn/50 bg-warn/5 px-2.5 py-1.5 text-[12px] text-warn" role="alert" data-testid="result-outdated">Out of date: the plate or settings changed after this slice. Slice again before downloading or registering.</p>}
        {outdated && <button type="button" className={cn(btn, "mt-2")} onClick={reslice} disabled={!canSlice}><Scissors size={14} /> Slice again</button>}

        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12.5px]">
          <dt className="text-muted">Filament</dt><dd className="num text-right font-medium" data-testid="result-weight">{estMg !== null ? g1(estMg) : analysis ? "—" : "analysing…"}</dd>
          {register && <>
          <dt className="text-muted">Spool</dt><dd className="truncate text-right">{spool?.name ?? "—"}</dd>
          <dt className="text-muted">You have</dt><dd className="num text-right">{spool ? g1(spool.availableMg) : "—"}</dd>
          <dt className="text-muted">After this print</dt><dd className={cn("num text-right", after !== null && after < 0 && "text-danger")} data-testid="result-after">{after !== null ? g1(after) : "—"}</dd>
          </>}
          <dt className="text-muted">Print time</dt><dd className="num text-right">{fmtTime(analysis?.durationS)}</dd>
          <dt className="text-muted">Layers</dt><dd className="num text-right">{analysis?.layerCount ?? "—"}</dd>
        </dl>
        <p className="mt-2 text-[11px] text-faint">
          Spoolroom&apos;s own analysis of this file (what registration uses). The engine reported {g.result.engineReported.filamentLengthMm ? `${(g.result.engineReported.filamentLengthMm / 1000).toFixed(2)} m` : "—"}
          {g.result.engineReported.printTimeS ? ` and ${fmtTime(g.result.engineReported.printTimeS)}` : ""} — shown for comparison only. Slicing hasn&apos;t reserved anything.
        </p>
      </div>

      <div className="border-t border-line px-4 py-3">
        <button type="button" onClick={() => setChecksOpen((o) => !o)} className="flex w-full items-center justify-between text-[12.5px]" aria-expanded={checksOpen} data-testid="result-checks-toggle">
          <span className="flex items-center gap-1.5 font-medium">
            {failed.length ? <XCircle size={15} className="text-danger" /> : warned.length ? <AlertTriangle size={15} className="text-warn" /> : <CheckCircle2 size={15} className="text-ok" />}
            {failed.length ? `${failed.length} check${failed.length > 1 ? "s" : ""} failed` : warned.length ? `${warned.length} warning${warned.length > 1 ? "s" : ""}` : `All ${v.checks.length} checks passed`}
          </span>
          <ChevronDown size={14} className={cn("transition-transform", checksOpen && "rotate-180")} />
        </button>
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

      {cmp && (
        <div className="border-t border-line px-4 py-3" data-testid="slice-compare">
          <h4 className="mb-1.5 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase">Compared with the previous slice</h4>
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
          <h4 className="flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.14em] text-muted uppercase"><ClipboardCheck size={12} /> Validation print {g.stage.n}: {g.stage.title}</h4>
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

      <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-3">
        <button type="button" className={btn} onClick={back} data-testid="back-to-prepare">Back to Prepare</button>
        {register && <>
        <button type="button" className={btn} onClick={() => register("queued")} disabled={outdated || v.blocking} data-testid="register-planned">Register planned print</button>
        <button type="button" className={btn} onClick={() => register("completed")} disabled={outdated || v.blocking} data-testid="register-completed">Register completed print</button>
        <p className="w-full text-[11.5px] text-muted">Downloading doesn&apos;t reserve filament or record a print. Register it when you print it.</p>
        </>}
      </div>
      {confirmOpen && (
        <ExperimentalExportDialog g={g} analysis={analysis} estMg={estMg} spool={spool} printerName={printerName} fileName={fileName} warnings={decision.warnings}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => { download(); setSaved((n) => n + 1); setConfirmOpen(false); }} />
      )}
    </div>
  );
}

/**
 * Confirmation before an experimental (not physically validated) download: the print's key
 * facts, every warning, and an explicit acknowledgement that isn't a certification.
 */
function ExperimentalExportDialog({ g, analysis, estMg, spool, printerName, fileName, warnings, onCancel, onConfirm }: {
  g: GeneratedSlice; analysis: GcodeAnalysis | null; estMg: number | null; spool: StudioSpool | null; printerName: string; fileName: string; warnings: string[];
  onCancel: () => void; onConfirm: () => void;
}) {
  const [ack, setAck] = useState(false);
  const st = g.validation.stats;
  const s = g.settings;
  const lengthMm = analysis?.filamentLengthMm ?? g.result.engineReported.filamentLengthMm ?? null;
  const durationS = analysis?.durationS ?? g.result.engineReported.printTimeS ?? null;
  const size = g.plateSizeMm;
  const rows: [string, string, string][] = [
    ["Printer profile", printerName, "export-printer"],
    ["Material", `${s.materialType}${spool ? ` · ${spool.name}` : ""}`, "export-material"],
    ["Nozzle", `${s.nozzleTempFirstLayer} °C first layer, ${s.nozzleTemp} °C after (highest in file ${st.maxNozzleTemp} °C)`, "export-nozzle"],
    ["Bed", `${s.bedTempFirstLayer} °C first layer, ${s.bedTemp} °C after (highest in file ${st.maxBedTemp} °C)`, "export-bed"],
    ["Print time", durationS !== null ? fmtTime(durationS) : "—", "export-time"],
    ["Filament", [estMg !== null ? g1(estMg) : null, lengthMm !== null ? `${(lengthMm / 1000).toFixed(2)} m` : null].filter(Boolean).join(" · ") || "—", "export-filament"],
    ["Layers", String(analysis?.layerCount ?? st.layers), "export-layers"],
    ["Model size", size ? `${size.map((v) => v.toFixed(1)).join(" × ")} mm${g.names.length > 1 ? ` (${g.names.length} objects)` : ""}` : "—", "export-size"],
    ["Validation", `Not physically validated on the ${printerName} with ${s.materialType}`, "export-validation"],
  ];
  // A portal: the inspector panel's backdrop blur makes `fixed` relative to the panel, where
  // Studio's timeline would cover the dialog. On <body> it overlays the whole page.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="export-title" data-testid="export-dialog"
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <div className="max-h-[90vh] w-full max-w-md overflow-auto rounded-2xl border border-line bg-surface p-4 text-[12.5px] shadow-[var(--shadow)]">
        <h2 id="export-title" className="flex items-center gap-1.5 text-[15px] font-semibold"><FlaskConical size={16} className="text-warn" /> Download experimental G-code</h2>
        <p className="mt-1.5 text-warn" data-testid="export-warning-text">
          This G-code hasn&apos;t been physically validated on the {printerName}. Spoolroom&apos;s automatic checks passed, but they can&apos;t see your printer, its firmware or its condition.
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {rows.map(([k, val, id]) => (
            <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="num text-right" data-testid={id}>{val}</dd></div>
          ))}
        </dl>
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
    document.body,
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

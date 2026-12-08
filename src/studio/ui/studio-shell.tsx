"use client";

import { seamPoints } from "@/lib/gcode/seams";
import { FailureDetails } from "./failure-details";
import { useWakeLock } from "@/lib/use-wake-lock";
import { WORKSPACE_MODES } from "@/studio/scene/workspace";
import {
  ArrowLeft, Lock, ChevronRight, ChevronUp, ClipboardCheck, FolderOpen, Maximize2, Minimize2, PanelRightClose,
  PanelRightOpen, Printer, Route, Scan,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/components/ui/cn";
import { ensureContrast } from "@/lib/color";
import { MAX_LOCAL_ANALYSIS_BYTES } from "@/lib/env";
import { formatRemaining } from "@/lib/eta";
import { isGcodeFilename } from "@/lib/gcode";
import { STUDIO_ACCEPT, fileKind } from "@/lib/files/kind";
import { type PrinterProfile, SOVOL_SV06, checkBounds } from "@/lib/printers/profile";
import { ALL_FEATURES_MASK, maskWith } from "@/lib/toolpath/features";
import { PlaybackIndex, layerAtSeq, layerAtTime } from "@/lib/toolpath/playback";
import type { LayerInfo } from "@/lib/toolpath/types";
import { type DetailLevel, type DeviceBudget, deviceBudget } from "../budget";
import { THEMES } from "../engine/build-volume";
import type { NavTool, ViewPreset } from "../engine/camera";
import { type EngineStats, type PickInfo, StudioEngine, type ViewState, probeWebgl } from "../engine/engine";
import type { ColorMode, Quality } from "../engine/toolpath-renderer";
import { type LocalAnalysisResult, type StudioSession, studioSession } from "../session";
import { type LoadMetrics, useToolpath } from "../use-toolpath";
import { DiagnosticsPanel } from "./diagnostics";
import { usePrepare } from "../prepare/use-prepare";
import { HOUSEHOLD_STUDIO, type StudioCapabilities } from "../capabilities";
import { useSlicing } from "../slicing/use-slicing";
import { useCatalogPrinter } from "../slicing/catalog-printer";
import { PrinterSelector } from "../slicing/printer-selector";
import { PlateBar } from "../prepare/edit-tools";
import { BudgetPanel } from "./budget-panel";
import { useProject } from "../project/use-project";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";
import { GcodeInspector } from "./gcode-inspector";
import { BaselineBanner } from "../slicing/baseline-ui";
import { adhesionMargin } from "@/lib/slicing/contract";
import type { QualityPresetId } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { AnalysisStrip, Legend, LayerDetails, Performance, PickCard, PrintInfo, Section, type StudioSpool, Warnings } from "./inspector";
import { ViewControls, type ViewToggles } from "./view-controls";
import { type DetailChoice, HighDetailDialog, detailDecision } from "./high-detail";
import { COLOR_PALETTE, MAX_COLOR_CHANGES } from "@/lib/slicing/multi-material";
import { type ColorRail, LayerControls, type LayerMode, LayerRail, PlaybackBar, PlaybackControls, type PlaybackProps, type PlayMode, modeFor } from "./timeline";
import { useCommandPalette } from "../commands/palette";
import type { StudioProbe } from "../learn/probe";
import { useRegisterCommands, type Command } from "../commands/registry";

export type { StudioSpool };

export interface HistoricalJob {
  id: string;
  name: string;
  sha256: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  estimateMg: number;
  spoolId: string;
}

const COLOR_MODES: { v: ColorMode; label: string }[] = [
  { v: "material", label: "Material" },
  { v: "feature", label: "Features" },
  { v: "speed", label: "Speed" },
  { v: "layer", label: "Layers" },
  { v: "flow", label: "Extrusion" },
  { v: "height", label: "Layer height" },
];
/** v2.7.1: offered only for a plate's own slice with colour changes. */
const FILAMENT_MODE: { v: ColorMode; label: string } = { v: "filament", label: "Filament" };
/** v2.7.2: offered for a multi-material slice. */
const TOOL_MODE: { v: ColorMode; label: string } = { v: "tool", label: "By material" };
const SEQ_SPEEDS = [30, 150, 600, 3000, 15000];
const TIME_SPEEDS = [10, 60, 300, 1800];

/** Desktop layout from 1024 px; below that the mobile workspace (only one is rendered). */
const WIDE = "(min-width: 1024px)";
const subscribeWide = (cb: () => void) => {
  const m = matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useWide = () => useSyncExternalStore(subscribeWide, () => matchMedia(WIDE).matches, () => true);
/** From 1280 px the inspector starts open; on smaller laptops it starts collapsed so the canvas keeps its width. */
const ROOMY = "(min-width: 1280px)";
const subscribeRoomy = (cb: () => void) => {
  const m = matchMedia(ROOMY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useRoomy = () => useSyncExternalStore(subscribeRoomy, () => matchMedia(ROOMY).matches, () => true);

const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const isDark = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";

export function StudioShell({ printers, spools, defaultSpoolId, job, from, budgetOverride, diag = false, renderOff = false, initialMode = "preview", initialSlice = null, caps = HOUSEHOLD_STUDIO, onBusyChange, active = true, onStage, probe, headerExtra }: {
  printers: PrinterProfile[];
  /** Spoolroom Learn: receives this workspace's state after every render (lessons check it). */
  probe?: (p: StudioProbe) => void;
  /** Spoolroom Learn: the Learn entry point (or a lesson's controls) in the header. */
  headerExtra?: React.ReactNode;
  spools: StudioSpool[];
  defaultSpoolId: string | null;
  job: HistoricalJob | null;
  from: "analyze" | null;
  budgetOverride?: number;
  /** Diagnostics panel open on load (`?diag=1`); Alt+Shift+D toggles it anyway. */
  diag?: boolean;
  /** Benchmarks only (`?diag=1&render=off`): parse and upload without drawing. */
  renderOff?: boolean;
  /** `?mode=prepare` opens model preparation. */
  initialMode?: "prepare" | "preview";
  /** Print settings restored from a registered print (`?settingsFrom=<job>`). */
  initialSlice?: { name: string; quality: QualityPresetId; settings: PrintSettings } | null;
  /** Household or guest (src/studio/capabilities.ts). */
  caps?: StudioCapabilities;
  /** Whether the workspace holds a file or models (so leaving would close them). */
  onBusyChange?: (busy: boolean) => void;
  /** This workspace is the one on screen. A hidden one keeps all its state and stops rendering. */
  active?: boolean;
  /** Public Studio: its workflow stage, shown and switched by the page's navigation bar. */
  onStage?: (stage: { mode: "prepare" | "preview"; previewReady: boolean; plate: number } | null, setMode: ((m: "prepare" | "preview") => void) | null) => void;
}) {
  const router = useRouter();
  const wide = useWide();
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const engineRef = useRef<StudioEngine | null>(null);
  const index = useRef(new PlaybackIndex());
  const budgetRef = useRef<DeviceBudget | null>(null);
  const metricsRef = useRef<(() => LoadMetrics | null) | null>(null);
  /** What Preview is showing: the SHA-256 its worker computed over the displayed file. */
  const previewRef = useRef<{ sha256: string; bytes: number; fileName: string } | null>(null);
  const [budget, setBudget] = useState<DeviceBudget | null>(null);
  const [glError, setGlError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [early, setEarly] = useState<LocalAnalysisResult | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [printerId, setPrinterId] = useState(printers[0]?.id ?? "default");
  const [spoolId, setSpoolId] = useState<string | null>(defaultSpoolId);
  const [layers, setLayers] = useState<LayerInfo[]>([]);
  const [layerMode, setLayerMode] = useState<LayerMode>("all");
  const [sel, setSel] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [colorMode, setColorMode] = useState<ColorMode>("material");
  // The person's preference; Detailed by default. Above the device's recommended segment count
  // it needs their approval per file (detailDecision), otherwise lines are drawn.
  const [quality, setQuality] = useState<Quality>("detailed");
  const [detailChoice, setDetailChoice] = useState<DetailChoice<File> | null>(null);
  const [renderFailure, setRenderFailure] = useState(false);
  const [mask, setMask] = useState(ALL_FEATURES_MASK);
  const [toggles, setToggles] = useState<ViewToggles>({ grid: true, volume: true, travel: false, bounds: false, ortho: false, seams: false });
  // Orbit, pan and zoom are on the pointer (drag, right-drag, wheel); there are no tool buttons.
  const tool: NavTool = "orbit";
  const [pick, setPick] = useState<PickInfo | null>(null);
  const roomy = useRoomy();
  const [inspectorPref, setInspector] = useState<boolean | null>(null);
  const inspector = inspectorPref ?? roomy;
  const [sheet, setSheet] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [play, setPlay] = useState<{ mode: PlayMode; playing: boolean; speed: number }>({ mode: "off", playing: false, speed: 600 });
  const playVal = useRef(0);
  const layersRef = useRef<LayerInfo[]>([]);
  const layersTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playUi, setPlayUi] = useState(0);
  const [playNozzle, setPlayNozzle] = useState<[number, number, number] | null>(null);
  const [extent, setExtent] = useState({ total: 0, duration: 0 });
  const [dragOver, setDragOver] = useState(false);
  const [dark, setDark] = useState(false);
  const [diagOpen, setDiagOpen] = useState(diag);
  const [detail, setDetail] = useState<DetailLevel>("auto");
  const glRenderer = useRef<string | null>(null);
  const [autoFast, setAutoFast] = useState(false);
  const [mode, setMode] = useState<"prepare" | "preview">(initialMode);
  const [eng, setEng] = useState<StudioEngine | null>(null);

  // Public slicer: the printer comes from the catalog selector (the reviewed SV06 until one is chosen).
  const catalog = useCatalogPrinter(!!caps.printerCatalog);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const openSelector = () => {
    catalog.openIndex();
    setSelectorOpen(true);
  };
  const printer = (caps.printerCatalog ? catalog.plate : null) ?? printers.find((p) => p.id === printerId) ?? printers[0] ?? SOVOL_SV06;
  const spool = spools.find((s) => s.id === spoolId) ?? null;
  // Every way of opening files (pickers, drops) goes through routeFiles: models to Prepare, G-code to Preview.
  const routeRef = useRef<(files: File[]) => void>(() => {});
  const onFiles = useCallback((files: File[]) => routeRef.current(files), []);
  // Comparison (v2.4): switching between baseline and current keeps the camera and the height on screen.
  const keepViewRef = useRef<{ z: number | null } | null>(null);
  const compareOpenRef = useRef<(f: File) => void>(() => {});
  // Preflight (v2.4): a G-code check's location — its layer, and the point when known.
  const focusGcodeRef = useRef<(z: number | null, point: [number, number, number] | null) => void>(() => {});
  // Guided calibration (v2.3) is opened from Prepare and created by slicing (which knows the printer).
  const calRef = useRef<(() => void) | null>(null);
  const [calReady, setCalReady] = useState(false);
  const onCalibrate = useCallback(() => calRef.current?.(), []);
  const prep = usePrepare({ engine: eng, active: mode === "prepare" && active, printer, budget, color: spool?.colorHex ?? null, wide, dark, empty: file && caps.empty?.prepareNoModel ? caps.empty.prepareNoModel : caps.empty?.prepare, privacyNote: caps.privacyNote, onFiles, onCalibrate: calReady ? onCalibrate : undefined });
  const busy = !!file || prep.snap.meshes.length > 0;
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);
  useEffect(() => () => onStage?.(null, null), [onStage]);
  // A hidden workspace keeps its scene, plate and G-code but draws nothing.
  useEffect(() => eng?.setRenderingEnabled(active && !renderOff), [eng, active, renderOff]);
  // Test and diagnostics hooks: always the workspace on screen.
  useEffect(() => {
    if (!active || !eng) return;
    const w = window as unknown as { __spoolroomStudio?: unknown; __spoolroomPrepare?: unknown };
    const studio = { engine: eng, index: index.current, metrics: () => metricsRef.current?.() ?? null, preview: () => previewRef.current };
    w.__spoolroomStudio = studio;
    if (prep.store) w.__spoolroomPrepare = prep.store;
    return () => {
      if (w.__spoolroomStudio === studio) delete w.__spoolroomStudio;
      if (prep.store && w.__spoolroomPrepare === prep.store) delete w.__spoolroomPrepare;
    };
  }, [active, eng, prep.store]);
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const prepare = mode === "prepare";
  // Leaving Studio drops the in-memory workspace: ask first when it has unsaved models.
  useEffect(() => {
    if (!prep.dirty) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", f);
    return () => window.removeEventListener("beforeunload", f);
  }, [prep.dirty]);

  // ---- engine lifecycle (created once per mount; disposed on unmount) ------------------
  useEffect(() => {
    const probe = probeWebgl();
    glRenderer.current = probe.renderer;
    const b = deviceBudget(budgetOverride, "auto", probe.renderer);
    budgetRef.current = b;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- device signals exist only in the browser
    setBudget(b);
    const reason = probe.reason;
    const host = viewportRef.current;
    if (reason || !host) {
      setGlError(reason ?? "The 3D view couldn't start.");
      return;
    }
    // Each engine gets its own canvas: a disposed engine releases its WebGL context, and a
    // remount (React Strict Mode, route changes) must never inherit a lost context.
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 size-full touch-none select-none outline-none";
    canvas.setAttribute("aria-label", "3D toolpath preview. Drag to orbit, scroll or pinch to zoom, two fingers to pan.");
    canvas.dataset.testid = "studio-canvas";
    canvas.tabIndex = 0;
    host.prepend(canvas);
    let engine: StudioEngine;
    try {
      engine = new StudioEngine(canvas, {
        dark: isDark(), maxPixelRatio: b.maxPixelRatio, detailedBudget: b.detailedBudget,
        onContextLost: setLost, onPick: setPick, onRenderFailure: () => setRenderFailure(true),
        // Detailed was too slow on this device: the engine fell back to Fast.
        onQualityFallback: () => {
          setQuality("fast");
          setAutoFast(true);
        },
      });
    } catch {
      canvas.remove();
      setGlError("The 3D view couldn't start on this device.");
      return;
    }
    engineRef.current = engine;
    setEng(engine);
    if (renderOff) engine.setRenderingEnabled(false);
    setDark(isDark());
    const mo = new MutationObserver(() => {
      engine.setTheme(isDark());
      setDark(isDark());
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    // Only re-render when a shown number actually changed (idle Studio stays idle; a hidden one skips it).
    const statsTimer = setInterval(() => {
      if (!activeRef.current) return;
      const next = engine.stats();
      setStats((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 1000);
    return () => {
      clearInterval(statsTimer);
      mo.disconnect();
      engine.dispose();
      canvas.remove();
      engineRef.current = null;
      setEng(null);
    };
  }, [budgetOverride, renderOff]);

  const tp = useToolpath({
    onReset: () => {
      setExtent({ total: 0, duration: 0 });
      engineRef.current?.clearToolpath();
      index.current.clear();
      layersRef.current = [];
      setLayers([]);
      setPick(null);
      setLayerMode("all");
      playVal.current = 0;
      setPlay((p) => ({ ...p, mode: "off", playing: false }));
    },
    onChunk: (c) => {
      engineRef.current?.addChunk(c);
      index.current.add(c);
    },
    onLayers: (ls) => {
      engineRef.current?.setLayers(ls);
      // Batch React updates while streaming (the engine already has the data).
      layersRef.current = ls;
      if (!layersTimer.current) {
        layersTimer.current = setTimeout(() => {
          layersTimer.current = null;
          setLayers(layersRef.current);
        }, 300);
      }
    },
  });
  useEffect(() => {
    metricsRef.current = tp.getMetrics;
    previewRef.current = tp.result ? { sha256: tp.result.sha256, bytes: tp.result.bytes, fileName: tp.result.fileName } : null;
  }, [tp.getMetrics, tp.result]);
  // Diagnostics: Alt+Shift+D (e.code, so it works with any keyboard layout and on macOS Option).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      if (e.altKey && e.shiftKey && e.code === "KeyD") {
        e.preventDefault();
        setDiagOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const getEngine = useCallback(() => engineRef.current, []);
  // Screen stays on while a file loads or a print plays back.
  useWakeLock(tp.phase === "loading" || play.playing);

  // Flush the final layer table as soon as the pass completes.
  useEffect(() => {
    if (tp.phase !== "ready") return;
    if (layersTimer.current) clearTimeout(layersTimer.current);
    layersTimer.current = null;
    setLayers(layersRef.current);
    // Comparison switch: the same physical height, not the same layer number.
    const keep = keepViewRef.current;
    keepViewRef.current = null;
    if (keep?.z !== null && keep?.z !== undefined) {
      const i = layersRef.current.findIndex((l) => l.kind === "layer" && l.z >= keep.z! - 1e-3);
      if (i >= 0) { setLayerMode("upto"); setSel(i); }
    }
  }, [tp.phase]);
  useEffect(() => () => {
    if (layersTimer.current) clearTimeout(layersTimer.current);
  }, []);

  const analysis = tp.result?.analysis ?? early?.analysis ?? null;
  const summary = tp.result?.summary ?? null;

  const openFile = useCallback((f: File, fromSession?: LocalAnalysisResult | null) => {
    setOpenError(null);
    if (!isGcodeFilename(f.name)) return setOpenError("That's not a G-code file. Use .gcode, .gco or .gc.");
    if (f.size === 0) return setOpenError("That file is empty.");
    if (f.size > MAX_LOCAL_ANALYSIS_BYTES) return setOpenError("That file is over 1 GB — too big to open in a browser.");
    setFile(f);
    setEarly(fromSession ?? null);
    const b = budgetRef.current ?? deviceBudget(budgetOverride, "auto", glRenderer.current);
    tp.start(f, b.geometry, fromSession?.analysis.layerHeightMm);
  }, [tp, budgetOverride]);

  /**
   * The one importer: each file is recognised (extension, confirmed by its first bytes); models
   * go onto the plate in Prepare, G-code opens in Preview. The plate is never cleared by opening
   * G-code, and nothing is dropped silently: what wasn't opened is said in a notice.
   */
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const routeFiles = async (files: File[]) => {
    if (!files.length) return;
    const kinds = await Promise.all(files.map((f) => fileKind(f).catch(() => null)));
    const models = files.filter((_, i) => kinds[i] === "model");
    const gcodes = files.filter((_, i) => kinds[i] === "gcode");
    const other = files.filter((_, i) => kinds[i] === null);
    const notes: string[] = [];
    if (models.length && caps.modes.includes("prepare")) prep.importFiles(models);
    else if (models.length) notes.push(`3D models open in Studio's Prepare stage: ${models.map((f) => f.name).join(", ")} wasn't opened here.`);
    if (gcodes.length) {
      openFile(gcodes[0]);
      setMode("preview");
      if (gcodes.length > 1) notes.push(`One G-code file is previewed at a time: opened ${gcodes[0].name}, not ${gcodes.slice(1).map((f) => f.name).join(", ")}.`);
      if (models.length && caps.modes.includes("prepare")) notes.push(`${models.length} model${models.length === 1 ? " was" : "s were"} added to the plate in Prepare.`);
    } else if (models.length && caps.modes.includes("prepare")) setMode("prepare");
    if (other.length) notes.push(`Unsupported file format. Not opened: ${other.map((f) => f.name).join(", ")} — Studio opens STL, OBJ and 3MF models and G-code.`);
    setImportNotice(notes.length ? notes.join(" ") : null);
  };
  useEffect(() => {
    routeRef.current = (fs) => void routeFiles(fs);
  });
  useEffect(() => {
    if (!importNotice) return;
    const t = setTimeout(() => setImportNotice(null), 9000);
    return () => clearTimeout(t);
  }, [importNotice]);

  /** Explicit preview detail: recomputes the budget and reloads the open file with it. */
  const changeDetail = (level: DetailLevel) => {
    const b = deviceBudget(budgetOverride, level, glRenderer.current);
    budgetRef.current = b;
    setBudget(b);
    setDetail(level);
    engineRef.current?.setDetailedBudget(b.detailedBudget);
    if (file) openFile(file, tp.result ? { analysis: tp.result.analysis, sha256: tp.result.sha256, bytes: tp.result.bytes, ms: tp.result.ms, thumbnail: tp.result.thumbnail, fileName: tp.result.fileName } : early);
  };

  // A file handed over from Analyze (in memory, this tab only). Taken, not just read, so
  // nothing keeps the File alive once Studio is closed.
  useEffect(() => {
    const s = caps.household ? studioSession.take() : null;
    if (s && !file) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the in-memory hand-off is read once on mount
      if (s.spoolId) setSpoolId(s.spoolId);
      openFile(s.file, s.result);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  // ---- push state into the engine ----------------------------------------------------
  useEffect(() => engineRef.current?.setPrinter(printer), [printer]);
  useEffect(() => {
    if (spool) engineRef.current?.setFilament(spool.diameterMm);
  }, [spool]);

  const last = Math.max(0, layers.length - 1);
  // Layer-height view (v2.4): the thinnest and thickest printed layer.
  const layerHeights = useMemo(() => {
    const hs = layers.filter((l) => l.kind === "layer" && l.height > 0).map((l) => l.height);
    return hs.length ? { min: Math.min(...hs), max: Math.max(...hs) } : null;
  }, [layers]);
  // Preflight in Preview: show the layer (and everything below it) and mark the point.
  useEffect(() => {
    focusGcodeRef.current = (z, point) => {
      const e = engineRef.current;
      if (z !== null && layers.length) {
        const i = layers.findIndex((l) => l.kind === "layer" && l.z >= z - 1e-3);
        if (i >= 0) { setLayerMode("upto"); setSel(i); }
      }
      if (point) {
        const r = 6;
        e?.setFocus({ points: [point], box: { min: [point[0] - r, point[1] - r, point[2] - 0.5], max: [point[0] + r, point[1] + r, point[2] + 0.5] } });
      } else e?.setFocus(null);
    };
  }, [layers]);
  // Leaving Preview or loading another file clears the marker.
  useEffect(() => { engineRef.current?.setFocus(null); }, [mode, file]);
  const [layerMin, layerMax] = layerMode === "all" ? [0, 1e9] : layerMode === "upto" ? [0, sel] : layerMode === "single" ? [sel, sel] : range;
  const view: Partial<ViewState> = useMemo(() => ({
    // Guests have no spool: a neutral filament colour, never the interface's accent.
    colorMode, materialColor: spool?.colorHex ?? "#cfc6b4", featureMask: mask, layerMin, layerMax,
    showTravel: toggles.travel, showGrid: toggles.grid, showVolume: toggles.volume, showBounds: toggles.bounds,
    quality, dimBelow: layerMode === "upto" || layerMode === "range", ortho: toggles.ortho,
  }), [colorMode, spool?.colorHex, mask, layerMin, layerMax, toggles, quality, layerMode]);
  useEffect(() => engineRef.current?.setView(view), [view]);
  useEffect(() => engineRef.current?.setTool(tool), [tool]);

  // When the pass finishes: bounds, colour ranges, frame the model.
  useEffect(() => {
    const e = engineRef.current;
    if (!e || !tp.result) return;
    const s = tp.result.summary;
    e.setModelBounds(s.bounds.model ?? s.bounds.startup);
    const lh = tp.result.analysis.layerHeightMm ?? medianHeight(layers);
    e.setRanges({ min: s.speed.p05, max: s.speed.p95 }, { min: s.flow.p05, max: s.flow.p95 }, lh);
    if (!keepViewRef.current) e.frame("iso");
    setExtent({ total: index.current.total, duration: index.current.duration });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per finished file
  }, [tp.result]);

  const issues = useMemo(() => (summary ? checkBounds(printer, summary.bounds) : []), [summary, printer]);
  const timeScale = analysis?.durationS && summary?.timeS ? analysis.durationS / summary.timeS : 1;

  // ---- playback ------------------------------------------------------------------------
  const playMax = play.mode === "time" ? extent.duration : Math.max(0, extent.total - 1);
  const nozzleRef = useRef<[number, number, number] | null>(null);
  const applyPlay = useCallback((mode: PlayMode, v: number) => {
    const e = engineRef.current;
    if (!e) return;
    if (mode === "off") {
      nozzleRef.current = null;
      return e.setPlayback(0, 0, null);
    }
    const noz = mode === "seq" ? index.current.nozzleAtSeq(v) : index.current.nozzleAtTime(v);
    nozzleRef.current = noz;
    e.setPlayback(mode === "seq" ? 1 : 2, v, noz);
  }, []);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    if (!play.playing || play.mode === "off") {
      e.setPlayLoop(null);
      return;
    }
    const max = play.mode === "time" ? index.current.duration : index.current.total - 1;
    const rate = play.speed;
    e.setPlayLoop((dt) => {
      playVal.current = Math.min(max, playVal.current + (rate * dt) / 1000);
      applyPlay(play.mode, playVal.current);
      if (playVal.current >= max) setPlay((p) => ({ ...p, playing: false }));
    });
    const ui = setInterval(() => {
      setPlayUi(playVal.current);
      setPlayNozzle(nozzleRef.current);
    }, 100);
    return () => {
      clearInterval(ui);
      e.setPlayLoop(null);
    };
  }, [play.playing, play.mode, play.speed, applyPlay]);

  const setPlayMode = (mode: PlayMode) => {
    const speed = mode === "time" ? 300 : 600;
    playVal.current = 0;
    setPlayUi(0);
    setPlay({ mode, playing: false, speed });
    if (mode !== "off") setLayerMode("all");
    applyPlay(mode, 0);
    setPlayNozzle(nozzleRef.current);
  };
  const seek = (v: number) => {
    playVal.current = v;
    setPlayUi(v);
    applyPlay(play.mode, v);
    setPlayNozzle(nozzleRef.current);
  };
  const stepLayer = (dir: -1 | 1) => {
    const cur = play.mode === "time" ? layerAtTime(layers, playVal.current) : layerAtSeq(layers, playVal.current);
    if (!cur) return;
    const next = layers[Math.max(0, Math.min(last, cur.index + dir))];
    if (!next) return;
    seek(play.mode === "time" ? (dir > 0 ? next.t1 : next.t0) : Math.max(0, (dir > 0 ? next.seqEnd : next.seqStart) - 1));
  };
  const playLayer = play.mode === "off" ? null : play.mode === "time" ? layerAtTime(layers, playUi) : layerAtSeq(layers, playUi);

  // ---- layer controls --------------------------------------------------------------------
  const onLayerMode = (m: LayerMode) => {
    if (play.mode !== "off") setPlayMode("off");
    setLayerMode(m);
    if (m !== "all" && layerMode === "all") setSel(last);
    if (m === "range") setRange([0, last]);
  };
  const activeLayer = layers[layerMode === "range" ? range[1] : layerMode === "all" ? last : sel] ?? null;
  // v2.6: seam positions of the open G-code, up to the shown layer (read only while the toggle is on).
  const [seamPts, setSeamPts] = useState<{ file: File; pts: Float32Array } | null>(null);
  useEffect(() => {
    if (!toggles.seams || !file || seamPts?.file === file) return;
    let live = true;
    void file.text().then((t) => { if (live) setSeamPts({ file, pts: seamPoints(t) }); });
    return () => { live = false; };
  }, [toggles.seams, file, seamPts]);
  const seamMaxZ = activeLayer?.z ?? Infinity;
  useEffect(() => {
    eng?.setSeams(toggles.seams && mode === "preview" && seamPts && seamPts.file === file ? seamPts.pts : null, seamMaxZ);
  }, [eng, toggles.seams, mode, seamPts, file, seamMaxZ]);

  useEffect(() => {
    compareOpenRef.current = (f) => {
      keepViewRef.current = { z: layerMode === "all" ? null : activeLayer?.z ?? null };
      openFile(f);
      setMode("preview");
    };
  }, [layerMode, activeLayer, openFile]);

  // ---- actions -------------------------------------------------------------------------
  const camera = (p: ViewPreset | "fit" | "reset") => {
    if (prepare && p === "fit") return prep.fitView();
    const e = engineRef.current;
    if (!e) return;
    if (p === "fit") e.frame("iso", "model");
    else if (p === "reset") e.frame("iso", summary ? "model" : "bed");
    else e.frame(p, summary ? "model" : "bed");
  };
  const toggleFullscreen = async () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      setImmersive(false);
    } else if (el.requestFullscreen) {
      await el.requestFullscreen().catch(() => setImmersive((v) => !v));
      setImmersive(true);
    } else setImmersive((v) => !v);
  };
  useEffect(() => {
    const f = () => {
      if (!document.fullscreenElement) setImmersive(false);
    };
    document.addEventListener("fullscreenchange", f);
    return () => document.removeEventListener("fullscreenchange", f);
  }, []);

  // Leaving with the browser's Back button to Analyze keeps the hand-off (like the Back
  // link); leaving anywhere else drops it. (On unmount the URL is already the destination.)
  const handoff = useRef<{ file: File | null; spoolId: string | null; result: LocalAnalysisResult | null }>({ file: null, spoolId: null, result: null });
  useEffect(() => {
    const r = tp.result;
    handoff.current = { file, spoolId, result: r ? { analysis: r.analysis, sha256: r.sha256, bytes: r.bytes, ms: r.ms, thumbnail: r.thumbnail, fileName: r.fileName } : early };
  }, [file, spoolId, tp.result, early]);
  useEffect(() => () => {
    const h = handoff.current;
    if (caps.household && from === "analyze" && h.file && window.location.pathname.startsWith("/register") && !studioSession.get()) {
      studioSession.set({ file: h.file, spoolId: h.spoolId, result: h.result });
    }
  }, [from, caps.household]);

  const register = (status?: "queued" | "completed", sliceConfig?: StudioSession["sliceConfig"]) => {
    if (!file || !tp.result) return;
    const r = tp.result;
    studioSession.set({
      file,
      spoolId,
      result: { analysis: r.analysis, sha256: r.sha256, bytes: r.bytes, ms: r.ms, thumbnail: r.thumbnail, fileName: r.fileName },
      status,
      sliceConfig,
    });
    router.push("/register?from=studio");
  };

  // Print configuration + local slicing (Prepare). Generated G-code opens in Preview, from memory.
  const slicing = useSlicing({
    store: prep.store, snap: prep.snap, printer, spool, spools, setSpoolId, budget, active: prepare && active, initialSlice,
    catalog: catalog.selection, wide, onAddModel: prep.openImport, onFocusGcode: (z, point) => focusGcodeRef.current(z, point),
    onCompareOpen: (f) => compareOpenRef.current(f),
    machine: caps.printerCatalog
      ? { catalog: { index: catalog.index, recent: catalog.prefs.recent, siblings: catalog.siblings, currentId: catalog.currentId, choose: catalog.choose, snapshot: catalog.snapshot, restore: catalog.restore, openIndex: catalog.openIndex, openSelector } }
      : { household: { printers, id: printerId, choose: setPrinterId } },
    previewFile: file, previewAnalysis: tp.result?.analysis ?? null, previewSummary: tp.result?.summary ?? null,
    onGenerated: (f) => {
      openFile(f);
      // A new slice opens coloured by feature: walls, infill, supports and adhesion at a glance.
      setColorMode("feature");
      setMode("preview");
    },
    onBackToPrepare: () => setMode("prepare"),
    onRegister: caps.household ? (status, sliceConfig) => {
      if (prep.dirty && !window.confirm("Registering opens Analyze and closes Studio. The models on the plate aren't saved anywhere. Continue?")) return;
      register(status, sliceConfig);
    } : undefined,
  });
  // Projects (v2.5): save, open, library, autosave, recipes.
  const project = useProject({
    store: prep.store, snap: prep.snap, slicing: slicing.project, recipes: slicing.recipes, support: ORCA_SETTINGS_SUPPORT,
    notify: (text) => prep.store?.notify("info", text),
    onOpened: () => { setMode("prepare"); setTimeout(() => prep.fitView(), 50); },
    active,
  });
  // Command palette (Experience & Learn): Studio-level commands; Prepare, slicing and Learn add theirs.
  const palette = useCommandPalette(active);
  const shellCommands: Command[] = [
    { id: "open-files", title: "Open files…", group: "Project", keywords: "import model stl 3mf obj gcode", run: () => fileInput.current?.click() },
    ...(caps.modes.length > 1 ? [
      { id: "mode-prepare", title: "Go to Prepare", group: "Studio" as const, keywords: "workspace", unavailable: prepare ? "Already in Prepare." : null, run: () => setMode("prepare") },
      { id: "mode-preview", title: "Go to Preview", group: "Studio" as const, keywords: "workspace layers gcode", unavailable: !prepare ? "Already in Preview." : file ? null : "Nothing to preview yet: slice a plate or open a G-code file.", run: () => setMode("preview") },
    ] : []),
    { id: "view-fit", title: "Fit to view", group: "View", keywords: "camera zoom", run: () => camera("fit") },
    { id: "view-top", title: "Top view", group: "View", keywords: "camera", run: () => camera("top") },
    { id: "view-front", title: "Front view", group: "View", keywords: "camera", run: () => camera("front") },
    { id: "view-right", title: "Side view", group: "View", keywords: "camera", run: () => camera("right") },
    { id: "view-iso", title: "Perspective view", group: "View", keywords: "camera", run: () => camera("iso") },
    ...(!prepare ? COLOR_MODES.map((m): Command => ({ id: `color-${m.v}`, title: `Colour toolpaths by ${m.label.toLowerCase()}`, group: "View", keywords: "preview legend", unavailable: summary ? null : "Open a G-code file or slice a plate first.", run: () => setColorMode(m.v) })) : []),
    { id: "diagnostics", title: "Diagnostics", group: "Studio", shortcut: "alt+shift+d", keywords: "debug report", run: () => setDiagOpen((o) => !o) },
  ];
  useRegisterCommands("shell", shellCommands, active);
  // Spoolroom Learn: the state lessons check (read-only; lessons act through Studio itself).
  useEffect(() => {
    if (!probe) return;
    probe({
      mode, tool: prep.tool, painting: prep.painting, store: prep.store, snap: prep.snap, settings: slicing.settings, printerId: slicing.inspectProfile?.id ?? null,
      generated: slicing.generated ? { validationOk: !slicing.generated.validation.checks.some((c) => c.status === "fail"), materials: slicing.generated.materials?.slots.length ?? 1 } : null,
      outdated: slicing.outdated, showingGenerated: slicing.showingGenerated, colorMode, layerCount: layers.filter((l) => l.kind === "layer").length, layerTop: range[1], layerMode,
      labRows: slicing.lab.doneRows, labParam: slicing.lab.param, hasBaseline: !!slicing.baseline.baseline,
    });
  });

  const calAvailable = slicing.calibration.available, calOpen = slicing.calibration.open;
  useEffect(() => {
    calRef.current = calAvailable ? calOpen : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the slicing hook's readiness for Prepare (created before it)
    setCalReady(calAvailable);
  }, [calAvailable, calOpen]);
  // v2.6: inherited values and layer limits for per-object settings and layer heights.
  // Settings objects are rebuilt on render: compare by value so this can't loop.
  const layerLimits = slicing.inspectProfile?.layerHeight;
  // v2.7.1: filament changes by height on the layer rail, while Preview shows this plate's slice.
  const cc = slicing.colorChanges;
  const colorRail: ColorRail | undefined = cc && cc.onPlateSlice ? (() => {
    const start = cc.colors?.start ?? COLOR_PALETTE[0];
    const changes = cc.colors?.changes ?? [];
    const put = (next: typeof changes, s = start, label?: string) => cc.set(next.length ? { ...cc.colors, start: s, changes: next } : undefined, label);
    return {
      start, changes, command: cc.capability.command ?? "pause",
      canAdd: cc.capability.mode === "manual" && changes.length < MAX_COLOR_CHANGES,
      add: (z) => put([...changes, { z, color: COLOR_PALETTE.find((c) => c !== start && !changes.some((x) => x.color === c)) ?? COLOR_PALETTE[(changes.length + 1) % COLOR_PALETTE.length] }], start, "Add filament change"),
      update: (i, patch) => put(changes.map((c, k) => (k === i ? { ...c, ...patch } : c)), start, patch.z !== undefined ? "Move filament change" : "Edit filament change"),
      remove: (i) => put(changes.filter((_, k) => k !== i), start, "Remove filament change"),
      setStart: (c) => cc.colors && put(changes, c, "First filament colour"),
    };
  })() : undefined;
  const filamentLegend = colorRail?.changes.length ? { start: colorRail.start, changes: colorRail.changes, command: colorRail.command } : null;
  const filamentKey = filamentLegend ? JSON.stringify([filamentLegend.start, filamentLegend.changes.map((c) => [c.z, c.color])]) : "";
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    if (!filamentLegend || colorMode !== "filament") { e.setFilamentColors(null); return; }
    // Each layer is printed with the filament loaded at its height (a change applies from its layer up).
    e.setFilamentColors(layers.map((l) => [...filamentLegend.changes].reverse().find((c) => l.z >= c.z - 1e-3)?.color ?? filamentLegend.start));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filamentKey stands for filamentLegend
  }, [filamentKey, colorMode, layers]);
  const hasFilamentView = !!filamentLegend;
  // v2.7.2: the shown slice's materials (only its own G-code: tool numbers mean its slots).
  const toolLegend = slicing.showingGenerated ? slicing.generated?.materials ?? null : null;
  const toolKey = toolLegend ? toolLegend.slots.map((x) => x.color).join(",") : "";
  useEffect(() => { if (toolKey) engineRef.current?.setToolColors(toolKey.split(",")); }, [toolKey]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leaving a mode that no longer exists
    if ((colorMode === "filament" && !hasFilamentView) || (colorMode === "tool" && !toolKey)) setColorMode("material");
  }, [colorMode, hasFilamentView, toolKey]);
  const colorModes = [...COLOR_MODES, ...(colorRail?.changes.length ? [FILAMENT_MODE] : []), ...(toolKey ? [TOOL_MODE] : [])];
  const setModelCtx = prep.setModelCtx;
  const modelCtxKey = slicing.settings && layerLimits ? JSON.stringify([slicing.settings, layerLimits.min, layerLimits.max]) : "";
  useEffect(() => {
    setModelCtx((prev) => {
      if (!modelCtxKey) return null;
      if (prev && JSON.stringify([prev.settings, prev.layerMin, prev.layerMax]) === modelCtxKey) return prev;
      const [settings, layerMin, layerMax] = JSON.parse(modelCtxKey) as [PrintSettings, number, number];
      return { settings, layerMin, layerMax };
    });
  }, [setModelCtx, modelCtxKey]);
  // Preview shows the active plate's own slice (v2.0: each plate keeps its result).
  const activeResult = slicing.plates.resultFor(prep.snap.state.activePlate);
  const hasResult = !!slicing.generated;
  useEffect(() => {
    if (!onStage) return;
    onStage(active ? { mode, previewReady: !!file || hasResult, plate: prep.snap.meshes.length } : null, active ? setMode : null);
  }, [onStage, active, mode, file, hasResult, prep.snap.meshes.length]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening the plate's file is the purpose
    if (mode === "preview" && activeResult && file !== activeResult.file && slicing.generated === activeResult) openFile(activeResult.file);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the plate or mode changes
  }, [mode, prep.snap.state.activePlate]);

  // Prepare's printability feedback reads the print settings and links to their sections.
  const openPanelRef = useRef(slicing.openPanel);
  useEffect(() => { openPanelRef.current = slicing.openPanel; });
  const { setHints } = prep;
  const ps = slicing.settings;
  const margin = adhesionMargin(ps);
  useEffect(() => setHints({
    supports: ps.supportEnabled, adhesion: ps.adhesion, supportThreshold: ps.supportThreshold, edgeMargin: margin,
    openSettings: (section) => openPanelRef.current(section),
  }), [setHints, ps.supportEnabled, ps.adhesion, ps.supportThreshold, margin]);

  // Desktop: print settings live in the toolbar capsule and its panel; the inspector holds the
  // plate (objects, transform, display) plus printer and slicing status. The phone/tablet sheet
  // keeps a Plate / Print settings switch.
  const [prepTab, setPrepTab] = useState<"plate" | "print">(initialSlice ? "print" : "plate");
  const prepInspector = wide ? (
    <>
      {prep.inspector}
      {slicing.plateSection}
    </>
  ) : (
    <>
      <div className="flex gap-0.5 border-b border-line px-3 py-2" role="tablist" aria-label="Prepare panels">
        {([["plate", "Plate"], ["print", "Print settings"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={prepTab === id} onClick={() => setPrepTab(id)} data-testid={`prep-tab-${id}`}
            className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium", prepTab === id ? "bg-ink text-bg" : "text-muted hover:text-ink")}>{label}</button>
        ))}
      </div>
      {prepTab === "plate" ? prep.inspector : <>{slicing.mobileSettings}{slicing.plateSection}</>}
    </>
  );
  const back = () => {
    // Keep the file and finished analysis for Analyze so nothing has to be re-read.
    if (from === "analyze" && file) {
      studioSession.set({
        file, spoolId,
        result: tp.result ? { analysis: tp.result.analysis, sha256: tp.result.sha256, bytes: tp.result.bytes, ms: tp.result.ms, thumbnail: tp.result.thumbnail, fileName: tp.result.fileName } : early,
      });
    } else studioSession.clear();
  };

  const match = job && tp.result ? (job.sha256 && job.sha256 === tp.result.sha256 ? "same" : "different") : null;
  const loading = tp.phase === "loading";
  const pct = tp.progress.total ? Math.min(100, (tp.progress.bytes / tp.progress.total) * 100) : 0;
  const drawnSegments = stats?.extrudeSegments ?? summary?.extrudeSegments ?? 0;
  const detailThreshold = budget?.detailedBudget ?? Number.POSITIVE_INFINITY;
  const detail3d = prepare ? "fast" : detailDecision({ quality, segments: drawnSegments, threshold: detailThreshold, key: file, choice: detailChoice, ready: tp.phase === "ready" });
  const effectiveQuality: Quality = detail3d === "detailed" ? "detailed" : "fast";
  const approvedOver = detail3d === "detailed" && drawnSegments > detailThreshold;
  useEffect(() => engineRef.current?.setDetailOverride(approvedOver), [approvedOver, eng]);
  /** Quality chosen in the View menu: asking for Detailed again re-opens the question for this file. */
  const chooseQuality = (q: Quality) => {
    if (q === "detailed" && detailChoice && !detailChoice.approved) setDetailChoice(null);
    setQuality(q);
    setAutoFast(false);
  };

  // The configuration capsule: in Prepare, and in Preview while it shows the generated G-code.
  // Opened G-code (not a slice of the plate) gets its own statistics strip in the public Studio.
  const showingOpened = !prepare && !!file && !slicing.showingGenerated && !!caps.printerCatalog;
  const showCapsule = wide && (prepare || slicing.showingGenerated || showingOpened);

  // ---- render --------------------------------------------------------------------------
  const iconBtn = (active = false) =>
    cn("flex size-9 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent", active && "bg-ink text-bg hover:bg-ink hover:text-bg");

  // An empty public plate has nothing to inspect: the viewport's import prompt is the only thing shown.
  const showInspector = caps.household || (prepare ? prep.snap.meshes.length > 0 : !!file);
  const inspectorBody = (
    <>
      {slicing.resultPanel}
      {layers.length > 0 && (
        <Section title="Current layer">
          <LayerDetails layer={activeLayer} total={summary?.layers ?? layers.filter((l) => l.kind === "layer").length} />
        </Section>
      )}
      {file && analysis && !slicing.showingGenerated && !slicing.baseline.viewing && !slicing.lab.banner && (
        <Section title="G-code inspector">
          <GcodeInspector file={file} analysis={analysis} summary={summary} printer={slicing.inspectProfile} />
        </Section>
      )}
      {summary && (
        <Section title="Material and cost">
          <BudgetPanel summary={summary} totalMm={analysis?.filamentLengthMm ?? null}
            diameterMm={slicing.showingGenerated && slicing.generated ? slicing.generated.settings.filamentDiameter : spool?.diameterMm ?? 1.75}
            density={slicing.showingGenerated && slicing.generated ? slicing.generated.settings.density : spool?.density ?? 1.24}
            spool={spool} plates={slicing.showingGenerated ? slicing.plateTotals : []}
            colorUse={slicing.showingGenerated ? slicing.generated?.colorUse : undefined}
            materials={slicing.showingGenerated ? slicing.generated?.materials : undefined} />
        </Section>
      )}
      {summary && !wide && (
        <Section title={colorMode === "feature" ? "Features" : colorMode === "material" ? "Visible features" : "Legend"}>
          <Legend mode={colorMode} summary={summary} mask={mask} analysis={analysis} heights={layerHeights} filament={filamentLegend} tools={toolLegend} onToggle={(id) => setMask((m) => maskWith(m, id, ((m >> id) & 1) === 0))} onSetMask={setMask} />
          {colorMode === "material" && spool && ensureContrast(spool.colorHex, THEMES[dark ? "dark" : "light"].background).adjusted && (
            <p className="mt-2 text-[11.5px] text-muted">{spool.name} is drawn slightly {dark ? "lighter" : "darker"} than its real colour so it stands out against the canvas.</p>
          )}
        </Section>
      )}
      {(summary || issues.length > 0) && (
        <Section title="Warnings">
          <Warnings issues={issues} summary={summary} analysis={analysis} />
        </Section>
      )}
      {/* A generated slice's time, filament and layers are in the toolbar's result strip. */}
      {!(wide && slicing.showingGenerated) && <Section title="Print">
        <PrintInfo analysis={analysis} summary={summary} spool={spool} printer={printer} />
      </Section>}
      {job && (
        <Section title="Print record">
          <p className="text-[13px]"><span className="font-medium">{job.name}</span></p>
          {!file && <p className="mt-1 text-[12.5px] text-muted">Spoolroom doesn&apos;t keep G-code. Open the original file{job.fileName ? <> (<span className="font-mono text-[12px]">{job.fileName}</span>)</> : null} from this device to see it in 3D.</p>}
          {match === "same" && <p className="mt-1.5 text-[12.5px] font-medium text-ok" data-testid="history-match">This is the original file of this print (same SHA-256).</p>}
          {match === "different" && <p className="mt-1.5 text-[12.5px] font-medium text-warn" data-testid="history-match">This isn&apos;t the file recorded for this print — it may be a different version or settings. The print record is unchanged.</p>}
        </Section>
      )}
      {stats && budget && file && (
        <details className="border-b border-line px-4 py-3 text-[12.5px]" data-testid="preview-details">
          <summary className="cursor-pointer text-ink-2">Details <span className="text-muted">· performance</span></summary>
          <div className="mt-2">
          <Performance stats={stats} basis={budget.basis} firstMs={tp.firstGeometryMs} parseMs={tp.result?.ms ?? null} summary={summary} />
          <label className="mt-2 flex items-center justify-between gap-3 text-[12.5px]">
            <span className="text-muted">Preview detail</span>
            <select value={detail} onChange={(e) => changeDetail(e.target.value as DetailLevel)} className="h-8 rounded-lg border border-line bg-surface px-2" data-testid="detail-level">
              <option value="auto">Auto (recommended)</option>
              <option value="lower">Lower — lighter on this device</option>
              <option value="higher">Higher — more layers, more memory</option>
              <option value="full">Full — every layer (approved)</option>
            </select>
          </label>
          </div>
        </details>
      )}
    </>
  );

  const playbackProps: PlaybackProps = {
    mode: play.mode, playing: play.playing, value: playUi, max: playMax, speed: play.speed,
    speeds: play.mode === "time" ? TIME_SPEEDS : SEQ_SPEEDS, timeScale, layer: playLayer, nozzle: play.mode === "off" ? null : playNozzle,
    canTime: !!summary, disabled: !summary,
    onMode: setPlayMode,
    onToggle: () => {
      if (play.mode === "off") setPlayMode("seq");
      if (playVal.current >= playMax) seek(0);
      setPlay((p) => ({ ...p, mode: p.mode === "off" ? "seq" : p.mode, playing: !p.playing }));
    },
    onRestart: () => seek(0),
    onStep: stepLayer,
    onSeek: seek,
    onSpeed: (s) => setPlay((p) => ({ ...p, speed: s })),
  };
  // Phones and tablets keep the full controls in the bottom sheet.
  const timeline = (compact: boolean) => (
    <div className={cn("grid gap-4", compact ? "grid-cols-1" : "grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]")}>
      <LayerControls layers={layers} mode={layerMode} sel={sel} range={range} onMode={onLayerMode} onSel={setSel} onRange={setRange} compact={compact} />
      <PlaybackControls {...playbackProps} />
    </div>
  );
  // Desktop: the rail's two thumbs decide the mode (all / up to / one layer / range).
  const onThumbs = (lo: number, hi: number) => {
    if (play.mode !== "off") setPlayMode("off");
    const m = modeFor(lo, hi, last);
    setLayerMode(m.mode);
    setSel(m.sel);
    setRange(m.range);
  };
  // Elapsed time is shown only when the per-layer times are calibrated to the file's own total.
  const elapsedAt = analysis?.durationS && summary?.timeS ? (i: number) => (layers[i]?.t1 ?? 0) * timeScale : null;

  return (
    <div ref={rootRef} className={cn("flex flex-col overflow-hidden overscroll-none bg-bg text-ink", caps.embedded ? "relative h-full" : "fixed inset-0")} data-testid="studio" data-phase={tp.phase} data-mode={mode} data-context={caps.household ? "household" : "guest"}>
      {/* Top toolbar */}
      <header className={cn("relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:px-3", immersive && "hidden")} style={{ height: "calc(3rem + env(safe-area-inset-top))" }}>
        {caps.household && <>
        <Link href={from === "analyze" ? "/register" : "/dashboard"} aria-label={from === "analyze" ? "Back to Analyze" : "Back to Spoolroom"} onClick={(e) => {
          if (prep.dirty && !window.confirm("Leave Studio? The models on the plate aren't saved anywhere and will be closed.")) {
            e.preventDefault();
            return;
          }
          back();
        }} className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
          <ArrowLeft size={16} /> <span className="hidden min-[640px]:inline min-[1024px]:hidden min-[1440px]:inline">{from === "analyze" ? "Analyze" : "Spoolroom"}</span>
        </Link>
        <div className="mx-1 hidden h-5 w-px bg-line sm:block" />
        </>}
        {!caps.practice && project.control}
        {headerExtra}
        {/* The public Studio's stages are in the page's navigation bar (PublicNav). */}
        {caps.modes.length > 1 && !caps.printerCatalog && <div className="flex items-center gap-0.5 rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Studio mode">
          {caps.printerCatalog ? (["prepare", "preview"] as const).map((id, i) => {
            const ready = id === "prepare" || !!slicing.generated;
            return (
              <span key={id} className="flex items-center">
                {i > 0 && <ChevronRight size={13} className="mx-0.5 text-faint" aria-hidden />}
                <button type="button" role="tab" aria-selected={mode === id} aria-label={id === "prepare" ? "Prepare" : "Preview"} disabled={!ready} onClick={() => setMode(id)}
                  title={ready ? undefined : "Slice the plate to preview its G-code"}
                  className={cn("flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium sm:px-2.5 disabled:cursor-not-allowed disabled:text-faint", mode === id ? "bg-surface shadow-sm" : "text-muted hover:text-ink")}>
                  <span className="num text-[11px] text-muted">{i + 1}</span>{id === "prepare" ? "Prepare" : "Preview"}
                </button>
              </span>
            );
          }) : WORKSPACE_MODES.filter((m) => caps.household || caps.modes.includes(m.id as "prepare" | "preview")).map((m) => m.available
            ? <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} title={m.note} onClick={() => setMode(m.id as "prepare" | "preview")}
                className={cn("rounded-md px-2 py-1 text-[12px] font-medium sm:px-2.5", mode === m.id ? "bg-surface shadow-sm" : "text-muted hover:text-ink")}>{m.label}</button>
            : <span key={m.id} role="tab" aria-selected="false" aria-disabled="true" title={m.note} className="hidden cursor-not-allowed rounded-md px-2.5 py-1 text-[12px] text-faint min-[1440px]:inline">{m.label}</span>)}
        </div>}
        {/* The plate name gives way first (prototype: shown from 1560 px in Prepare). */}
        <p className={cn("min-w-0 truncate px-1 font-mono text-[12px] text-muted", showCapsule ? "hidden shrink min-[1560px]:block min-[1560px]:max-w-[14rem]" : "flex-1")} title={prepare ? undefined : file?.name}>{prepare ? (prep.snap.meshes.length ? `Plate · ${prep.snap.meshes.length} object${prep.snap.meshes.length === 1 ? "" : "s"}` : "New plate") : file ? file.name : caps.household ? "Studio" : ""}</p>
        {/* A size container: the capsule's labels give way to the room it actually has (household
            toolbars carry more items than the public one). */}
        {showCapsule && <div className="@container flex min-w-0 flex-1 justify-center">{prepare ? slicing.configControl(false) : slicing.showingGenerated ? slicing.resultStrip
          : <AnalysisStrip analysis={analysis} summary={summary} fileName={file?.name ?? ""} onPlatePreview={slicing.generated ? () => openFile(slicing.generated!.file) : undefined} />}</div>}
        {(!wide || !showCapsule) && !(caps.printerCatalog && !prepare && !slicing.showingGenerated) && (caps.printerCatalog
          ? <button type="button" onClick={openSelector} className="flex h-8 max-w-52 min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[12.5px] hover:bg-surface-2" aria-label={`Printer: ${printer.name}. Change printer`} data-testid="printer-button">
              <Printer size={14} className="shrink-0 text-muted" aria-hidden /><span className="hidden truncate sm:inline">{printer.name}</span><span className="num hidden shrink-0 text-muted lg:inline">· {printer.nozzleMm}</span>
            </button>
          : <select aria-label="Printer" value={printerId} onChange={(e) => setPrinterId(e.target.value)} className="hidden h-8 max-w-44 truncate rounded-lg border border-line bg-surface px-2 text-[12.5px] md:block">
          {printers.length ? printers.map((p) => <option key={p.id ?? p.name} value={p.id ?? "default"}>{p.name} · {p.bedX}×{p.bedY}×{p.maxZ}</option>) : <option value="default">{SOVOL_SV06.name} (default)</option>}
        </select>)}
        {wide && !showCapsule && !prepare && file && <span className="flex-1" />}
        {caps.printerCatalog && <PrinterSelector open={selectorOpen} onClose={() => setSelectorOpen(false)} index={catalog.index} error={catalog.indexError} selected={catalog.currentId} recent={catalog.prefs.recent} onChoose={slicing.choosePrinter}
          custom={{ users: catalog.users, save: catalog.saveProfile, remove: catalog.deleteProfile, storageError: catalog.storageError }} />}
        {prepare && prep.headerActions}
        {prepare && slicing.sliceButton}
        {!prepare && wide && slicing.resultActions}
        <button type="button" onClick={() => fileInput.current?.click()} className={cn("h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2", prepare ? "hidden" : "flex")} aria-label="Open files" title="Open 3D models or a G-code file from this device">
          <FolderOpen size={15} /> <span className={cn("hidden", !slicing.showingGenerated && "sm:inline")}>Open</span>
        </button>
        <button type="button" onClick={toggleFullscreen} className={cn(iconBtn(), "hidden sm:flex")} aria-label="Fullscreen"><Maximize2 size={16} /></button>
        {caps.household && <button type="button" onClick={() => register()} disabled={!tp.result} className={cn("h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-ink disabled:opacity-40", prepare ? "hidden" : "flex")} data-testid="register-print">
          <ClipboardCheck size={15} /> <span className="hidden sm:inline">Register print</span>
        </button>}
        <input ref={fileInput} type="file" multiple accept={STUDIO_ACCEPT} className="sr-only" data-testid="studio-file-input" aria-label="Choose 3D models or a G-code file"
          onChange={(e) => {
            const fs = [...(e.target.files ?? [])];
            e.target.value = "";
            routeFiles(fs);
          }} />
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Viewport */}
        <main
          ref={viewportRef}
          className="relative min-w-0 flex-1"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            routeFiles([...(e.dataTransfer.files ?? [])]);
          }}
        >
          {glError && (
            <div className="absolute inset-0 flex items-center justify-center p-6" data-testid="webgl-fallback">
              <div className="max-w-sm rounded-2xl border border-line bg-surface p-5 text-[13.5px] shadow-[var(--shadow)]">
                <p className="font-medium">3D preview isn&apos;t available here</p>
                <p className="mt-1 text-muted">{glError} The file is still analysed on this device, and you can register the print as usual.</p>
              </div>
            </div>
          )}
          {lost && (
            <div className="absolute inset-0 flex items-center justify-center bg-bg/70 backdrop-blur-sm" role="alert">
              <p className="rounded-xl border border-line bg-surface px-4 py-3 text-[13px]">The graphics context was lost — restoring…</p>
            </div>
          )}
          {detail3d === "ask" && !renderFailure && (
            <HighDetailDialog threshold={detailThreshold} segments={drawnSegments} geometryBytes={stats?.gpuBytes ?? null} sampledEvery={summary?.sampledEvery ?? 1}
              onCancel={() => setDetailChoice({ key: file!, approved: false })}
              onConfirm={() => {
                setDetailChoice({ key: file!, approved: true });
                // A sampled or truncated preview reloads with every layer (same file: the approval holds).
                if (summary && (summary.sampledEvery > 1 || summary.truncatedAfterLayer !== null)) changeDetail("full");
              }} />
          )}
          {importNotice && (
            <div className="absolute top-3 left-1/2 z-20 flex w-[min(92%,30rem)] -translate-x-1/2 items-start gap-2 rounded-xl border border-line bg-surface/95 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" data-testid="import-notice">
              <p className="min-w-0 flex-1">{importNotice}</p>
              <button type="button" onClick={() => setImportNotice(null)} className="shrink-0 text-muted hover:text-ink" aria-label="Dismiss">×</button>
            </div>
          )}
          {renderFailure && !prepare && (
            <div className="absolute top-3 left-1/2 z-20 w-[min(92%,26rem)] -translate-x-1/2 rounded-xl border border-danger/50 bg-surface p-3 text-[12.5px] shadow-[var(--shadow)]" role="alert" data-testid="render-failure">
              <p className="font-medium">The graphics memory ran out</p>
              <p className="mt-1 text-muted">Part of the toolpath couldn&apos;t be sent to the GPU, so the view may be incomplete. Your model, slice and G-code are kept.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="h-8 rounded-lg bg-accent px-3 font-semibold text-accent-ink" data-testid="render-failure-lighter" onClick={() => {
                  setRenderFailure(false);
                  setDetailChoice(file ? { key: file, approved: false } : null);
                  setQuality("fast");
                  changeDetail(detail === "full" || detail === "higher" ? "auto" : "lower");
                }}>Use Fast rendering</button>
                <button type="button" className="h-8 rounded-lg border border-line px-3 font-medium" onClick={() => setRenderFailure(false)}>Dismiss</button>
              </div>
            </div>
          )}

          {prepare && !glError && prep.overlays}
          {prepare && !glError && prep.store && (prep.snap.allMeshes.length > 0 || prep.snap.state.plates.length > 1) && <PlateBar store={prep.store} snap={prep.snap} slicing={{ ...slicing.plates, openCalibration: slicing.calibration.available ? slicing.calibration.open : undefined, openLab: slicing.lab.available ? slicing.lab.open : undefined }} />}
          {prepare && !glError && (prep.preflightChip || slicing.calibration.card) && (
            <div className="pointer-events-none absolute top-14 right-3 z-10 flex max-h-[calc(100%-12.5rem)] flex-col items-end gap-2 overflow-y-auto overscroll-contain [&>*]:pointer-events-auto" data-testid="viewport-cards">{prep.preflightChip}{slicing.calibration.card}</div>
          )}
          {slicing.calibration.dialog}
          {!caps.practice && project.dialogs}
          {prepare && project.recoveryBanner && <div className="pointer-events-none absolute bottom-24 left-1/2 z-20 -translate-x-1/2">{project.recoveryBanner}</div>}
          {slicing.lab.dialog}
          {slicing.overlay}
          {prepare && slicing.toast}
          {slicing.floating}
          {slicing.exportDialog}
          {!prepare && slicing.baseline.viewing && <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2"><BaselineBanner b={slicing.baseline} /></div>}
          {!prepare && slicing.lab.banner && <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2">{slicing.lab.banner}</div>}
          {!prepare && wide && summary && (
            <div className="absolute top-3 left-3 z-10 flex max-h-[calc(100%-6rem)] w-60 flex-col gap-2 overflow-y-auto rounded-xl border border-line bg-surface/95 p-2.5 backdrop-blur" data-testid="legend-card">
              <div className="flex flex-wrap rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Colour by">
                {colorModes.map((m) => (
                  <button key={m.v} type="button" role="radio" aria-checked={colorMode === m.v} onClick={() => setColorMode(m.v)}
                    className={cn("rounded-md px-2 py-1 text-[11.5px] font-medium", colorMode === m.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>{m.label}</button>
                ))}
              </div>
              <Legend mode={colorMode} summary={summary} mask={mask} analysis={analysis} heights={layerHeights} filament={filamentLegend} tools={toolLegend} onToggle={(id) => setMask((m) => maskWith(m, id, ((m >> id) & 1) === 0))} onSetMask={setMask} />
            </div>
          )}
          {prepare && !glError && wide && prep.toolbar}
          {!prepare && !file && !glError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              {caps.empty?.preview ? (
                <div className="pointer-events-auto max-w-sm px-2 text-center" data-testid="studio-empty">
                  <p className="font-mono text-[10.5px] tracking-[0.18em] text-muted uppercase">{caps.empty.preview.eyebrow}</p>
                  <p className="mt-3 text-[26px] font-semibold tracking-tight sm:text-[30px]">{caps.empty.preview.title}</p>
                  <p className="mt-2 text-[14px] text-muted">{caps.empty.preview.text}</p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                    {caps.empty.preview.action && <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[14px] font-semibold text-accent-ink" data-testid="studio-open">
                      <FolderOpen size={17} /> {caps.empty.preview.action}
                    </button>}
                  </div>
                  {caps.empty.preview.drop && <p className="mt-3 hidden text-[12px] text-muted sm:block">{caps.empty.preview.drop}</p>}
                  {caps.privacyNote && <p className="mt-6 inline-flex items-center gap-1.5 text-[12px] text-muted" data-testid="privacy-note"><Lock size={12} aria-hidden /> {caps.privacyNote}</p>}
                </div>
              ) : (
              <div className="pointer-events-auto max-w-sm rounded-2xl border border-line bg-surface/90 p-6 text-center shadow-[var(--shadow)] backdrop-blur">
                <p className="font-mono text-[10.5px] tracking-[0.16em] text-muted uppercase">Spoolroom Studio</p>
                <p className="mt-2 text-[19px] font-semibold tracking-tight">{job ? `Open the G-code for “${job.name}”` : "Open a G-code file"}</p>
                <p className="mt-1.5 text-[13px] text-muted">It&apos;s read and drawn on this device. Nothing is uploaded.</p>
                <button type="button" onClick={() => fileInput.current?.click()} className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-4 text-[13.5px] font-medium text-bg">
                  <FolderOpen size={16} /> Choose file
                </button>
              </div>
              )}
            </div>
          )}
          {dragOver && <div className="pointer-events-none absolute inset-3 rounded-2xl border-2 border-dashed border-accent bg-accent/5" />}

          {/* Progress & errors */}
          {!prepare && (loading || tp.phase === "error" || openError) && (
            <div className="absolute top-3 left-1/2 z-10 w-[min(92%,26rem)] -translate-x-1/2">
              {loading && (
                <div className="rounded-xl border border-line bg-surface/95 p-3 shadow-[var(--shadow)] backdrop-blur" role="status">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="font-medium">Reading on this device…</span>
                    <span className="num text-muted">{pct.toFixed(0)}% · {(tp.progress.bytes / 1048576).toFixed(1)} / {(tp.progress.total / 1048576).toFixed(1)} MB</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Building 3D preview" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[12px] text-muted">
                    <span>{tp.progress.eta !== null ? formatRemaining(tp.progress.eta) : layers.length ? `${layers.length} layers so far` : "Starting…"}</span>
                    <button type="button" onClick={() => { tp.cancel(); setFile(null); setEarly(null); }} className="font-medium text-ink underline underline-offset-4">Cancel</button>
                  </div>
                </div>
              )}
              {tp.phase === "error" && (
                <div className="rounded-xl border border-danger/40 bg-surface p-3 text-[13px] shadow-[var(--shadow)]" role="alert">
                  {tp.failure && file ? <FailureDetails failure={tp.failure} file={{ name: file.name, size: file.size }} workflow="gcode-preview" /> : <p className="text-danger">{tp.error}</p>}
                  <button type="button" className="mt-2 font-medium underline underline-offset-4" onClick={() => file && openFile(file, early)}>Retry</button>
                </div>
              )}
              {openError && <div className="rounded-xl border border-danger/40 bg-surface p-3 text-[13px] text-danger shadow-[var(--shadow)]" role="alert">{openError}</div>}
            </div>
          )}
          {/* Notes and the picked move, bottom left (above the playback bar on desktop) */}
          {!prepare && (
            <div className={cn("pointer-events-none absolute left-3 z-10 flex max-w-xs flex-col items-start gap-2 *:pointer-events-auto", wide ? "bottom-16" : "bottom-3")}>
            {!prepare && summary && (summary.sampledEvery > 1 || summary.truncatedAfterLayer !== null) && !loading && (
            <p className="rounded-lg border border-warn/50 bg-surface/95 px-3 py-2 text-[12px] shadow-[var(--shadow)]" role="note" data-testid="geometry-partial">
              <span className="font-medium">Simplified preview:</span>{" "}
              {summary.sampledEvery > 1 ? `every ${summary.sampledEvery}${ordinal(summary.sampledEvery)} layer is drawn` : `layers after ${summary.truncatedAfterLayer} aren't drawn`} to fit this device. Print details and registration use the whole file.
            </p>
          )}
            {!prepare && autoFast && quality === "fast" && (
            <p className="rounded-lg border border-line bg-surface/95 px-3 py-2 text-[12px] text-muted shadow-[var(--shadow)]" role="status" data-testid="auto-fast">
              Switched to Fast: Detailed was too slow on this device. You can switch back.
            </p>
          )}
              {pick && wide && <PickCard pick={pick} onClose={() => setPick(null)} />}
            </div>
          )}
          {diagOpen && <DiagnosticsPanel engine={getEngine} metrics={tp.getMetrics} summary={summary} budget={budget} onClose={() => setDiagOpen(false)} />}

          {wide && !prepare && !immersive && (caps.household || file) && summary && (
            <>
              <LayerRail layers={layers} mode={layerMode} sel={sel} range={range} onChange={onThumbs} elapsedS={elapsedAt} colors={colorRail} />
              <PlaybackBar {...playbackProps} />
            </>
          )}
          {wide && !glError && !immersive && <ViewControls camera={camera} toggles={toggles} setToggles={setToggles} preview={!prepare}
            quality={effectiveQuality} setQuality={chooseQuality} appearance={prep.appearance} setAppearance={prep.setAppearance} />}
          {/* Rendering quality on phones and tablets (desktop: View options) */}
          {!prepare && !wide && <div className="absolute top-3 left-3 z-10 flex items-center gap-1 rounded-lg border border-line bg-surface/90 p-0.5 backdrop-blur" role="radiogroup" aria-label="Rendering quality">
            {(["fast", "detailed"] as const).map((q) => (
              <button key={q} type="button" role="radio" aria-checked={effectiveQuality === q} onClick={() => chooseQuality(q)}
                className={cn("rounded-md px-2.5 py-1 text-[12px] font-medium capitalize", effectiveQuality === q ? "bg-ink text-bg" : "text-muted hover:text-ink")}>{q}</button>
            ))}
          </div>}
          {immersive && (
            <button type="button" onClick={toggleFullscreen} className="absolute top-[calc(0.75rem+env(safe-area-inset-top))] left-3 z-20 flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface/90 px-3 text-[12.5px] font-medium backdrop-blur" aria-label="Exit fullscreen">
              <Minimize2 size={15} /> Exit
            </button>
          )}

          {/* Mobile floating camera controls */}
          {!wide && <div className={cn("absolute right-3 z-10 flex gap-1.5", immersive ? "top-[calc(0.75rem+env(safe-area-inset-top))]" : "top-3")} aria-label="Camera">
            <button type="button" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface/90 backdrop-blur" onClick={() => camera("fit")} aria-label="Fit model"><Scan size={18} /></button>
            <button type="button" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface/90 font-mono text-[11px] font-semibold backdrop-blur" onClick={() => camera("top")} aria-label="Top view">T</button>
            <button type="button" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface/90 font-mono text-[11px] font-semibold backdrop-blur" onClick={() => camera("iso")} aria-label="Perspective view">3D</button>
            {!prepare && <button type="button" className={cn("flex size-10 items-center justify-center rounded-xl border border-line backdrop-blur", toggles.travel ? "bg-ink text-bg" : "bg-surface/90")} onClick={() => setToggles((t) => ({ ...t, travel: !t.travel }))} aria-label="Travel moves" aria-pressed={toggles.travel}><Route size={17} /></button>}
            <button type="button" className="flex size-10 items-center justify-center rounded-xl border border-line bg-surface/90 backdrop-blur" onClick={toggleFullscreen} aria-label={immersive ? "Exit fullscreen" : "Fullscreen"}>{immersive ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
          </div>}
        </main>

        {/* Right inspector (desktop) */}
        {wide && inspector && !immersive && showInspector && <aside aria-label="Inspector" className="z-10 flex w-[19.5rem] shrink-0 flex-col border-l border-line bg-surface/95 backdrop-blur">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-4">
            <span className="sr-only">Inspector</span>
            <div className="flex items-center gap-1">
              {caps.household && <select aria-label="Spool" value={spoolId ?? ""} onChange={(e) => setSpoolId(e.target.value || null)} className="h-7 max-w-36 truncate rounded-md border border-line bg-surface px-1.5 text-[12px]">
                {spools.length === 0 && <option value="">No spools</option>}
                {spools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>}
              <button type="button" className="flex size-7 items-center justify-center rounded-md text-muted hover:text-ink" onClick={() => setInspector(false)} aria-label="Collapse inspector"><PanelRightClose size={15} /></button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{prepare ? prepInspector : inspectorBody}</div>
        </aside>}
        {wide && !inspector && !immersive && showInspector && (
          <button type="button" onClick={() => setInspector(true)} className="absolute top-14 right-3 z-10 flex size-9 items-center justify-center rounded-lg border border-line bg-surface/90 backdrop-blur" aria-label="Show inspector"><PanelRightOpen size={16} /></button>
        )}
      </div>

      {/* Mobile bottom sheet */}
      {!wide && !immersive && (caps.household || prepare || file) && <div className="z-20 shrink-0 border-t border-line bg-surface/95 backdrop-blur-md" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <button type="button" onClick={() => setSheet((s) => !s)} className="flex w-full items-center justify-between px-4 py-2" aria-expanded={sheet} aria-controls="studio-sheet">
          <span className="flex items-center gap-2 text-[13px] font-medium"><span className="h-1 w-8 rounded-full bg-line-strong" />{sheet ? "Hide details" : prepare ? "Objects, transform & print settings" : "Details & layers"}</span>
          <ChevronUp size={16} className={cn("transition-transform", sheet && "rotate-180")} />
        </button>
        {/* Open, the panel scrolls as one and never takes more than 60 % of the screen, so the
            model and the floating camera buttons stay visible above it. */}
        <div className={cn(sheet && "max-h-[60dvh] overflow-y-auto overscroll-contain")}>
        {prepare ? (
          <>
            <div className="px-3 pb-2">{prep.toolbar}</div>
            {sheet && <div id="studio-sheet" className="border-t border-line">{prepInspector}</div>}
          </>
        ) : <>
        <div className="px-4 pb-3">
          <div className="mb-2 flex gap-1 overflow-x-auto" role="radiogroup" aria-label="Colour by (mobile)">
            {colorModes.map((m) => (
              <button key={m.v} type="button" role="radio" aria-checked={colorMode === m.v} onClick={() => setColorMode(m.v)}
                className={cn("shrink-0 rounded-full border px-3 py-1 text-[12px] font-medium", colorMode === m.v ? "border-ink bg-ink text-bg" : "border-line text-muted")}>{m.label}</button>
            ))}
          </div>
          {timeline(true)}
        </div>
        {sheet && (
          <div id="studio-sheet" className="border-t border-line">
            <div className="flex items-center gap-2 px-4 pt-3">
              {caps.printerCatalog
                ? <button type="button" onClick={openSelector} className="h-8 min-w-0 flex-1 truncate rounded-lg border border-line bg-surface px-2 text-left text-[12.5px]" data-testid="printer-button-mobile">{printer.name}</button>
                : <select aria-label="Printer (mobile)" value={printerId} onChange={(e) => setPrinterId(e.target.value)} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-[12.5px]">
                {printers.map((p) => <option key={p.id ?? p.name} value={p.id ?? "default"}>{p.name}</option>)}
              </select>}
              {caps.household && <select aria-label="Spool (mobile)" value={spoolId ?? ""} onChange={(e) => setSpoolId(e.target.value || null)} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-[12.5px]">
                {spools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>}
            </div>
            {pick && <div className="px-4 pt-3"><PickCard pick={pick} onClose={() => setPick(null)} /></div>}
            {inspectorBody}
          </div>
        )}
        </>}
        </div>
      </div>}
      {palette.node}
    </div>
  );
}

function medianHeight(layers: LayerInfo[]) {
  const h = layers.filter((l) => l.kind === "layer" && l.height > 0).map((l) => l.height).sort((a, b) => a - b);
  return h.length ? h[Math.floor(h.length / 2)] : 0.2;
}

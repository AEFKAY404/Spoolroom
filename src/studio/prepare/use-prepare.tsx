"use client";

import { FailureDetails } from "@/studio/ui/failure-details";
import { ArrowDownToLine, Compass, Copy, Scissors, FlipHorizontal2, Shapes, Split, Download, Eye, EyeOff, FileUp, LayoutGrid, Lock, MousePointer2, Move3d, PanelBottom, Redo2, Rotate3d, RotateCcw, RotateCw, Ruler, Scaling, Trash2, Undo2, Unlock, X } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Euler, Quaternion, Vector3 } from "three";
import { writeBinaryStl } from "@/lib/mesh/stl";
import { type Transform, applyTransform, dropToPlate, matrixOf } from "@/lib/mesh/transform";
import { ACCEPTED_EXTENSIONS } from "@/lib/mesh/import";
import type { Vec3 } from "@/lib/mesh/types";
import type { PrinterProfile } from "@/lib/printers/profile";
import { STUDIO_ACCEPT } from "@/lib/files/kind";
import { cn } from "@/components/ui/cn";
import { ensureContrast } from "@/lib/color";
import { THEMES } from "../engine/build-volume";
import type { StudioEngine } from "../engine/engine";
import { VOLUME_COLORS, type Appearance } from "../engine/model-renderer";
import { ObjectModelPanel, VolumePanel } from "./model-panel";
import { usePaintTool, type PaintKind } from "./paint-tool";
import { useRegisterCommands, type Command } from "../commands/registry";
import { VOLUME_LABELS } from "../scene/workspace";
import { toWorld } from "@/lib/mesh/paint";
import type { PrintSettings } from "@/lib/slicing/settings/schema";

/** v2.6: what the object model needs from slicing (set by the Studio shell). */
export interface ModelCtx { settings: PrintSettings; layerMin: number; layerMax: number }
import type { DeviceBudget } from "../budget";
import { meshBudgetFor } from "./budget";
import { type PrepareSnapshot, PrepareStore } from "./store";
import { FIRST_PLATE } from "../scene/workspace";
import type { EmptyCopy } from "../capabilities";
import { usePrepareInsights, type PrepareHints } from "./insights";
import { useEditTools } from "./edit-tools";
import { useSolidTools } from "./solid-tools";
import { SHAPES } from "@/lib/mesh/primitives";
import { plateOf } from "../scene/workspace";

export type PrepareTool = "select" | "move" | "rotate" | "scale" | "face" | "measure" | "cut" | "pick";
/** v2.11: a spot on a model picked for a tool (text placement), printer coordinates. */
export interface PickedSpot { entityId: string; point: Vec3; normal: Vec3 }
const D2R = Math.PI / 180;
const fmt = (v: number, d = 2) => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(d);
const EMPTY: PrepareSnapshot = {
  version: -1, state: { mode: "prepare", entities: [], selection: [], plates: [FIRST_PLATE], activePlate: FIRST_PLATE.id }, meshes: [], allMeshes: [], volumes: [], allVolumes: [], selected: [], bounds: new Map(), issues: [], jobs: [],
  canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, dirty: false, notice: null,
};
const noop = () => () => {};

interface MeasurePoint {
  entityId: string;
  local: Vec3;
  /** v2.11: wall thickness at the point, along the inward normal (approximate). */
  thickness?: number | null;
}

/**
 * Prepare-mode controller: owns the workspace store (tied to the engine's lifetime), the
 * active tool, the transform gizmo, measuring, keyboard shortcuts and export, and returns the
 * pieces the Studio shell places in its toolbar, viewport, inspector and mobile sheet.
 */
export function usePrepare({ engine, active, printer, budget, color, wide, dark, empty, privacyNote, onFiles, onCalibrate }: {
  engine: StudioEngine | null;
  active: boolean;
  printer: PrinterProfile;
  budget: DeviceBudget | null;
  color: string | null;
  wide: boolean;
  dark: boolean;
  /** Empty-state copy for this context (src/studio/capabilities.ts). */
  empty?: EmptyCopy;
  privacyNote?: string;
  /** Studio's importer (models and G-code); without it the picker takes models only. */
  onFiles?: (files: File[]) => void;
  /** Opens the calibration dialog (v2.3), when slicing is available. */
  onCalibrate?: () => void;
}) {
  const [store, setStore] = useState<PrepareStore | null>(null);
  // v2.6: the plate's settings and the printer's layer limits, for inherited values and layer heights.
  const [modelCtx, setModelCtx] = useState<ModelCtx | null>(null);
  const paint = usePaintTool({ engine, store });
  // One store per engine: geometry assets mirror into that engine's GPU buffers.
  useEffect(() => {
    if (!engine) return;
    const s = new PrepareStore(printer, {
      added: (a) => engine.models.addAsset(a),
      removed: (id) => {
        engine.models.removeAsset(id);
        engine.requestRender();
      },
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the store lives exactly as long as the engine
    setStore(s);
    return () => {
      s.dispose();
      setStore(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- printer is pushed separately
  }, [engine]);
  useEffect(() => store?.setPrinter(printer), [store, printer]);

  const snap = useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? (() => EMPTY), () => EMPTY);
  const [tool, setTool] = useState<PrepareTool>("move");
  const [snapRot, setSnapRot] = useState<number | null>(15);
  const [snapMove, setSnapMove] = useState<number | null>(null);
  const [ground, setGround] = useState(true);
  const [lockRatio, setLockRatio] = useState(true);
  const [appearance, setAppearance] = useState<Appearance>("solid");
  const [measure, setMeasure] = useState<MeasurePoint[]>([]);
  const pickRef = useRef<((s: PickedSpot) => void) | null>(null);
  /** The next click on a model is handed to `cb` (Escape or another tool cancels). */
  const requestPick = useCallback((cb: (s: PickedSpot) => void) => { pickRef.current = cb; setTool("pick"); }, []);
  const [copies, setCopies] = useState(1);
  const [spacing, setSpacing] = useState(6);
  const importInput = useRef<HTMLInputElement>(null);
  const gesture = useRef<{ start: Vec3; startQ: Quaternion; startS: Vec3; transforms: Map<string, Transform> } | null>(null);

  // ---- engine sync ----------------------------------------------------------------------
  // The spool's colour, kept visible against the plate/background (black PLA on a dark theme).
  const modelColor = useMemo(() => ensureContrast(color ?? "#c9c4b8", THEMES[dark ? "dark" : "light"].background).hex, [color, dark]);
  useEffect(() => engine?.setWorkspaceMode(active ? "prepare" : "preview"), [engine, active]);
  useEffect(() => {
    if (!engine || !store) return;
    const sev = new Map<string, "error" | "warn">();
    for (const i of snap.issues) for (const id of i.ids) if (i.severity === "error" || (i.severity === "warn" && sev.get(id) !== "error")) sev.set(id, i.severity === "error" ? "error" : "warn");
    engine.models.sync([...snap.meshes, ...snap.volumes].map((m) => ({
      id: m.id, assetId: m.assetId, matrix: matrixOf(m.transform), color: modelColor, visible: m.visible,
      selected: snap.state.selection.includes(m.id), issue: sev.get(m.id) ?? null, bounds: snap.bounds.get(m.id)!, role: m.role,
    })));
    engine.requestRender();
  }, [engine, store, snap, modelColor]);
  useEffect(() => {
    engine?.models.setAppearance(appearance);
    engine?.requestRender();
  }, [engine, appearance]);

  // v1.8: health, orientation, repair and printability for the selected object.
  const [hints, setHints] = useState<PrepareHints>({});
  const focus = useCallback((f: Parameters<NonNullable<StudioEngine["setFocus"]>>[0]) => engine?.setFocus(f), [engine]);
  const insights = usePrepareInsights({ store, snap, printer, active, appearance, setAppearance, hints, focus });
  useEffect(() => store?.setEdgeMargin(hints.edgeMargin ?? 0), [store, hints.edgeMargin]);
  const edit = useEditTools({ store, snap, engine, active });
  const solidTools = useSolidTools({ store, snap, engine, active, lineWidth: modelCtx?.settings.lineWidth ?? 0.42, layerHeight: modelCtx?.settings.layerHeight ?? 0.2, requestPick });
  const movePlane = edit.movePlane;
  const [allowRotation, setAllowRotation] = useState(false);
  // The Cut tool lives while its panel is open.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leave the tool when its session ends
    if (tool === "cut" && !edit.cut) setTool("move");
  }, [tool, edit.cut]);
  useEffect(() => {
    engine?.models.setOverhangThreshold(insights.thresholdDeg);
    engine?.requestRender();
  }, [engine, insights.thresholdDeg]);

  // Gizmo: single object → move/rotate/scale; several → move together.
  const sel = snap.selected;
  useEffect(() => {
    if (!engine) return;
    if (tool === "cut") {
      const p = edit.gizmoPose;
      engine.setGizmo(active && p ? { position: p.position, quaternion: p.quaternion, scale: [1, 1, 1] } : null, p?.mode ?? "translate", { translate: snapMove, rotateDeg: snapRot, scale: null });
      return;
    }
    const g = tool === "move" || tool === "rotate" || tool === "scale" ? tool : null;
    if (!active || !g || !sel.length || (sel.length > 1 && g !== "move")) {
      engine.setGizmo(null, "translate");
      return;
    }
    let position: Vec3, q: Quaternion, scale: Vec3;
    if (sel.length === 1) {
      const t = sel[0].transform;
      position = t.position;
      q = new Quaternion().setFromEuler(new Euler(t.rotationDeg[0] * D2R, t.rotationDeg[1] * D2R, t.rotationDeg[2] * D2R, "XYZ"));
      scale = t.scale;
    } else {
      const bs = sel.map((m) => snap.bounds.get(m.id)!);
      position = [0, 1, 2].map((k) => (Math.min(...bs.map((b) => b.min[k])) + Math.max(...bs.map((b) => b.max[k]))) / 2) as Vec3;
      q = new Quaternion();
      scale = [1, 1, 1];
    }
    engine.setGizmo({ position, quaternion: [q.x, q.y, q.z, q.w], scale }, g === "move" ? "translate" : g, { translate: snapMove, rotateDeg: snapRot, scale: null });
  }, [engine, active, tool, sel, snap.bounds, snapRot, snapMove, edit.gizmoPose]);

  // Gizmo motion → transforms (one undo step per drag).
  useEffect(() => {
    if (!engine || !store) return;
    engine.setPrepareHandlers({
      gizmo: (phase, proxy) => {
        if (tool === "cut") {
          if (phase !== "start") movePlane(proxy.position.toArray() as Vec3, [proxy.quaternion.x, proxy.quaternion.y, proxy.quaternion.z, proxy.quaternion.w]);
          return;
        }
        const selected = store.getSnapshot().selected;
        if (phase === "start") {
          gesture.current = { start: proxy.position.toArray() as Vec3, startQ: proxy.quaternion.clone(), startS: proxy.scale.toArray() as Vec3, transforms: new Map(selected.map((m) => [m.id, m.transform])) };
          store.beginGesture(selected.map((m) => m.id));
          return;
        }
        const g = gesture.current;
        if (!g) return;
        const next = new Map<string, Transform>();
        if (tool === "move") {
          const d = new Vector3().fromArray(proxy.position.toArray()).sub(new Vector3(...g.start));
          for (const [id, t] of g.transforms) next.set(id, { ...t, position: [t.position[0] + d.x, t.position[1] + d.y, t.position[2] + d.z] });
        } else if (tool === "rotate") {
          for (const [id, t] of g.transforms) {
            const e = new Euler().setFromQuaternion(proxy.quaternion, "XYZ");
            next.set(id, { ...t, rotationDeg: [e.x / D2R, e.y / D2R, e.z / D2R].map((v) => Math.round(v * 1000) / 1000) as Vec3 });
          }
        } else if (tool === "scale") {
          for (const [id, t] of g.transforms) {
            let s = proxy.scale.toArray().map((v) => Math.max(0.001, Math.abs(v))) as Vec3;
            if (lockRatio) {
              // Uniform: follow the axis that changed most.
              const ratios = s.map((v, k) => v / g.startS[k]);
              const k = ratios.reduce((best, r, i) => (Math.abs(r - 1) > Math.abs(ratios[best] - 1) ? i : best), 0);
              s = g.startS.map((v) => Math.max(0.001, v * ratios[k])) as Vec3;
            }
            next.set(id, { ...t, scale: s });
          }
        }
        if (phase === "end") {
          if (ground && tool !== "move") {
            for (const [id, t] of next) {
              const a = store.assets.get(store.entity(id)!.assetId);
              if (a) next.set(id, dropToPlate(a.hull, t));
            }
          }
          store.updateGesture(next);
          store.endGesture(tool === "move" ? "Move" : tool === "rotate" ? "Rotate" : "Scale");
          gesture.current = null;
        } else store.updateGesture(next);
      },
      click: (hit, mods) => {
        if (tool === "face") {
          if (hit) {
            store.select(hit.entityId);
            store.placeOnFace(hit.entityId, hit.localNormal);
            engine.highlightTriangle(null);
          }
          return;
        }
        if (tool === "pick") {
          if (!hit) return;
          const cb = pickRef.current;
          pickRef.current = null;
          setTool("move");
          cb?.({ entityId: hit.entityId, point: hit.point, normal: hit.normal });
          return;
        }
        if (tool === "measure") {
          if (!hit) return;
          const point = { entityId: hit.entityId, local: hit.localPoint, thickness: engine.thicknessAt(hit.entityId, hit.point, hit.normal) };
          setMeasure((m) => (m.length >= 2 ? [point] : [...m, point]));
          return;
        }
        store.select(hit?.entityId ?? null, mods.additive);
      },
      hover: (hit) => {
        if (tool === "face") engine.highlightTriangle(hit ? hit.triangle : null);
      },
    });
    engine.setHoverPicking(active && tool === "face");
  }, [engine, store, tool, lockRatio, ground, active, movePlane]);

  // Measurement points follow their objects (stored in mesh coordinates).
  const measureWorld = useMemo(() => measure.flatMap((p) => {
    const e = snap.meshes.find((m) => m.id === p.entityId);
    return e ? [new Vector3(...p.local).applyMatrix4(matrixOf(e.transform)).toArray() as Vec3] : [];
  }), [measure, snap.meshes]);
  useEffect(() => engine?.setMeasurePoints(active ? measureWorld : []), [engine, active, measureWorld]);

  // ---- actions ---------------------------------------------------------------------------
  const importFiles = useCallback((files: File[]) => {
    if (!store || !budget) return;
    const ok = files.filter((f) => ACCEPTED_EXTENSIONS.some((x) => f.name.toLowerCase().endsWith(x)));
    const bad = files.filter((f) => !ok.includes(f));
    if (ok.length) store.import(ok, meshBudgetFor(budget));
    if (bad.length) store.notify("warn", `Unsupported file format — ${bad.map((f) => f.name).join(", ")}: not a supported model file. Prepare opens STL, OBJ and 3MF (G-code opens in Preview).`);
    return bad.map((f) => f.name);
  }, [store, budget]);

  const exportStl = useCallback((which: "selected" | "all") => {
    if (!store) return;
    // Support volumes are never exported: only printable objects.
    const list = (which === "selected" ? store.getSnapshot().selected : store.getSnapshot().meshes.filter((m) => m.visible)).filter((m) => !m.role);
    if (!list.length) return;
    const parts = list.map((m) => applyTransform(store.assets.get(m.assetId)!.positions, m.transform));
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    const bytes = writeBinaryStl(all, `Spoolroom prepared model: ${list.length} object(s), mm`);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "model/stl" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(list.length === 1 ? list[0].name : "plate").replace(/[^\w.-]+/g, "_")}-prepared.stl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, [store]);

  const fitView = useCallback(() => {
    if (!engine) return;
    const bs = [...snap.bounds.values()];
    if (!bs.length) return engine.frame("iso", "bed");
    engine.frameBounds({ min: [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))) as Vec3, max: [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))) as Vec3 });
  }, [engine, snap.bounds]);

  // Frame the plate's models after an import (also brings them into view on narrow phones).
  const seenAssets = useRef(0);
  useEffect(() => {
    const n = store?.assets.size ?? 0;
    if (active && n > seenAssets.current) fitView();
    seenAssets.current = n;
  }, [active, store, snap.version, fitView]);

  const orientRef = useRef(insights.startOrient);
  const cutRef = useRef(edit.startCut);
  useEffect(() => { orientRef.current = insights.startOrient; cutRef.current = edit.startCut; });
  // Keyboard shortcuts (Prepare only; ignored while typing in a field).
  useEffect(() => {
    if (!active || !store) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        store.redo();
      } else if (mod && k === "a") {
        e.preventDefault();
        store.selectAll();
      } else if (mod && k === "d") {
        e.preventDefault();
        store.duplicate(1);
      } else if (mod || e.altKey) {
        return;
      } else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        store.deleteSelected();
      } else if (k === "escape") {
        if (tool === "measure" || tool === "face" || tool === "pick") { pickRef.current = null; setTool("move"); }
        else store.select(null);
        setMeasure([]);
      } else if (k === "v") setTool("select");
      else if (k === "m") setTool("move");
      else if (k === "r") setTool("rotate");
      else if (k === "s") setTool("scale");
      else if (k === "f") setTool("face");
      else if (k === "u") setTool("measure");
      else if (k === "d") store.dropToPlate();
      else if (k === "a") store.arrange(spacing, false, { allowRotation });
      else if (k === "o") orientRef.current();
      else if (k === "c" && store.getSnapshot().selected.length === 1) { cutRef.current(); setTool("cut"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, store, tool, spacing, allowRotation]);

  // ---- UI pieces ---------------------------------------------------------------------------
  const ib = (on = false) => cn("flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 hover:text-ink disabled:opacity-35", on && "bg-ink text-bg hover:bg-ink hover:text-bg");
  const hasSel = sel.length > 0;
  const tools: { id: PrepareTool | "drop" | "arrange" | "delete" | "orient" | "cut"; icon: typeof Move3d; label: string; key: string; run?: () => void; disabled?: boolean }[] = [
    { id: "select", icon: MousePointer2, label: "Select", key: "V" },
    { id: "move", icon: Move3d, label: "Move", key: "M" },
    { id: "rotate", icon: Rotate3d, label: "Rotate", key: "R" },
    { id: "scale", icon: Scaling, label: "Scale", key: "S" },
    { id: "face", icon: PanelBottom, label: "Lay flat", key: "F" },
    { id: "orient", icon: Compass, label: "Auto orient", key: "O", run: insights.startOrient, disabled: !insights.canOrient || sel.length !== 1 },
    { id: "cut", icon: Scissors, label: "Cut", key: "C", run: () => { if (tool === "cut") { edit.cancelCut(); setTool("move"); } else { edit.startCut(); setTool("cut"); } }, disabled: sel.length !== 1 && tool !== "cut" },
    { id: "drop", icon: ArrowDownToLine, label: "Drop to plate", key: "D", run: () => store?.dropToPlate(), disabled: !hasSel },
    { id: "arrange", icon: LayoutGrid, label: "Arrange", key: "A", run: () => store?.arrange(spacing), disabled: !snap.meshes.length },
    { id: "measure", icon: Ruler, label: "Measure", key: "U" },
    { id: "delete", icon: Trash2, label: "Delete", key: "Del", run: () => store?.deleteSelected(), disabled: !hasSel },
  ];
  // Command palette (Experience & Learn): the same actions as the toolbar and shortcuts.
  const needOne = sel.length === 1 ? null : "Select one object first.";
  const needSel = hasSel ? null : "Select an object first.";
  const commands: Command[] = [
    ...tools.map((t): Command => ({
      id: `tool-${t.id}`, title: t.label, group: "Model", keywords: `tool ${t.id}`, shortcut: t.key === "Del" ? undefined : t.key.toLowerCase(),
      unavailable: t.disabled ? (t.id === "arrange" ? "Add a model first." : t.id === "orient" && !insights.canOrient ? "Auto orient isn't available for this model." : t.id === "cut" || t.id === "orient" ? needOne : needSel) : null,
      run: () => (t.run ? t.run() : setTool(t.id as PrepareTool)),
    })),
    { id: "undo", title: "Undo", group: "Studio", shortcut: "mod+z", unavailable: snap.canUndo ? null : "Nothing to undo.", run: () => store?.undo() },
    { id: "redo", title: "Redo", group: "Studio", shortcut: "mod+shift+z", unavailable: snap.canRedo ? null : "Nothing to redo.", run: () => store?.redo() },
    { id: "select-all", title: "Select all objects", group: "Model", shortcut: "mod+a", unavailable: snap.meshes.length ? null : "Add a model first.", run: () => store?.selectAll() },
    { id: "duplicate", title: "Duplicate selection", group: "Model", shortcut: "mod+d", unavailable: needSel, run: () => store?.duplicate(1) },
    { id: "center", title: "Centre on plate", group: "Model", unavailable: needSel, run: () => store?.centreOnPlate() },
    { id: "reset-transform", title: "Reset transform", group: "Model", unavailable: needSel, run: () => store?.resetTransform("all") },
    ...(["cube", "cylinder", "sphere", "cone"] as const).map((k): Command => ({ id: `shape-${k}`, title: `Add a ${k}`, group: "Model", keywords: "shape primitive add", run: () => store?.addShape(k) })),
    { id: "text-add", title: "Add text…", group: "Model", keywords: "text emboss engrave letters name label", run: () => solidTools.openText() },
    { id: "boolean", title: "Combine objects (union, difference, intersection)…", group: "Model", keywords: "boolean union difference subtract intersect merge hole", unavailable: snap.selected.filter((m) => !m.role).length >= 2 ? null : "Select two or more objects first.", run: () => solidTools.openBoolean() },
    { id: "simplify", title: "Simplify mesh…", group: "Model", keywords: "decimate reduce triangles", unavailable: needOne, run: () => solidTools.openSimplify() },
    { id: "cleanup", title: "Remove small parts…", group: "Model", keywords: "components debris fragments clean", unavailable: needOne, run: () => solidTools.openCleanup() },
    { id: "plate-add", title: "Add a plate", group: "Plates", keywords: "new plate", run: () => store?.addPlate() },
    { id: "plate-duplicate", title: "Duplicate this plate", group: "Plates", run: () => store && store.duplicatePlate(snap.state.activePlate) },
  ];
  useRegisterCommands("prepare", commands, active && !!store);
  const toolbar: ReactNode = (
    <div className={cn("z-10 flex gap-1 rounded-xl border border-line bg-surface/92 p-1 shadow-[var(--shadow)] backdrop-blur", wide ? "absolute top-3 left-3 flex-col" : "overflow-x-auto")} role="toolbar" aria-label="Prepare tools" data-testid="prepare-tools">
      {tools.map((t) => {
        const on = t.id === tool || (t.id === "cut" && !!edit.cut);
        return (
          <button key={t.id} type="button" className={ib(on)} aria-label={t.label} aria-pressed={t.run ? undefined : on} title={`${t.label} (${t.key})`} disabled={t.disabled}
            onClick={() => (t.run ? t.run() : setTool(t.id as PrepareTool))}>
            <t.icon size={17} />
          </button>
        );
      })}
    </div>
  );

  const headerActions: ReactNode = (
    <>
      <button type="button" onClick={() => importInput.current?.click()} className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2" aria-label="Import model">
        <FileUp size={15} /> <span className="hidden min-[640px]:inline min-[1024px]:hidden min-[1440px]:inline">Import</span>
      </button>
      <button type="button" className={ib()} onClick={() => store?.undo()} disabled={!snap.canUndo} aria-label="Undo" title={snap.undoLabel ? `Undo ${snap.undoLabel} (⌘Z)` : "Undo (⌘Z)"}><Undo2 size={16} /></button>
      <button type="button" className={ib()} onClick={() => store?.redo()} disabled={!snap.canRedo} aria-label="Redo" title={snap.redoLabel ? `Redo ${snap.redoLabel} (⇧⌘Z)` : "Redo (⇧⌘Z)"}><Redo2 size={16} /></button>
      <input ref={importInput} type="file" multiple accept={onFiles ? STUDIO_ACCEPT : ".stl,.obj,.3mf,model/stl,model/obj,model/3mf"} className="sr-only" data-testid="model-file-input" aria-label={onFiles ? "Choose 3D models or a G-code file" : "Choose 3D model files"}
        onChange={(e) => {
          const fs = [...(e.target.files ?? [])];
          e.target.value = "";
          if (onFiles) onFiles(fs);
          else importFiles(fs);
        }} />
    </>
  );

  const measureReadout = measureWorld.length === 2 ? (() => {
    const [a, b] = measureWorld;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return { total: Math.hypot(d[0], d[1], d[2]), d };
  })() : null;

  const overlays: ReactNode = (
    <>
      {!snap.meshes.length && !snap.jobs.length && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          {empty ? (
            <div className="pointer-events-auto max-w-sm px-2 text-center" data-testid="prepare-empty">
              <p className="text-[26px] font-semibold tracking-tight sm:text-[30px]">{empty.title}</p>
              <p className="mt-2 text-[14px] text-muted">{empty.text}</p>
              <button type="button" onClick={() => importInput.current?.click()} className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[14px] font-semibold text-accent-ink" data-testid="studio-choose">
                <FileUp size={17} /> {empty.action ?? "Choose models"}
              </button>
              <p className="mt-3 hidden text-[12.5px] text-muted sm:block">{empty.drop ?? "or drop STL, OBJ or 3MF files anywhere"}</p>
              {empty.formats && <p className="num mt-1 text-[11.5px] text-muted" data-testid="studio-formats">{empty.formats}</p>}
              {onCalibrate && <button type="button" onClick={onCalibrate} className="mt-4 text-[12.5px] text-muted underline underline-offset-4 hover:text-ink" data-testid="empty-calibrate">Or print a calibration test for your material</button>}
              {privacyNote && <p className="mt-6 inline-flex items-center gap-1.5 text-[12px] text-muted" data-testid="privacy-note"><Lock size={12} aria-hidden /> {privacyNote}</p>}
            </div>
          ) : (
          <div className="pointer-events-auto max-w-sm rounded-2xl border border-line bg-surface/90 p-6 text-center shadow-[var(--shadow)] backdrop-blur" data-testid="prepare-empty">
            <p className="font-mono text-[10.5px] tracking-[0.16em] text-muted uppercase">Prepare</p>
            <p className="mt-2 text-[19px] font-semibold tracking-tight">Import a 3D model</p>
            <p className="mt-1.5 text-[13px] text-muted">STL, OBJ or 3MF (geometry). Opened on this device — never uploaded. Drop files here or choose them.</p>
            <button type="button" onClick={() => importInput.current?.click()} className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-4 text-[13.5px] font-medium text-bg">
              <FileUp size={16} /> Choose models
            </button>
          </div>
          )}
        </div>
      )}
      {(snap.jobs.length > 0 || snap.notice) && (
        <div className="absolute top-3 left-1/2 z-10 flex w-[min(92%,26rem)] -translate-x-1/2 flex-col gap-2" role="status">
          {snap.jobs.map((j) => (
            <div key={j.id} className={cn("rounded-xl border bg-surface/95 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur", j.error ? "border-danger/40" : "border-line")} data-testid="import-job">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{j.fileName}</span>
                <button type="button" className="shrink-0 text-muted underline underline-offset-4" onClick={() => (j.error ? store?.dismissJob(j.id) : store?.cancelImport(j.id))}>{j.error ? "Dismiss" : "Cancel"}</button>
              </div>
              {j.error ? (j.failure ? <div className="mt-1"><FailureDetails failure={j.failure} file={{ name: j.fileName, size: j.bytes }} workflow="model-import" /></div> : <p className="mt-1 text-danger" role="alert">{j.error}</p>) : <p className="mt-1 text-muted">{j.phase === "queued" ? "Waiting…" : `${j.phase[0].toUpperCase()}${j.phase.slice(1)} on this device…`} · {(j.bytes / 1048576).toFixed(1)} MB</p>}
            </div>
          ))}
          {snap.notice && (
            <div className={cn("flex items-start gap-2 rounded-xl border bg-surface/95 p-3 text-[12.5px] shadow-[var(--shadow)]", snap.notice.tone === "warn" ? "border-warn/60" : "border-line")} data-testid="prepare-notice">
              <p className="flex-1">{snap.notice.text}</p>
              <button type="button" onClick={() => store?.clearNotice()} aria-label="Dismiss" className="text-muted"><X size={14} /></button>
            </div>
          )}
        </div>
      )}
      {active && tool === "measure" && (
        <div className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)]" data-testid="measure-readout">
          {measureReadout ? (
            <span className="num">
              <b>{fmt(measureReadout.total)} mm</b> · ΔX {fmt(measureReadout.d[0])} · ΔY {fmt(measureReadout.d[1])} · ΔZ {fmt(measureReadout.d[2])}
            </span>
          ) : <span className="text-muted">{measure.length ? "Click a second point on a model" : "Click a point on a model"}</span>}
          {measure.length > 0 && measure[measure.length - 1].thickness != null && <span className="num ml-3 text-muted" data-testid="measure-thickness" title="Along the surface normal at the last point: an estimate from one ray, not a minimum wall thickness">Wall ≈ {fmt(measure[measure.length - 1].thickness!)} mm (approx.)</span>}
          {measureReadout && <span className="ml-2 text-[11px] text-faint">exact, between the points</span>}
          <button type="button" className="ml-3 text-muted underline underline-offset-4" onClick={() => setMeasure([])}>Clear</button>
          <button type="button" className="ml-2 text-muted underline underline-offset-4" onClick={() => { setMeasure([]); setTool("move"); }}>Done</button>
        </div>
      )}
      {snap.meshes.some((m) => store?.assets.get(m.assetId)?.preview) && (
        <p className="absolute right-3 bottom-3 z-10 max-w-xs rounded-lg border border-warn/50 bg-surface/95 px-3 py-2 text-[12px] shadow-[var(--shadow)]" role="note" data-testid="mesh-simplified">
          <span className="font-medium">Simplified display:</span> some models are drawn with fewer triangles to fit this device. Measuring, export and slicing use the full mesh.
        </p>
      )}
      {paint.panel && <div className="absolute bottom-3 left-1/2 z-20 w-[min(96%,44rem)] -translate-x-1/2">{paint.panel}</div>}
      {insights.legend}
      {insights.orientPanel}
      {edit.cutPanel}
      {solidTools.panel}
      {active && tool === "pick" && <p className="absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)]" data-testid="pick-hint">Click a flat spot on the model · Esc to cancel</p>}
      {edit.busy && <p className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)]" role="status">{edit.busy}</p>}
      {active && tool === "face" && <p className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)]">Click a face to lay it on the plate · Esc to finish</p>}
    </>
  );

  const inspector: ReactNode = store ? (
    <PrepareInspector
      store={store} snap={snap} ground={ground} setGround={setGround} lockRatio={lockRatio} setLockRatio={setLockRatio}
      snapRot={snapRot} setSnapRot={setSnapRot} snapMove={snapMove} setSnapMove={setSnapMove}
      copies={copies} setCopies={setCopies} spacing={spacing} setSpacing={setSpacing} exportStl={exportStl} tool={tool} setTool={setTool}
      readiness={insights.readiness} meshDetails={insights.details}
      edit={edit} solid={solidTools} allowRotation={allowRotation} setAllowRotation={setAllowRotation} onCalibrate={onCalibrate}
      modelCtx={modelCtx} onPaint={(id, kind) => paint.start(id, kind)}
    />
  ) : null;

  return {
    store, snap, tool, setTool, toolbar, setHints, headerActions, overlays, inspector, importFiles, fitView, appearance, setAppearance, preflightChip: insights.preflightChip, setModelCtx, painting: paint.active,
    openImport: () => importInput.current?.click(),
    dirty: snap.dirty && snap.meshes.length > 0,
    stats: engine ? { triangles: engine.models.drawnTriangles, geometryBytes: engine.models.geometryBytes, objects: engine.models.instanceCount } : null,
  };
}

// ---- Inspector ---------------------------------------------------------------------------

function NumberField({ label, value, onCommit, step = 1, unit, min, testId }: { label: string; value: number; onCommit: (v: number) => void; step?: number; unit?: string; min?: number; testId?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(v) && (min === undefined || v >= min)) onCommit(v);
  };
  return (
    <label className="flex min-w-0 items-center gap-1 rounded-md border border-line bg-surface px-1.5 focus-within:border-ink">
      <span className="font-mono text-[10.5px] text-muted">{label}</span>
      <input inputMode="decimal" className="num h-7 w-full min-w-0 bg-transparent text-right text-[12.5px] outline-none" value={draft ?? fmt(value, step < 1 ? 2 : 1)} data-testid={testId}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setDraft(null); }}
        aria-label={`${label}${unit ? ` (${unit})` : ""}`} />
      {unit && <span className="text-[10.5px] text-faint">{unit}</span>}
    </label>
  );
}

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3">
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[12px] font-medium text-ink-2">{title}</h3>{right}</div>
      {children}
    </section>
  );
}

function PrepareInspector(p: {
  store: PrepareStore; snap: PrepareSnapshot; ground: boolean; setGround: (v: boolean) => void; lockRatio: boolean; setLockRatio: (v: boolean) => void;
  snapRot: number | null; setSnapRot: (v: number | null) => void; snapMove: number | null; setSnapMove: (v: number | null) => void;
  copies: number; setCopies: (n: number) => void; spacing: number; setSpacing: (n: number) => void; exportStl: (w: "selected" | "all") => void;
  tool: PrepareTool; setTool: (t: PrepareTool) => void;
  readiness: ReactNode; meshDetails: ReactNode;
  edit: ReturnType<typeof useEditTools>; solid: ReturnType<typeof useSolidTools>; allowRotation: boolean; setAllowRotation: (v: boolean) => void;
  onCalibrate?: () => void;
  modelCtx: ModelCtx | null; onPaint: (id: string, kind: PaintKind) => void;
}) {
  const { store, snap } = p;
  const sel = snap.selected;
  const one = sel.length === 1 ? sel[0] : null;
  const b = one ? snap.bounds.get(one.id)! : null;
  const size = b ? [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] : null;
  const asset = one ? store.assets.get(one.assetId) : null;
  const a = asset?.analysis;
  const setOne = (t: Transform, label: string) => one && store.setTransforms(new Map([[one.id, p.ground ? dropToPlate(asset!.hull, t) : t]]), label);
  const issuesFor = (id: string) => snap.issues.filter((i) => i.ids.includes(id) && i.code !== "hidden");
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const link = "text-[12px] text-muted underline-offset-4 hover:text-ink hover:underline";
  // The Transform block follows the active tool; other tools keep the last one chosen.
  const [lastTab, setLastTab] = useState<"move" | "rotate" | "scale">("move");
  const tab = p.tool === "move" || p.tool === "rotate" || p.tool === "scale" ? p.tool : lastTab;
  const pickTab = (t: "move" | "rotate" | "scale") => {
    setLastTab(t);
    p.setTool(t);
  };

  return (
    <div data-testid="prepare-inspector">
      <Section title="Objects" right={snap.meshes.length > 0 ? <span className="num text-[12px] text-muted">{snap.meshes.length}</span> : undefined}>
        <ul className="flex max-h-52 flex-col gap-0.5 overflow-y-auto" data-testid="object-list">
          {snap.meshes.length === 0 && <li className="text-[12.5px] text-muted">Nothing on the plate yet.</li>}
          {snap.meshes.map((m) => {
            const on = snap.state.selection.includes(m.id);
            const bad = issuesFor(m.id).some((i) => i.severity === "error");
            return (
              <Fragment key={m.id}>
              <li className={cn("flex items-center gap-1 rounded-md border px-1.5 py-1 text-[12.5px]", on ? "border-accent/50 bg-surface-2" : "border-transparent")}>
                <button type="button" className={cn("min-w-0 flex-1 truncate text-left", !m.visible && "text-muted line-through")} onClick={(e) => store.select(m.id, e.shiftKey || e.metaKey || e.ctrlKey)} aria-pressed={on}>
                  {bad && <span className="mr-1 inline-block size-1.5 rounded-full bg-danger align-middle" aria-label="Has a problem" />}{m.name}
                </button>
                <button type="button" className={cn("hover:text-ink", m.locked ? "text-ink" : "text-faint")} aria-label={m.locked ? `Unlock ${m.name}` : `Lock ${m.name} in place`} title={m.locked ? "Locked: arrange leaves it where it is" : "Lock in place"} aria-pressed={m.locked} onClick={() => store.setLocked(m.id, !m.locked)} data-testid="object-lock">{m.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
                <button type="button" className="text-muted hover:text-ink" aria-label={m.visible ? `Hide ${m.name}` : `Show ${m.name}`} onClick={() => store.setVisible(m.id, !m.visible)}>{m.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
              </li>
              {snap.volumes.filter((v) => v.parentId === m.id).map((v) => (
                <li key={v.id} className={cn("ml-4 flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[12px]", snap.state.selection.includes(v.id) ? "border-accent/50 bg-surface-2" : "border-transparent")} data-testid="volume-item" data-role={v.role}>
                  <span className="size-2 shrink-0 rounded-sm" style={{ background: VOLUME_COLORS[v.role!] }} aria-hidden />
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-ink-2" onClick={() => store.select(v.id)}>{VOLUME_LABELS[v.role!]}{v.overrides && Object.keys(v.overrides).length ? <span className="ml-1 text-accent">·</span> : null}</button>
                  <button type="button" className="text-muted hover:text-ink" aria-label={`Delete ${v.name}`} onClick={() => store.deleteIds([v.id])}><X size={12} /></button>
                </li>
              ))}
              </Fragment>
            );
          })}
        </ul>
        {p.solid.multiButtons && <div className="mt-2 flex flex-wrap gap-1.5" data-testid="multi-tools">{p.solid.multiButtons}</div>}
        {snap.meshes.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <button type="button" className={link} onClick={() => store.selectAll()}>Select all</button>
            <button type="button" className={cn(link, "inline-flex items-center gap-1")} onClick={() => store.arrange(p.spacing, false, { allowRotation: p.allowRotation })} title={`Pack the plate by footprint, ${p.spacing} mm apart`} data-testid="arrange"><LayoutGrid size={13} /> Arrange</button>
            <button type="button" className={cn(link, "inline-flex items-center gap-1")} onClick={() => p.exportStl(sel.length ? "selected" : "all")} title="Download the prepared geometry as STL (not printer-ready G-code)" data-testid="export-stl">
              <Download size={13} /> {sel.length && sel.length < snap.meshes.length ? "Export selected" : "Export STL"}
            </button>
            <button type="button" className={link} data-testid="clear-plate" onClick={() => {
              if (window.confirm("Clear the plate? This removes every model and the undo history. The files on your device aren't affected.")) store.clear();
            }}>Clear plate</button>
          </div>
        )}
        {snap.meshes.length > 0 && (
          <details className="mt-2 text-[12px]" data-testid="arrange-options">
            <summary className="cursor-pointer text-muted">Arrange options</summary>
            <div className="mt-1.5 flex flex-col gap-1.5">
              <label className="flex items-center gap-2 text-muted">Gap
                <input type="number" min={0} max={50} value={p.spacing} onChange={(e) => p.setSpacing(Math.max(0, Math.min(50, Number(e.target.value) || 0)))} className="num h-7 w-14 rounded-md border border-line bg-surface px-1 text-right text-ink" aria-label="Arrange spacing (mm)" /> mm</label>
              <label className="flex items-center gap-2 text-ink-2"><input type="checkbox" checked={p.allowRotation} onChange={(e) => p.setAllowRotation(e.target.checked)} data-testid="arrange-rotate" /> Rotate objects to fit better</label>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={btn} disabled={!sel.length} onClick={() => store.arrange(p.spacing, true, { allowRotation: p.allowRotation })}>Arrange selected</button>
                <button type="button" className={btn} onClick={() => store.arrange(p.spacing, false, { allowRotation: p.allowRotation, overflow: true })} data-testid="arrange-overflow">Arrange onto more plates</button>
              </div>
              <p className="text-[11px] text-muted">Packs by each object&apos;s real footprint inside the printable area, around excluded regions and locked objects. What can&apos;t fit is named, never overlapped.</p>
            </div>
          </details>
        )}
        <div className="mt-2 flex items-center gap-1.5 text-[12px]">
          <Shapes size={13} className="text-muted" aria-hidden />
          <select className="h-7 rounded-md border border-line bg-surface px-1.5 text-[12px]" value="" aria-label="Add a shape" data-testid="add-shape"
            onChange={(e) => { const k = e.target.value; if (k === "calibration") p.onCalibrate?.(); else if (k) store.addShape(k as (typeof SHAPES)[number]["id"]); }}>
            <option value="">Add a shape…</option>
            {SHAPES.map((x) => <option key={x.id} value={x.id}>{x.label} (20 mm)</option>)}
            {p.onCalibrate && <option value="calibration">Calibration test…</option>}
          </select>
        </div>
        {snap.meshes.length > 0 && sel.length === 0 && <p className="mt-2 text-[12px] text-muted" title="Shortcuts: V M R S F D A U, Del, ⌘A, ⌘D, ⌘Z, ⇧⌘Z">Click a model to select it; Shift-click to add more.</p>}
      </Section>

      {sel.length > 1 && (
        <Section title={`${sel.length} selected`}>
          <p className="text-[12.5px] text-muted">Drag the arrows to move them together. Rotation and scale apply to one object at a time; these act on each.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" className={btn} onClick={() => store.dropToPlate()}><ArrowDownToLine size={14} /> Drop</button>
            <button type="button" className={btn} onClick={() => store.centreOnPlate()}>Centre</button>
            <button type="button" className={btn} onClick={() => store.rotateBy(2, 90, p.ground)}>Rotate 90° Z</button>
            <button type="button" className={btn} onClick={() => store.duplicate(1)}><Copy size={14} /> Duplicate</button>
            <button type="button" className={btn} onClick={() => store.deleteSelected()}><Trash2 size={14} /> Delete</button>
          </div>
          <MoveToPlate store={store} snap={snap} ids={sel.map((m) => m.id)} />
        </Section>
      )}

      {one && b && size && a && asset && (
        <>
          <section className="border-b border-line px-4 py-3.5">
            <input className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[13px] font-medium" defaultValue={one.name} key={one.id + one.name} aria-label="Object name"
              onBlur={(e) => store.rename(one.id, e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} data-testid="object-name" />
            <p className="num mt-2 text-[13px]" data-testid="object-size">{fmt(size[0])} × {fmt(size[1])} × {fmt(size[2])} mm</p>
            {issuesFor(one.id).map((i) => <p key={i.code + i.ids.join()} className={cn("mt-1.5 text-[12px]", i.severity === "error" ? "text-danger" : "text-warn")} role="note">{i.message}</p>)}
          </section>

          <Section title="Transform" right={<button type="button" className={link} onClick={() => store.resetTransform(tab === "move" ? "position" : tab === "rotate" ? "rotation" : "scale")}>Reset</button>}>
            <div className="mb-2.5 flex rounded-lg border border-line bg-sunken p-0.5" role="tablist" aria-label="Transform">
              {(["move", "rotate", "scale"] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => pickTab(t)} data-testid={`transform-${t}`}
                  className={cn("flex-1 rounded-md px-2 py-1 text-[12px] font-medium capitalize", tab === t ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>{t}</button>
              ))}
            </div>
            {tab === "move" && (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  <NumberField label="X" unit="mm" value={one.transform.position[0]} testId="pos-x" onCommit={(v) => setOne({ ...one.transform, position: [v, one.transform.position[1], one.transform.position[2]] }, "Move X")} />
                  <NumberField label="Y" unit="mm" value={one.transform.position[1]} testId="pos-y" onCommit={(v) => setOne({ ...one.transform, position: [one.transform.position[0], v, one.transform.position[2]] }, "Move Y")} />
                  <NumberField label="Z↓" unit="mm" value={b.min[2]} testId="pos-z" onCommit={(v) => store.setTransforms(new Map([[one.id, { ...one.transform, position: [one.transform.position[0], one.transform.position[1], one.transform.position[2] + (v - b.min[2])] }]]), "Move Z")} />
                </div>
                <p className="mt-1 text-[11.5px] text-muted">X/Y: object centre · Z: lowest point above the plate</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button type="button" className={btn} onClick={() => store.dropToPlate()}><ArrowDownToLine size={14} /> Drop to plate</button>
                  <button type="button" className={btn} onClick={() => store.centreOnPlate()}>Centre</button>
                  <select value={p.snapMove ?? 0} onChange={(e) => p.setSnapMove(Number(e.target.value) || null)} className="h-8 rounded-lg border border-line bg-surface px-1.5 text-[12px]" aria-label="Move snapping">
                    <option value={0}>Free move</option><option value={1}>Snap 1 mm</option><option value={5}>Snap 5 mm</option><option value={10}>Snap 10 mm</option>
                  </select>
                </div>
              </>
            )}
            {tab === "rotate" && (
              <>
                <div className="flex flex-col gap-1.5">
                  {(["X", "Y", "Z"] as const).map((ax, k) => (
                    <div key={ax} className="flex items-center gap-1.5">
                      <div className="min-w-0 flex-1">
                        <NumberField label={ax} unit="°" value={one.transform.rotationDeg[k]} testId={`rot-${ax.toLowerCase()}`}
                          onCommit={(v) => { const r = [...one.transform.rotationDeg] as Vec3; r[k] = v; setOne({ ...one.transform, rotationDeg: r }, `Rotate ${ax}`); }} />
                      </div>
                      <button type="button" className={cn(btn, "w-8 justify-center px-0")} onClick={() => store.rotateBy(k as 0 | 1 | 2, -90, p.ground)} aria-label={`Rotate −90° about ${ax}`} title={`−90° about ${ax}`}><RotateCcw size={14} /></button>
                      <button type="button" className={cn(btn, "w-8 justify-center px-0")} onClick={() => store.rotateBy(k as 0 | 1 | 2, 90, p.ground)} aria-label={`Rotate +90° about ${ax}`} title={`+90° about ${ax}`}><RotateCw size={14} /></button>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.ground} onChange={(e) => p.setGround(e.target.checked)} /> Keep on plate</label>
                  <select value={p.snapRot ?? 0} onChange={(e) => p.setSnapRot(Number(e.target.value) || null)} className="h-7 rounded-md border border-line bg-surface px-1.5" aria-label="Rotation snapping">
                    <option value={0}>Free rotation</option><option value={15}>Snap 15°</option><option value={90}>Snap 90°</option>
                  </select>
                </div>
              </>
            )}
            {tab === "scale" && (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["X", "Y", "Z"] as const).map((ax, k) => (
                    <NumberField key={ax} label={ax} unit="%" min={0.1} value={one.transform.scale[k] * 100} testId={`scale-${ax.toLowerCase()}`}
                      onCommit={(v) => {
                        if (v <= 0) return;
                        const f = v / 100;
                        const sc = p.lockRatio ? one.transform.scale.map((x) => (x * f) / one.transform.scale[k]) as Vec3 : (one.transform.scale.map((x, i) => (i === k ? f : x)) as Vec3);
                        setOne({ ...one.transform, scale: sc }, `Scale ${p.lockRatio ? "" : ax}`.trim());
                      }} />
                  ))}
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                  {(["W", "D", "H"] as const).map((ax, k) => (
                    <NumberField key={ax} label={ax} unit="mm" min={0.01} value={size[k]} testId={`size-${ax.toLowerCase()}`}
                      onCommit={(v) => {
                        if (v <= 0 || size[k] <= 0) return;
                        const f = v / size[k];
                        const sc = p.lockRatio ? one.transform.scale.map((x) => x * f) as Vec3 : (one.transform.scale.map((x, i) => (i === k ? x * f : x)) as Vec3);
                        setOne({ ...one.transform, scale: sc }, `Resize ${p.lockRatio ? "" : ax}`.trim());
                      }} />
                  ))}
                </div>
                <p className="mt-1 text-[11.5px] text-muted">W/D/H: resulting size on the plate.</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button type="button" className={btn} onClick={() => p.setLockRatio(!p.lockRatio)} aria-pressed={p.lockRatio}>{p.lockRatio ? <Lock size={14} /> : <Unlock size={14} />} {p.lockRatio ? "Uniform" : "Per axis"}</button>
                  <button type="button" className={btn} onClick={() => store.fitToVolume()}>Fit to volume</button>
                </div>
                {size.every((v) => v < 3) && <p className="mt-1.5 text-[12px] text-warn">This is under 3 mm: the file may have been saved in cm or inches (Details › Units).</p>}
              </>
            )}
          </Section>

          {one.role ? (
            <VolumePanel store={store} one={one} base={p.modelCtx?.settings ?? null} onPaint={(k) => p.onPaint(one.id, k)} />
          ) : (<>
          <section className="border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <input type="number" min={1} max={50} value={p.copies} onChange={(e) => p.setCopies(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} className="num h-8 w-14 rounded-md border border-line bg-surface px-1.5 text-right text-[12.5px]" aria-label="Number of copies" />
              <button type="button" className={btn} onClick={() => store.duplicate(p.copies)} data-testid="duplicate"><Copy size={14} /> Duplicate</button>
              <button type="button" className={btn} onClick={() => store.deleteSelected()}><Trash2 size={14} /> Delete</button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="edit-tools">
              <button type="button" className={btn} onClick={() => { p.edit.startCut(); p.setTool("cut"); }} data-testid="cut-start"><Scissors size={14} /> Cut</button>
              <span className="flex items-center gap-0.5 rounded-lg border border-line p-0.5" role="group" aria-label="Mirror">
                <FlipHorizontal2 size={14} className="mx-1 text-muted" aria-hidden />
                {(["X", "Y", "Z"] as const).map((ax, k) => <button key={ax} type="button" className="h-7 rounded-md px-2 text-[12px] font-medium hover:bg-surface-2" onClick={() => p.edit.mirror(k as 0 | 1 | 2)} aria-label={`Mirror across ${ax}`} data-testid={`mirror-${ax.toLowerCase()}`}>{ax}</button>)}
              </span>
              {a.components > 1 && <button type="button" className={btn} onClick={p.edit.split} data-testid="split"><Split size={14} /> Split into {a.components} objects</button>}
              {p.solid.singleButtons}
            </div>
            <MoveToPlate store={store} snap={snap} ids={[one.id]} />
          </section>

          <ObjectModelPanel store={store} one={one} volumes={snap.volumes.filter((v) => v.parentId === one.id)} base={p.modelCtx?.settings ?? null}
            limits={p.modelCtx && size ? { min: p.modelCtx.layerMin, max: p.modelCtx.layerMax, first: p.modelCtx.settings.firstLayerHeight, height: +size[2].toFixed(4) } : null}
            world={() => (asset ? toWorld(asset.positions, matrixOf(one.transform).elements) : null)} onPaint={(k) => p.onPaint(one.id, k)} />

          {p.readiness}

          <details className="border-b border-line px-4 py-3 text-[12.5px]" data-testid="object-details">
            <summary className="cursor-pointer text-ink-2">Details <span className="num text-muted">· {a.triangles.toLocaleString("en")} triangles</span></summary>
            <p className="mt-2 text-muted">{asset.fileName} · {asset.format.toUpperCase()}{asset.unit === "unknown" ? " · units assumed mm" : ""}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <dt className="text-muted">Triangles</dt><dd className="num text-right">{a.triangles.toLocaleString("en")}{asset.preview ? ` (drawn ${(asset.preview.length / 9).toLocaleString("en")})` : ""}</dd>
              <dt className="text-muted">Vertices</dt><dd className="num text-right">{a.vertices.toLocaleString("en")}</dd>
              <dt className="text-muted">Surface</dt><dd className="num text-right">{fmt((a.surfaceAreaMm2 * one.transform.scale[0] * one.transform.scale[1]) / 100, 1)} cm²{one.transform.scale.some((x) => x !== 1) ? " (approx.)" : ""}</dd>
              <dt className="text-muted">Solid volume</dt>
              <dd className="num text-right" data-testid="mesh-volume">{a.closed ? `${fmt((a.volumeMm3 * one.transform.scale[0] * one.transform.scale[1] * one.transform.scale[2]) / 1000, 2)} cm³` : "— (not closed)"}</dd>
              <dt className="text-muted">Pieces</dt><dd className="num text-right">{a.components}</dd>
            </dl>
            {p.meshDetails}
            <p className="mt-1.5 text-[11.5px] text-muted">Volume is geometry, not filament use: that depends on walls, infill and supports and is known only after slicing.</p>
            <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">Units
              <select className="h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink" value="" aria-label="Convert units"
                onChange={(e) => { const f = Number(e.target.value); if (f) store.convertUnits(f); }}>
                <option value="">The file was in…</option>
                <option value={10}>cm (×10)</option>
                <option value={25.4}>inches (×25.4)</option>
                <option value={1000}>metres (×1000)</option>
                <option value={0.1}>0.1 mm (÷10)</option>
              </select>
            </label>
            <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">Arrange gap
              <input type="number" min={0} max={50} value={p.spacing} onChange={(e) => p.setSpacing(Math.max(0, Math.min(50, Number(e.target.value) || 0)))} className="num h-7 w-14 rounded-md border border-line bg-surface px-1 text-right text-ink" aria-label="Arrange spacing (mm)" /> mm
            </label>
          </details>
          {asset.warnings.map((w) => <p key={w} className="border-b border-line px-4 py-2 text-[12px] text-warn">{w}</p>)}
          </>)}
        </>
      )}

      {snap.issues.length > 0 && (
        <Section title="Plate checks">
          <ul className="flex flex-col gap-1" data-testid="plate-issues">
            {snap.issues.map((i) => <li key={i.code + i.ids.join()} className={cn("text-[12px]", i.severity === "error" ? "text-danger" : i.severity === "warn" ? "text-warn" : "text-muted")}>{i.message}</li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** Moves objects to another plate (or a new one). */
function MoveToPlate({ store, snap, ids }: { store: PrepareStore; snap: PrepareSnapshot; ids: string[] }) {
  const others = snap.state.plates.filter((pl) => pl.id !== snap.state.activePlate);
  return (
    <label className="mt-2 flex items-center gap-2 text-[12px] text-muted">Move to
      <select className="h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink" value="" aria-label="Move to plate" data-testid="move-to-plate"
        onChange={(e) => {
          const v = e.target.value;
          if (v === "new") { const before = new Set(store.getSnapshot().state.plates.map((x) => x.id)); store.addPlate(); const created = store.getSnapshot().state.plates.find((x) => !before.has(x.id)); store.setActivePlate(snap.state.activePlate); if (created) store.moveToPlate(ids, created.id); }
          else if (v) store.moveToPlate(ids, v);
        }}>
        <option value="">a plate…</option>
        {others.map((pl) => <option key={pl.id} value={pl.id}>{pl.name} ({snap.allMeshes.filter((m) => plateOf(snap.state, m) === pl.id).length})</option>)}
        <option value="new">New plate</option>
      </select>
    </label>
  );
}

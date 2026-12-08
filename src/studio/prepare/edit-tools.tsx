"use client";

import { emitStudio } from "../learn/events";
import { metricPlane, solidInput, useCutConnectors } from "./connectors-ui";
import { inPractice } from "@/lib/local-store";

/**
 * v2.0 editing tools for Prepare: the Cut tool (a plane placed and turned in the viewport, a
 * clipped preview, capped pieces computed in a worker), split into objects and mirror, and the
 * plate switcher. Geometry is computed on copies off the main thread; the store applies the
 * results as single undo steps.
 */
import { ChevronDown, ChevronLeft, ChevronRight, Copy, FlaskConical, Layers, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Euler, Quaternion, Vector3 } from "three";
import { cn } from "@/components/ui/cn";
import type { CutResult } from "@/lib/mesh/edit";
import { linearOf } from "@/lib/mesh/overhang";
import type { Vec3 } from "@/lib/mesh/types";
import type { StudioEngine } from "../engine/engine";
import { Cancelled, GeometryClient } from "./geometry-client";
import type { PrepareSnapshot, PrepareStore } from "./store";
import { plateOf } from "../scene/workspace";

const D2R = Math.PI / 180;
type Keep = "both" | "below" | "above";

export interface CutState {
  entityId: string;
  position: Vec3;
  quaternion: [number, number, number, number];
  keep: Keep;
  layFlat: boolean;
  mode: "translate" | "rotate";
  status: "editing" | "running" | "review" | "error";
  result?: CutResult;
  message?: string;
}

const qFromNormal = (n: Vec3): [number, number, number, number] => {
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...n).normalize());
  return [q.x, q.y, q.z, q.w];
};
const normalOf = (q: [number, number, number, number]): Vec3 => new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...q)).toArray() as Vec3;

export function useEditTools({ store, snap, engine, active }: { store: PrepareStore | null; snap: PrepareSnapshot; engine: StudioEngine | null; active: boolean }) {
  const client = useMemo(() => (store ? new GeometryClient() : null), [store]);
  useEffect(() => () => client?.dispose(), [client]);
  const one = snap.selected.length === 1 && !snap.selected[0].role ? snap.selected[0] : null;
  const [cut, setCut] = useState<CutState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const job = useRef<{ cancel: () => void } | null>(null);

  // ---- Cut --------------------------------------------------------------------------------------
  const startCut = useCallback(() => {
    emitStudio({ type: "tool-used", tool: "cut" }, inPractice() ? "practice" : "main");
    if (!store || !one) return;
    const b = snap.bounds.get(one.id)!;
    const c: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    setCut({ entityId: one.id, position: c, quaternion: qFromNormal([0, 0, 1]), keep: "both", layFlat: true, mode: "translate", status: "editing" });
  }, [store, one, snap.bounds]);
  const cancelCut = useCallback(() => {
    job.current?.cancel();
    job.current = null;
    setCut(null);
  }, []);
  // A different selection or leaving Prepare ends the tool.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- end a stale tool session
    if (cut && (!active || one?.id !== cut.entityId)) cancelCut();
  }, [active, one, cut, cancelCut]);

  const size = useMemo(() => {
    if (!cut) return 0;
    const b = snap.bounds.get(cut.entityId);
    return b ? Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.35 + 10 : 0;
  }, [cut, snap.bounds]);
  useEffect(() => {
    if (!engine) return;
    engine.models.setCut(cut && active ? { entityId: cut.entityId, position: cut.position, quaternion: cut.quaternion, size, keep: cut.keep } : null);
    engine.requestRender();
  }, [engine, cut, size, active]);

  /** The gizmo moved the plane (printer coordinates). */
  const movePlane = useCallback((position: Vec3, quaternion: [number, number, number, number]) => {
    setCut((c) => (c ? { ...c, position, quaternion, status: c.status === "review" ? "editing" : c.status, result: undefined } : c));
  }, []);
  const setNormal = (n: Vec3) => setCut((c) => (c ? { ...c, quaternion: qFromNormal(n), status: "editing", result: undefined } : c));
  const setOffset = (v: number) => setCut((c) => {
    if (!c) return c;
    // Move along the normal to `v` mm from the object's lowest point (for a horizontal plane: the height).
    const b = snap.bounds.get(c.entityId)!;
    const n = normalOf(c.quaternion);
    const c0: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const lo = Math.min(...[0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => n[0] * [b.min[0], b.max[0]][i] + n[1] * [b.min[1], b.max[1]][j] + n[2] * [b.min[2], b.max[2]][k]))));
    const along = n[0] * c0[0] + n[1] * c0[1] + n[2] * c0[2];
    const delta = lo + v - along;
    return { ...c, position: [c0[0] + n[0] * delta, c0[1] + n[1] * delta, c0[2] + n[2] * delta], status: "editing", result: undefined };
  });
  const offsetOf = (c: CutState) => {
    const b = snap.bounds.get(c.entityId);
    if (!b) return { value: 0, max: 0 };
    const n = normalOf(c.quaternion);
    const proj = [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => n[0] * [b.min[0], b.max[0]][i] + n[1] * [b.min[1], b.max[1]][j] + n[2] * [b.min[2], b.max[2]][k])));
    const lo = Math.min(...proj), hi = Math.max(...proj);
    return { value: n[0] * c.position[0] + n[1] * c.position[1] + n[2] * c.position[2] - lo, max: hi - lo };
  };

  const apply = useCallback((c: CutState, r: CutResult) => {
    if (!store) return;
    const e = store.entity(c.entityId);
    if (!e) return;
    const nW = normalOf(c.quaternion);
    // The plane's normal in mesh coordinates (covector: Lᵀ n), for laying pieces on their cut faces.
    const L = linearOf(e.transform.rotationDeg, e.transform.scale);
    const nL: Vec3 = [L[0] * nW[0] + L[3] * nW[1] + L[6] * nW[2], L[1] * nW[0] + L[4] * nW[1] + L[7] * nW[2], L[2] * nW[0] + L[5] * nW[1] + L[8] * nW[2]];
    const neg: Vec3 = [-nL[0], -nL[1], -nL[2]];
    const pieces = [
      ...(r.below && c.keep !== "above" ? [{ piece: r.below, name: `${e.name} (A)`, layFlat: c.layFlat ? nL : undefined }] : []),
      ...(r.above && c.keep !== "below" ? [{ piece: r.above, name: `${e.name} (B)`, layFlat: c.layFlat ? neg : undefined }] : []),
    ];
    store.replaceWithPieces(c.entityId, pieces, c.keep === "both" ? `Cut ${e.name}` : `Cut ${e.name} (keep one side)`, "cut", { provenance: { op: "cut", from: [e.name], detail: c.keep === "both" ? "Plane cut" : "Plane cut, one side kept" } });
    setCut(null);
  }, [store]);

  const cutEntity = cut && store ? store.entity(cut.entityId) ?? null : null;
  const planeW = useMemo(() => (cut ? { entityId: cut.entityId, normal: normalOf(cut.quaternion), point: cut.position } : null), [cut]);
  const setGhosts = useCallback((g: { positions: Float32Array; color?: string }[]) => { engine?.models.setGhosts(g); engine?.requestRender(); }, [engine]);
  const connectors = useCutConnectors({ store, entity: cutEntity, plane: planeW, enabled: !!cut && active && cut.keep === "both" && cut.status !== "running", setGhosts });

  /** v2.11: the cut with connectors runs on solids (watertight pieces, sockets, dowels). */
  const runConnected = useCallback(() => {
    if (!store || !cut || !cutEntity || !planeW) return;
    const obj = solidInput(connectors.client(), store, cutEntity);
    if (!obj) return;
    const { normal, d } = metricPlane(cutEntity, planeW);
    setCut({ ...cut, status: "running" });
    const specs = connectors.specs;
    const j = connectors.client().run({ op: "connect", obj, normal, d, specs, preview: false });
    job.current = j;
    j.promise.then((r) => {
      job.current = null;
      if (!r.below || !r.above || r.report.issues.length) { setCut((c) => (c ? { ...c, status: "error", message: r.report.issues[0]?.text ?? "The cut didn't produce two parts." } : c)); return; }
      const e = cutEntity;
      const L = linearOf(e.transform.rotationDeg, e.transform.scale);
      const nL: Vec3 = [L[0] * normal[0] + L[3] * normal[1] + L[6] * normal[2], L[1] * normal[0] + L[4] * normal[1] + L[7] * normal[2], L[2] * normal[0] + L[5] * normal[1] + L[8] * normal[2]];
      const neg: Vec3 = [-nL[0], -nL[1], -nL[2]];
      const detail = `${specs.length} × ${connectors.kindLabel.toLowerCase()} ${specs[0].size} mm, clearance ${specs[0].clearance} mm`;
      store.replaceWithPieces(e.id, [
        { piece: r.below, name: `${e.name} (A)`, layFlat: cut.layFlat ? nL : undefined },
        { piece: r.above, name: `${e.name} (B)`, layFlat: cut.layFlat ? neg : undefined },
      ], `Cut ${e.name} with connectors`, "cutc", { provenance: { op: "connectors", from: [e.name], detail, connectors: specs }, loose: r.dowels.map((p, i) => ({ piece: p, name: `Dowel ${i + 1}` })) });
      emitStudio({ type: "tool-used", tool: "connectors" }, inPractice() ? "practice" : "main");
      setCut(null);
    }, (err: Error) => {
      job.current = null;
      if (!(err instanceof Cancelled) && err.message !== "cancelled") setCut((c) => (c ? { ...c, status: "error", message: err.message } : c));
    });
  }, [store, cut, cutEntity, planeW, connectors]);

  const runCut = useCallback(() => {
    if (!client || !store || !cut) return;
    if (connectors.specs.length && cut.keep === "both") return runConnected();
    const e = store.entity(cut.entityId), a = e && store.assets.get(e.assetId);
    if (!e || !a) return;
    // World plane n·x = n·P → mesh coordinates: (Lᵀn)·p = n·(P − T).
    const nW = normalOf(cut.quaternion);
    const L = linearOf(e.transform.rotationDeg, e.transform.scale);
    const nL: Vec3 = [L[0] * nW[0] + L[3] * nW[1] + L[6] * nW[2], L[1] * nW[0] + L[4] * nW[1] + L[7] * nW[2], L[2] * nW[0] + L[5] * nW[1] + L[8] * nW[2]];
    const T = e.transform.position;
    const d = nW[0] * (cut.position[0] - T[0]) + nW[1] * (cut.position[1] - T[1]) + nW[2] * (cut.position[2] - T[2]);
    setCut({ ...cut, status: "running" });
    const j = client.run({ op: "cut", positions: a.positions.slice(), normal: nL, d });
    job.current = j;
    j.promise.then((r) => {
      job.current = null;
      if (!r.below || !r.above) { setCut((c) => (c ? { ...c, status: "error", message: "The plane doesn't cross the object: move it into the model." } : c)); return; }
      const bad = [r.below, r.above].filter((p) => a.analysis.closed && !p.analysis.closed).length;
      if (r.problems.length || bad) setCut((c) => (c ? { ...c, status: "review", result: r } : c));
      else apply(cut, r);
    }, (err: Error) => {
      if (!(err instanceof Cancelled)) setCut((c) => (c ? { ...c, status: "error", message: err.message } : c));
    });
  }, [client, store, cut, apply, connectors.specs.length, runConnected]);

  const btn = "h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const primary = "h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
  const seg = <T extends string>(label: string, value: T, set: (v: T) => void, opts: { v: T; label: string }[], testid: string) => (
    <div className="flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label={label} data-testid={testid}>
      {opts.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => set(o.v)}
          className={cn("flex-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium", value === o.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>{o.label}</button>
      ))}
    </div>
  );
  const cutPanel: ReactNode = cut && active ? (() => {
    const off = offsetOf(cut);
    const n = normalOf(cut.quaternion);
    const dir = Math.abs(n[2]) > 0.999 ? "z" : Math.abs(n[0]) > 0.999 ? "x" : Math.abs(n[1]) > 0.999 ? "y" : "custom";
    return (
      <div className="absolute bottom-3 left-1/2 z-20 w-[min(94%,25rem)] -translate-x-1/2 rounded-xl border border-line bg-surface/97 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="dialog" aria-label="Cut" data-testid="cut-panel">
        <div className="mb-2 flex items-center justify-between">
          <p className="font-medium">Cut {store?.entity(cut.entityId)?.name}</p>
          <button type="button" onClick={cancelCut} aria-label="Cancel cut" className="text-muted hover:text-ink"><X size={15} /></button>
        </div>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
          <span className="text-muted">Plane</span>
          {seg("Plane direction", dir, (v) => v !== "custom" && setNormal(v === "z" ? [0, 0, 1] : v === "x" ? [1, 0, 0] : [0, 1, 0]), [{ v: "z", label: "Horizontal" }, { v: "x", label: "Across X" }, { v: "y", label: "Across Y" }, { v: "custom", label: "Tilted" }], "cut-direction")}
          <span className="text-muted">Position</span>
          <div className="flex items-center gap-2">
            <input type="range" min={0} max={Math.max(0.1, off.max)} step={0.1} value={Math.min(off.max, Math.max(0, off.value))} onChange={(e) => setOffset(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" aria-label="Cut position (mm)" data-testid="cut-offset" />
            <input inputMode="decimal" className="num h-7 w-16 rounded-md border border-line bg-surface px-1.5 text-right" value={off.value.toFixed(1)} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setOffset(v); }} aria-label="Cut position in mm" data-testid="cut-offset-mm" />
          </div>
          <span className="text-muted">Move with</span>
          {seg("Gizmo", cut.mode, (v) => setCut({ ...cut, mode: v }), [{ v: "translate", label: "Move" }, { v: "rotate", label: "Rotate" }], "cut-gizmo")}
          <span className="text-muted">Keep</span>
          {seg("Keep", cut.keep, (v) => setCut({ ...cut, keep: v, status: "editing" }), [{ v: "both", label: "Both parts" }, { v: "above", label: "Upper" }, { v: "below", label: "Lower" }], "cut-keep")}
        </div>
        <label className="mt-2 flex items-center gap-2 text-ink-2"><input type="checkbox" checked={cut.layFlat} onChange={(e) => setCut({ ...cut, layFlat: e.target.checked })} /> Place parts on their cut faces</label>
        {connectors.section}
        {cut.keep !== "both" && <p className="mt-1 text-[11px] text-faint">Connectors need both parts: choose Keep both parts to add them.</p>}
        {cutEntity && (cutEntity.paint || cutEntity.ranges?.length || cutEntity.layerProfile?.length) ? <p className="mt-1 text-[11px] text-warn" data-testid="cut-annotations">The parts won&apos;t keep this object&apos;s painting, height ranges or layer profile (they belong to the whole object).</p> : null}
        {cut.status === "running" && <p className="mt-2 flex items-center gap-2 text-muted"><Loader2 size={13} className="animate-spin" /> Cutting and closing the cut surface…</p>}
        {cut.status === "error" && <p className="mt-2 text-danger" role="alert">{cut.message}</p>}
        {cut.status === "review" && cut.result && (
          <div className="mt-2 rounded-lg border border-warn/50 bg-warn-soft p-2 text-warn" data-testid="cut-problems">
            {cut.result.problems.map((p) => <p key={p}>{p}</p>)}
            {!cut.result.problems.length && <p>A part isn&apos;t a closed solid after the cut.</p>}
            <p className="mt-1 text-ink-2">Slicers may mis-handle an open surface. Apply anyway, or move the plane.</p>
          </div>
        )}
        <p className="mt-2 text-[11px] text-muted">The parts keep the model&apos;s size; the cut surface is closed so each part is solid. Undo restores the original.</p>
        <div className="mt-2.5 flex justify-end gap-2">
          <button type="button" className={btn} onClick={cancelCut}>Cancel</button>
          {cut.status === "review" && cut.result
            ? <button type="button" className={primary} onClick={() => apply(cut, cut.result!)} data-testid="cut-apply-anyway">Apply anyway</button>
            : <button type="button" className={primary} disabled={cut.status === "running" || (cut.keep === "both" && connectors.blocking)} onClick={runCut} data-testid="cut-apply">{connectors.specs.length && cut.keep === "both" ? "Cut with connectors" : "Cut"}</button>}
        </div>
      </div>
    );
  })() : null;

  // ---- split, mirror ----------------------------------------------------------------------------
  const split = useCallback(() => {
    if (!client || !store || !one) return;
    const a = store.assets.get(one.assetId);
    if (!a || a.analysis.components < 2) return;
    setBusy("Splitting…");
    const j = client.run({ op: "split", positions: a.positions.slice() });
    job.current = j;
    j.promise.then((pieces) => {
      store.replaceWithPieces(one.id, pieces.map((piece, i) => ({ piece, name: `${one.name} (${i + 1})` })), `Split ${one.name}`, "split", { keepPlacement: true });
    }, (e: Error) => { if (!(e instanceof Cancelled)) store.notify("warn", e.message); }).finally(() => { setBusy(null); job.current = null; });
  }, [client, store, one]);
  const mirror = useCallback((axis: 0 | 1 | 2) => {
    if (!client || !store || !one) return;
    const a = store.assets.get(one.assetId);
    if (!a) return;
    setBusy("Mirroring…");
    const j = client.run({ op: "mirror", positions: a.positions.slice(), lin: linearOf(one.transform.rotationDeg, one.transform.scale), axis });
    j.promise.then((p) => store.replaceGeometry(one.id, p, `Mirror ${"XYZ"[axis]}`, `mirror${"xyz"[axis]}`), () => {}).finally(() => setBusy(null));
  }, [client, store, one]);

  return { cut, startCut, cancelCut, movePlane, cutPanel, gizmoPose: cut && cut.status !== "running" ? { position: cut.position, quaternion: cut.quaternion, mode: cut.mode } : null, split, mirror, busy };
}

// ---- plates --------------------------------------------------------------------------------------

export interface PlateSlicing {
  status: (id: string) => "empty" | "none" | "current" | "outdated";
  sliceAll: () => void;
  batch: { done: number; total: number } | null;
  canSliceAll: boolean;
  canDownloadAll: boolean;
  requestDownloadAll: () => void;
  count: number;
  /** Opens the calibration dialog (v2.3), when slicing is available. */
  openCalibration?: () => void;
  /** Opens Spoolroom Lab (v2.4). */
  openLab?: () => void;
}

/** Compact plate switcher (top right of the viewport in Prepare). */
export function PlateBar({ store, snap, slicing }: { store: PrepareStore; snap: PrepareSnapshot; slicing: PlateSlicing | null }) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setRenaming(null); } };
    window.addEventListener("pointerdown", down);
    return () => window.removeEventListener("pointerdown", down);
  }, [open]);
  const { plates, activePlate } = snap.state;
  const i = plates.findIndex((p) => p.id === activePlate);
  const count = (id: string) => snap.allMeshes.filter((m) => plateOf(snap.state, m) === id).length;
  const dot = (id: string) => {
    const st = slicing?.status(id) ?? "none";
    return <span className={cn("size-1.5 shrink-0 rounded-full", st === "current" ? "bg-ok" : st === "outdated" ? "bg-warn" : st === "empty" ? "bg-line-strong" : "bg-faint")} title={st === "current" ? "Sliced" : st === "outdated" ? "Changed since sliced" : st === "empty" ? "Empty" : "Not sliced"} aria-hidden />;
  };
  const go = (k: number) => store.setActivePlate(plates[(k + plates.length) % plates.length].id);
  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-surface-2 disabled:opacity-40";
  return (
    <div ref={ref} className="absolute top-3 right-3 z-10" data-testid="plate-bar">
      <div className="flex items-center gap-0.5 rounded-xl border border-line bg-surface/92 p-0.5 shadow-[var(--shadow)] backdrop-blur">
        {plates.length > 1 && <button type="button" className="flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2" onClick={() => go(i - 1)} aria-label="Previous plate"><ChevronLeft size={15} /></button>}
        <button type="button" className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium hover:bg-surface-2" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Plates" data-testid="plate-menu">
          <Layers size={14} className="text-muted" />{dot(activePlate)}<span className="max-w-32 truncate" data-testid="plate-name">{plates[i]?.name}</span>
          {plates.length > 1 && <span className="num text-muted">{i + 1}/{plates.length}</span>}<ChevronDown size={13} className="text-muted" />
        </button>
        {plates.length > 1 && <button type="button" className="flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2" onClick={() => go(i + 1)} aria-label="Next plate"><ChevronRight size={15} /></button>}
      </div>
      {open && (
        <div className="absolute top-full right-0 mt-1.5 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow)]" role="menu" data-testid="plate-popover">
          <ul className="max-h-60 overflow-y-auto">
            {plates.map((p) => (
              <li key={p.id} className={cn("flex items-center gap-1 rounded-md", p.id === activePlate && "bg-surface-2")}>
                {renaming === p.id ? (
                  <input autoFocus defaultValue={p.name} className="m-1 h-7 min-w-0 flex-1 rounded border border-line bg-surface px-1.5 text-[12.5px]" aria-label="Plate name"
                    onBlur={(e) => { store.renamePlate(p.id, e.target.value); setRenaming(null); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setRenaming(null); }} />
                ) : (
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[12.5px]" onClick={() => { store.setActivePlate(p.id); setOpen(false); }} data-testid="plate-item" data-status={slicing?.status(p.id) ?? "none"}>
                    {dot(p.id)}<span className="truncate">{p.name}</span><span className="num ml-auto text-[11px] text-muted">{count(p.id)}</span>
                  </button>
                )}
                {p.id === activePlate && renaming !== p.id && <>
                  <button type="button" className="rounded p-1 text-muted hover:text-ink" onClick={() => setRenaming(p.id)} aria-label={`Rename ${p.name}`}><Pencil size={12} /></button>
                  <button type="button" className="rounded p-1 text-muted hover:text-ink" onClick={() => store.duplicatePlate(p.id)} aria-label={`Duplicate ${p.name}`}><Copy size={12} /></button>
                  <button type="button" className="rounded p-1 text-muted hover:text-ink disabled:opacity-30" disabled={plates.length < 2} aria-label={`Delete ${p.name}`}
                    onClick={() => { if (!count(p.id) || window.confirm(`Delete ${p.name} and its ${count(p.id)} object(s)? Undo brings them back.`)) store.deletePlate(p.id); }}><Trash2 size={12} /></button>
                </>}
              </li>
            ))}
          </ul>
          <div className="mt-1 border-t border-line pt-1">
            <button type="button" className={item} onClick={() => { store.addPlate(); setOpen(false); }} data-testid="plate-add"><Plus size={13} /> Add plate</button>
            {slicing?.openCalibration && <button type="button" className={item} onClick={() => { slicing.openCalibration!(); setOpen(false); }} data-testid="plate-calibration"><FlaskConical size={13} /> Add calibration test…</button>}
            {slicing?.openLab && <button type="button" className={item} onClick={() => { slicing.openLab!(); setOpen(false); }} data-testid="plate-lab"><FlaskConical size={13} /> Experiment in Lab…</button>}
            {slicing && slicing.count > 1 && <>
              <button type="button" className={item} disabled={!slicing.canSliceAll} onClick={() => { slicing.sliceAll(); setOpen(false); }} data-testid="plate-slice-all">Slice all plates ({slicing.count})</button>
              <button type="button" className={item} disabled={!slicing.canDownloadAll} onClick={() => { slicing.requestDownloadAll(); setOpen(false); }} title={slicing.canDownloadAll ? "One .zip with each plate's G-code, unchanged" : "Slice every plate first (and fix any blocked plate)"} data-testid="plate-download-all">Download all plates (.zip)</button>
            </>}
          </div>
        </div>
      )}
      {slicing?.batch && <p className="mt-1.5 flex items-center justify-end gap-1.5 text-[12px] text-muted" role="status" data-testid="plate-batch"><Loader2 size={12} className="animate-spin" /> Slicing plate {Math.min(slicing.batch.done + 1, slicing.batch.total)} of {slicing.batch.total}…</p>}
    </div>
  );
}

/** Converts a gizmo proxy's pose to the cut plane's (printer coordinates). */
export function planePose(position: Vector3, quaternion: Quaternion): { position: Vec3; quaternion: [number, number, number, number] } {
  return { position: position.toArray() as Vec3, quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] };
}
export const eulerDeg = (q: Quaternion) => new Euler().setFromQuaternion(q, "XYZ").toArray().slice(0, 3).map((v) => (v as number) / D2R);

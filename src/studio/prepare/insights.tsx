"use client";

/**
 * Model preparation insights (v1.8, docs/PREPARE_ARCHITECTURE.md): mesh health, orientation
 * metrics, Auto orient, local repair and printability feedback for the selected object. All
 * geometry work runs in workers on this device (geometry-client.ts) and is cached per asset
 * (health) or per transform (metrics); nothing is sent anywhere.
 */
import { AlertTriangle, Info, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import type { MeshHealth } from "@/lib/mesh/health";
import { SELF_INTERSECTION_LIMIT, thinWalls } from "@/lib/mesh/health";
import { OBJECTIVES, type OrientCandidate, type OrientObjective, type OrientResult } from "@/lib/mesh/orient";
import type { OrientationStats } from "@/lib/mesh/overhang";
import { printability, type FixAction, type Observation } from "@/lib/mesh/printability";
import { repairApplicable, type RepairResult } from "@/lib/mesh/repair";
import { emitStudio } from "../learn/events";
import { inPractice } from "@/lib/local-store";
import { dropToPlate } from "@/lib/mesh/transform";
import { printableArea, type PrinterProfile } from "@/lib/printers/profile";
import { OVERHANG_COLOR, type Appearance } from "../engine/model-renderer";
import { Cancelled, GeometryClient, type Job } from "./geometry-client";
import { classOfObservation, CLASS_LABEL, locateObservation, OBSERVATION_SUGGEST, sortItems, type PreflightWhere } from "@/lib/preflight/preflight";
import { matrixOf } from "@/lib/mesh/transform";
import { PreflightChip, type PreflightRow } from "./preflight-ui";
import type { PrepareSnapshot, PrepareStore } from "./store";
import type { MeshEntity } from "../scene/workspace";

/** What the print settings say (from the slicing panel, when there is one). */
export interface PrepareHints {
  supports?: boolean;
  adhesion?: string;
  /** The print settings' overhang threshold (from vertical; 0 = engine default). */
  supportThreshold?: number;
  openSettings?: (section: "supports" | "adhesion") => void;
  /** Room the skirt/brim needs around objects (mm), kept free along the bed edges by Arrange. */
  edgeMargin?: number;
}

type HealthEntry = { status: "running"; progress: number } | { status: "done"; health: MeshHealth } | { status: "skipped" } | { status: "error"; message: string };

interface OrientSession {
  entityId: string;
  objective: OrientObjective;
  status: "running" | "ready" | "error";
  progress: number;
  result?: OrientResult;
  message?: string;
}
interface RepairSession {
  assetId: string;
  status: "running" | "ready" | "error";
  progress: number;
  result?: RepairResult;
  message?: string;
}

const cm2 = (mm2: number) => `${(mm2 / 100).toFixed(1)} cm²`;
const cm3 = (mm3: number) => `${(mm3 / 1000).toFixed(1)} cm³`;
const mm = (v: number) => `${v.toFixed(1)} mm`;

export function usePrepareInsights({ store, snap, printer, active, appearance, setAppearance, hints, focus }: {
  store: PrepareStore | null;
  snap: PrepareSnapshot;
  printer: PrinterProfile;
  active: boolean;
  appearance: Appearance;
  setAppearance: (a: Appearance) => void;
  hints: PrepareHints;
  /** Preflight (v2.4): highlight and frame a region in the viewport (printer coordinates); null clears. */
  focus?: (f: { segments?: Float32Array; points?: [number, number, number][]; box?: { min: [number, number, number]; max: [number, number, number] } } | null) => void;
}) {
  const client = useMemo(() => (store ? new GeometryClient() : null), [store]);
  useEffect(() => () => client?.dispose(), [client]);
  // Outside Prepare (Preview, slicing, another page) nothing asks for orientation metrics.
  useEffect(() => { if (!active) client?.releaseStats(); }, [active, client]);

  const [threshold, setThresholdState] = useState<number | null>(null);
  const thresholdDeg = threshold ?? (hints.supportThreshold && hints.supportThreshold > 0 ? hints.supportThreshold : 45);
  const setThreshold = (v: number) => setThresholdState(Math.max(10, Math.min(80, Math.round(v))));

  const one = snap.selected.length === 1 && !snap.selected[0].role ? snap.selected[0] : null;
  const asset = one && store ? store.assets.get(one.assetId) ?? null : null;

  // ---- mesh health (per asset, cached) -----------------------------------------------------
  const [health, setHealth] = useState<Map<string, HealthEntry>>(new Map());
  const healthJobs = useRef(new Map<string, Job<MeshHealth>>());
  const setEntry = (id: string, e: HealthEntry | null) => setHealth((m) => {
    const n = new Map(m);
    if (e) n.set(id, e); else n.delete(id);
    return n;
  });
  // Preflight (v2.4) needs every object on the plate checked: the selected one first, then the rest, one job at a time.
  const nextHealth = useMemo(() => {
    if (!store) return null;
    if ([...health.values()].some((e) => e.status === "running")) return null;
    if (asset && !health.has(asset.id)) return asset;
    for (const m of snap.meshes) {
      if (!m.visible) continue;
      const a = store.assets.get(m.assetId);
      if (a && !health.has(a.id)) return a;
    }
    return null;
  }, [store, asset, health, snap.meshes]);
  useEffect(() => {
    const asset = nextHealth;
    if (!client || !asset || health.has(asset.id)) return;
    const id = asset.id;
    // Self-intersections are checked up to SELF_INTERSECTION_LIMIT triangles; larger models get the rest.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starts a worker job for the newly selected asset
    setEntry(id, { status: "running", progress: 0 });
    const job = client.run({ op: "inspect", positions: asset.positions.slice(), analysis: asset.analysis }, (f) => setEntry(id, { status: "running", progress: f }));
    healthJobs.current.set(id, job);
    job.promise.then((h) => setEntry(id, { status: "done", health: h }), (e: Error) => setEntry(id, e instanceof Cancelled ? { status: "skipped" } : { status: "error", message: e.message }))
      .finally(() => healthJobs.current.delete(id));
  }, [client, nextHealth, health]);
  // Forget results of assets that are gone (repaired, deleted and out of undo).
  useEffect(() => {
    if (!store) return;
    // Everything held for an asset goes with it: running checks, cached results and the
    // metrics worker's geometry copy (v2.6.2: keyed on what is held, not only on results).
    for (const [id, job] of healthJobs.current) if (!store.assets.has(id)) job.cancel();
    client?.retainOnly(store.assets);
    const gone = [...health.keys()].filter((id) => !store.assets.has(id));
    if (gone.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- prune the cache to live assets
      setHealth((m) => new Map([...m].filter(([id]) => store.assets.has(id))));
    }
  }, [store, snap.version, health, client]);
  const entry = asset ? health.get(asset.id) ?? null : null;
  const meshHealth = entry?.status === "done" ? entry.health : null;

  // ---- orientation metrics of the selected object (debounced, per transform) ----------------
  const [stats, setStats] = useState<{ key: string; stats: OrientationStats } | null>(null);
  const statsKey = one && asset ? `${asset.id}|${one.transform.rotationDeg.join()}|${one.transform.scale.join()}|${thresholdDeg}` : "";
  useEffect(() => {
    if (!client || !one || !asset || !statsKey || stats?.key === statsKey || store?.inGesture) return;
    const t = setTimeout(() => {
      client.orientationStats(asset.id, () => ({ positions: asset.positions, hull: asset.hull }), one.transform.rotationDeg, one.transform.scale, thresholdDeg)
        .then((s) => setStats({ key: statsKey, stats: s }), () => {});
    }, 150);
    return () => clearTimeout(t);
  }, [client, one, asset, statsKey, stats, store, thresholdDeg]);
  const curStats = stats?.key === statsKey ? stats.stats : null;
  const [plateStats, setPlateStats] = useState<Map<string, { key: string; stats: OrientationStats }>>(new Map());
  const keyOf = useCallback((m: MeshEntity) => `${m.assetId}|${m.transform.rotationDeg.join()}|${m.transform.scale.join()}|${thresholdDeg}`, [thresholdDeg]);
  const pendingStats = snap.meshes.find((m) => m.visible && m.id !== one?.id && plateStats.get(m.id)?.key !== keyOf(m)) ?? null;
  useEffect(() => {
    if (!client || !store || !pendingStats || store.inGesture) return;
    const m = pendingStats, a = store.assets.get(m.assetId);
    if (!a) return;
    const key = keyOf(m);
    const t = setTimeout(() => {
      client.orientationStats(a.id, () => ({ positions: a.positions, hull: a.hull }), m.transform.rotationDeg, m.transform.scale, thresholdDeg)
        .then((st) => setPlateStats((map) => new Map(map).set(m.id, { key, stats: st })), () => setPlateStats((map) => new Map(map).set(m.id, { key, stats: null as unknown as OrientationStats })));
    }, 300);
    return () => clearTimeout(t);
  }, [client, store, pendingStats, keyOf, thresholdDeg]);

  // ---- Auto orient ---------------------------------------------------------------------------
  const [orient, setOrient] = useState<OrientSession | null>(null);
  const orientJob = useRef<Job<OrientResult> | null>(null);
  const candidate = (o: OrientSession | null): OrientCandidate | null => (o?.result ? o.result.best[o.objective] : null);
  const preview = useCallback((o: OrientSession) => {
    if (!store) return;
    const e = store.entity(o.entityId), a = e && store.assets.get(e.assetId);
    const c = candidate(o);
    if (!e || !a || !c) return;
    if (!store.inGesture) store.beginGesture([o.entityId]);
    const base = store.entity(o.entityId)!.transform;
    store.updateGesture(new Map([[o.entityId, dropToPlate(a.hull, { ...base, rotationDeg: c.rotationDeg })]]));
  }, [store]);
  const cancelOrient = useCallback(() => {
    orientJob.current?.cancel();
    orientJob.current = null;
    store?.cancelGesture();
    setOrient(null);
  }, [store]);
  const startOrient = useCallback((objective: OrientObjective = "balanced") => {
    emitStudio({ type: "tool-used", tool: "orient" }, inPractice() ? "practice" : "main");
    if (!client || !store || !one || !asset) return;
    cancelOrient();
    const area = printableArea(printer);
    const s: OrientSession = { entityId: one.id, objective, status: "running", progress: 0 };
    setOrient(s);
    const job = client.run({
      op: "orient", positions: asset.positions.slice(), hull: asset.hull.slice(), rotationDeg: one.transform.rotationDeg, scale: one.transform.scale,
      volume: [area.maxX - area.minX, area.maxY - area.minY, area.maxZ], thresholdDeg,
    }, (f) => setOrient((o) => (o && o.status === "running" ? { ...o, progress: f } : o)));
    orientJob.current = job;
    job.promise.then((result) => {
      orientJob.current = null;
      setOrient((o) => (o && o.entityId === s.entityId ? { ...o, status: "ready", result } : o));
    }, (e: Error) => {
      if (e instanceof Cancelled) return;
      setOrient((o) => (o ? { ...o, status: "error", message: e.message } : o));
    });
  }, [client, store, one, asset, printer, thresholdDeg, cancelOrient]);
  const chooseObjective = (objective: OrientObjective) => setOrient((o) => (o ? { ...o, objective } : o));
  // The proposal is shown on the plate as a live preview (no history until Apply).
  useEffect(() => {
    if (orient?.status === "ready") preview(orient);
  }, [orient, preview]);
  const applyOrient = () => {
    if (!store || !orient) return;
    const c = candidate(orient);
    if (c && c !== orient.result?.current) store.endGesture("Auto orient");
    else store.cancelGesture();
    setOrient(null);
  };
  // A different selection, leaving Prepare or the object disappearing ends the session.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- end a stale session
    if (orient && (!active || one?.id !== orient.entityId)) cancelOrient();
  }, [active, one, orient, cancelOrient]);

  // ---- repair ---------------------------------------------------------------------------------
  const [repair, setRepair] = useState<RepairSession | null>(null);
  const repairJob = useRef<Job<RepairResult> | null>(null);
  const cancelRepair = useCallback(() => {
    repairJob.current?.cancel();
    repairJob.current = null;
    setRepair(null);
  }, []);
  const startRepair = useCallback(() => {
    if (!client || !asset) return;
    cancelRepair();
    const s: RepairSession = { assetId: asset.id, status: "running", progress: 0 };
    setRepair(s);
    const job = client.run({ op: "repair", positions: asset.positions.slice(), analysis: asset.analysis, displayTriangles: asset.preview ? asset.preview.length / 9 : undefined },
      (f) => setRepair((r) => (r && r.status === "running" ? { ...r, progress: f } : r)));
    repairJob.current = job;
    job.promise.then((result) => setRepair((r) => (r?.assetId === s.assetId ? { ...r, status: "ready", result } : r)),
      (e: Error) => { if (!(e instanceof Cancelled)) setRepair((r) => (r ? { ...r, status: "error", message: e.message } : r)); });
  }, [client, asset, cancelRepair]);
  const applyRepair = () => {
    if (!store || !repair?.result) return;
    const a = store.assets.get(repair.assetId);
    if (!a) return cancelRepair();
    const r = repair.result;
    store.replaceAsset(a.id, {
      ...a, positions: r.positions, hull: r.hull, preview: r.preview, analysis: r.report.after,
      warnings: [...a.warnings.filter((w) => !/^Repaired/.test(w)), `Repaired in Spoolroom: ${r.report.changes.length} change${r.report.changes.length === 1 ? "" : "s"} (Undo restores the original).`],
    }, "Repair model");
    setRepair(null);
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- end a stale session
    if (repair && asset?.id !== repair.assetId) cancelRepair();
  }, [asset, repair, cancelRepair]);

  // ---- printability ---------------------------------------------------------------------------
  const canRepair = !!asset && repairApplicable(asset.analysis, meshHealth?.duplicateFaces ?? 0);
  const observations: Observation[] = useMemo(() => {
    if (!one || !asset) return [];
    const s = one.transform.scale;
    return printability({
      name: one.name, analysis: asset.analysis, health: meshHealth, stats: curStats,
      issues: snap.issues.filter((i) => i.ids.includes(one.id)), nozzleMm: printer.nozzleMm,
      scale: Math.cbrt(Math.abs(s[0] * s[1] * s[2])), thresholdDeg,
      supports: hints.supports, adhesion: hints.adhesion, canRepair,
    });
  }, [one, asset, meshHealth, curStats, snap.issues, printer.nozzleMm, thresholdDeg, hints.supports, hints.adhesion, canRepair]);

  const runAction = (a: FixAction) => {
    if (!store) return;
    if (a === "auto-orient") startOrient();
    else if (a === "repair") startRepair();
    else if (a === "overhangs") setAppearance("overhangs");
    else if (a === "supports" || a === "adhesion") hints.openSettings?.(a);
    else if (a === "drop") store.dropToPlate();
    else if (a === "arrange") store.arrange();
    else if (a === "fit") store.fitToVolume();
  };

  // ---- Preflight (v2.4): every object on the plate, classified and located ----------------------
  const [focused, setFocused] = useState<string | null>(null);
  const clearFocus = useCallback(() => { setFocused(null); focus?.(null); }, [focus]);
  const focusOn = useCallback((key: string, m: MeshEntity, where: PreflightWhere | null, observationId?: string) => {
    if (!store) return;
    if (snap.selected.length !== 1 || snap.selected[0].id !== m.id) store.select(m.id);
    setFocused(key);
    const b = store.boundsOf(m);
    const box = { min: b.min as [number, number, number], max: b.max as [number, number, number] };
    if (observationId === "overhang") setAppearance("overhangs");
    if (!where || where.kind === "object" || where.kind === "gcode") focus?.({ box });
    else if (where.kind === "segments") focus?.({ segments: where.segments, box: where.box });
    else if (where.kind === "points") focus?.({ points: where.points, box: where.box });
    else focus?.({ box: where.box });
  }, [store, snap.selected, focus, setAppearance]);
  // Clear the highlight when what it pointed at goes away.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the focused object was removed or Prepare closed
    if (focused && (!active || !snap.meshes.some((m) => focused.startsWith(`${m.id}:`)))) clearFocus();
  }, [focused, active, snap.meshes, clearFocus]);

  const preflightRows: PreflightRow[] = useMemo(() => {
    if (!store) return [];
    const rows: PreflightRow[] = [];
    for (const m of snap.meshes) {
      if (!m.visible) continue;
      const a = store.assets.get(m.assetId);
      if (!a) continue;
      const he = health.get(a.id);
      const h = he?.status === "done" ? he.health : null;
      const st = m.id === one?.id ? curStats : plateStats.get(m.id)?.key === keyOf(m) ? plateStats.get(m.id)!.stats : null;
      const sc = m.transform.scale;
      const scale = Math.cbrt(Math.abs(sc[0] * sc[1] * sc[2]));
      const obs = printability({
        name: m.name, analysis: a.analysis, health: h, stats: st, issues: snap.issues.filter((i) => i.ids.includes(m.id)), nozzleMm: printer.nozzleMm,
        scale, thresholdDeg, supports: hints.supports, adhesion: hints.adhesion, canRepair: repairApplicable(a.analysis, h?.duplicateFaces ?? 0),
      });
      for (const o of obs) {
        const key = `${m.id}:${o.id}`;
        const locate = () => locateObservation(o.id, h, matrixOf(m.transform).elements, { thinLimitMm: printer.nozzleMm, scale, positions: a.positions, thresholdDeg });
        rows.push({
          key, cls: classOfObservation(o), title: o.text, explain: o.text, suggest: OBSERVATION_SUGGEST[o.id], objectId: m.id, objectName: m.name, where: null,
          show: () => focusOn(key, m, locate(), o.id),
          ...(o.action ? { fix: { label: o.action.label, id: o.action.id } } : {}),
        });
      }
      // What couldn't be checked, said plainly.
      if (he?.status === "skipped" || he?.status === "error") rows.push({ key: `${m.id}:unchecked`, cls: "unknown", title: "", explain: "Its surface couldn't be checked for self-intersections and thin walls on this device.", objectId: m.id, objectName: m.name, where: null });
      else if (h && h.selfIntersections === null) rows.push({ key: `${m.id}:too-detailed`, cls: "unknown", title: "", explain: `Too detailed to check for self-intersections here (over ${SELF_INTERSECTION_LIMIT.toLocaleString("en")} triangles).`, objectId: m.id, objectName: m.name, where: null });
      if (h && !h.thickness && a.analysis.openEdges > 0) rows.push({ key: `${m.id}:no-thickness`, cls: "unknown", title: "", explain: "Wall thickness can't be estimated while the surface has holes.", objectId: m.id, objectName: m.name, where: null });
    }
    return sortItems(rows) as PreflightRow[];
  }, [store, snap.meshes, snap.issues, health, plateStats, curStats, one, keyOf, printer.nozzleMm, thresholdDeg, hints.supports, hints.adhesion, focusOn]);
  // Spoolroom Learn: what Preflight found (codes only), for troubleshooting lessons.
  const preflightCodes = [...new Set(preflightRows.map((r) => r.key.slice(r.key.indexOf(":") + 1)))].sort().join(",");
  useEffect(() => {
    if (active && preflightCodes) emitStudio({ type: "preflight", codes: preflightCodes.split(",") }, inPractice() ? "practice" : "main");
  }, [preflightCodes, active]);
  const checkingPlate = [...health.values()].some((e) => e.status === "running") || !!pendingStats || snap.meshes.some((m) => m.visible && store?.assets.get(m.assetId) && !health.has(m.assetId));
  const preflightChip: ReactNode = store && snap.meshes.length > 0 ? <PreflightChip rows={preflightRows} focused={focused} checking={checkingPlate} onClear={clearFocus} onFix={(r) => { if (r.objectId) store.select(r.objectId); if (r.fix) runAction(r.fix.id as FixAction); }} /> : null;

  // ---- UI ---------------------------------------------------------------------------------------
  const link = "text-[12px] font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline";
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const primary = "inline-flex h-8 items-center rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
  const checking = entry?.status === "running";

  const readiness: ReactNode = one && asset ? (
    <section className="border-b border-line px-4 py-3" data-testid="print-readiness">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-medium text-ink-2">Print readiness</h3>
        {checking && (
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted" data-testid="health-checking">
            <Loader2 size={12} className="animate-spin" /> Checking{entry.progress > 0 ? ` ${Math.round(entry.progress * 100)}%` : "…"}
            <button type="button" className="underline underline-offset-4" onClick={() => healthJobs.current.get(asset.id)?.cancel()}>Stop</button>
          </span>
        )}
      </div>
      {observations.length === 0 ? (
        <p className="text-[12.5px] text-muted" data-testid="readiness-clear">{checking ? "Looking for problems in the geometry…" : "No problems found in the geometry or placement. Only a test print can confirm it prints well."}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="observations">
          {observations.map((o) => (
            <li key={o.id} className="flex gap-2 text-[12.5px] leading-snug" data-testid="observation" data-id={o.id} data-kind={o.kind}>
              {o.severity === "info" ? <Info size={14} className="mt-0.5 shrink-0 text-muted" /> : <AlertTriangle size={14} className={cn("mt-0.5 shrink-0", o.severity === "error" ? "text-danger" : "text-warn")} />}
              <div className="min-w-0 flex-1">
                <p className={cn(o.severity === "error" && "text-danger")}>
                  <span className="mr-1.5 rounded border border-line px-1 py-px align-[1px] text-[10px] font-medium tracking-wide text-muted uppercase">{CLASS_LABEL[classOfObservation(o)]}</span>
                  {o.text}
                </p>
                {OBSERVATION_SUGGEST[o.id] && <p className="mt-0.5 text-[11.5px] text-muted">{OBSERVATION_SUGGEST[o.id]}</p>}
                {(() => { const row = preflightRows.find((r) => r.key === `${one.id}:${o.id}`); return row?.show ? <button type="button" className={cn(link, "mt-0.5 mr-3")} onClick={row.show} data-testid="observation-show">Show</button> : null; })()}
                {o.action && !(o.action.id === "supports" || o.action.id === "adhesion") && <button type="button" className={cn(link, "mt-0.5")} onClick={() => runAction(o.action!.id)} data-testid={`fix-${o.action.id}`}>{o.action.label}</button>}
                {o.action && (o.action.id === "supports" || o.action.id === "adhesion") && hints.openSettings && <button type="button" className={cn(link, "mt-0.5")} onClick={() => runAction(o.action!.id)} data-testid={`fix-${o.action.id}`}>{o.action.label}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canRepair && !repair && !observations.some((o) => o.action?.id === "repair") && (
        <button type="button" className={cn(btn, "mt-2")} onClick={startRepair} data-testid="repair-start">Repair model</button>
      )}
      {repair && (
        <div className="mt-2.5 rounded-lg border border-line bg-surface-2 p-2.5 text-[12.5px]" data-testid="repair-panel">
          {repair.status === "running" && (
            <p className="flex items-center gap-2 text-muted"><Loader2 size={13} className="animate-spin" /> Working out a repair… {Math.round(repair.progress * 100)}%
              <button type="button" className="ml-auto underline underline-offset-4" onClick={cancelRepair}>Cancel</button></p>
          )}
          {repair.status === "error" && <p className="text-danger" role="alert">{repair.message} <button type="button" className="underline" onClick={cancelRepair}>Close</button></p>}
          {repair.status === "ready" && repair.result && (() => {
            const r = repair.result.report;
            const copies = snap.meshes.filter((m) => m.assetId === repair.assetId).length;
            return (
              <>
                {r.changes.length ? (
                  <>
                    <p className="font-medium">Repair will:</p>
                    <ul className="mt-1 list-disc pl-4 text-ink-2" data-testid="repair-changes">{r.changes.map((c) => <li key={c}>{c}</li>)}</ul>
                  </>
                ) : <p className="text-muted" data-testid="repair-nothing">Nothing here can be repaired automatically.</p>}
                {r.notRepaired.length > 0 && (
                  <>
                    <p className="mt-1.5 font-medium">Not repaired:</p>
                    <ul className="mt-1 list-disc pl-4 text-muted" data-testid="repair-left">{r.notRepaired.map((c) => <li key={c}>{c}</li>)}</ul>
                  </>
                )}
                {r.changes.length > 0 && <p className="mt-1.5 text-[11.5px] text-muted">Size and placement stay the same{copies > 1 ? `; applies to this object and its ${copies - 1} cop${copies === 2 ? "y" : "ies"}` : ""}. Undo restores the original geometry.</p>}
                <div className="mt-2 flex justify-end gap-2">
                  <button type="button" className={btn} onClick={cancelRepair}>{r.changes.length ? "Cancel" : "Close"}</button>
                  {r.changes.length > 0 && <button type="button" className={primary} onClick={applyRepair} data-testid="repair-apply">Apply repair</button>}
                </div>
              </>
            );
          })()}
        </div>
      )}
      {observations.length > 0 && <p className="mt-2 text-[11px] text-muted">Geometry: measured on the model. Estimate: a likely printing risk, not a certainty.</p>}
    </section>
  ) : null;

  const details: ReactNode = asset ? (() => {
    const a = asset.analysis;
    const h = meshHealth;
    const s = one?.transform.scale ?? [1, 1, 1];
    const tw = h?.thickness ? thinWalls(h.thickness, Infinity, Math.cbrt(Math.abs(s[0] * s[1] * s[2]))) : null;
    const row = (k: string, v: ReactNode) => <><dt className="text-muted">{k}</dt><dd className="num text-right">{v}</dd></>;
    return (
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" data-testid="mesh-details">
        {row("Open edges", a.openEdges.toLocaleString("en"))}
        {row("Non-manifold edges", a.nonManifoldEdges.toLocaleString("en"))}
        {row("Inconsistent edges", a.flippedEdges.toLocaleString("en"))}
        {row("Degenerate triangles", a.degenerateTriangles.toLocaleString("en"))}
        {row("Duplicate faces", h ? h.duplicateFaces.toLocaleString("en") : "…")}
        {row("Self-intersections", h ? (h.selfIntersections === null ? `not checked (over ${SELF_INTERSECTION_LIMIT.toLocaleString("en")} triangles)` : `${h.selfIntersectionsCapped ? "≥ " : ""}${h.selfIntersections}`) : "…")}
        {row("Thinnest wall", tw?.min != null ? `≈ ${tw.min.toFixed(2)} mm (sampled)` : h ? "—" : "…")}
        {curStats && row("Bed contact", cm2(curStats.contactArea))}
        {curStats && row("Overhang area", `${cm2(curStats.overhangArea)} (> ${thresholdDeg}°)`)}
      </dl>
    );
  })() : null;

  const orientPanel: ReactNode = orient && active ? (() => {
    const c = candidate(orient);
    const cur = orient.result?.current;
    const same = c && cur && c === cur;
    const cmp = (label: string, f: (s: OrientationStats) => string, testid: string) => cur && c ? (
      <div className="flex justify-between gap-4" data-testid={testid}><dt className="text-muted">{label}</dt><dd className="num">{f(cur.stats)}{same ? "" : <> → <b>{f(c.stats)}</b></>}</dd></div>
    ) : null;
    return (
      <div className="absolute bottom-3 left-1/2 z-20 w-[min(94%,25rem)] -translate-x-1/2 rounded-xl border border-line bg-surface/97 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="dialog" aria-label="Auto orient" data-testid="orient-panel">
        <div className="mb-2 flex items-center justify-between">
          <p className="font-medium">Auto orient</p>
          <button type="button" onClick={cancelOrient} aria-label="Cancel auto orient" className="text-muted hover:text-ink"><X size={15} /></button>
        </div>
        <div className="flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Optimise for">
          {OBJECTIVES.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={orient.objective === o.id} onClick={() => chooseObjective(o.id)} data-testid={`orient-${o.id}`}
              className={cn("flex-1 rounded-md px-1 py-1 text-[11.5px] font-medium", orient.objective === o.id ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>{o.label}</button>
          ))}
        </div>
        {orient.status === "running" && <p className="mt-2.5 flex items-center gap-2 text-muted"><Loader2 size={13} className="animate-spin" /> Comparing orientations… {Math.round(orient.progress * 100)}%</p>}
        {orient.status === "error" && <p className="mt-2.5 text-danger" role="alert">{orient.message}</p>}
        {orient.status === "ready" && c && cur && (
          <>
            {same && <p className="mt-2.5 text-ink-2" data-testid="orient-same">The current orientation is already the best for this goal.</p>}
            {!c.fits && <p className="mt-2.5 text-warn">No orientation fits {printer.name}&apos;s build volume.</p>}
            <dl className="mt-2.5 flex flex-col gap-0.5">
              {cmp("Overhang area (est.)", (s) => cm2(s.overhangArea), "orient-m-overhang")}
              {cmp("Support volume (est.)", (s) => cm3(s.supportVolume), "orient-m-support")}
              {cmp("Bed contact", (s) => cm2(s.contactArea), "orient-m-contact")}
              {cmp("Height", (s) => mm(s.height), "orient-m-height")}
              {cmp("Stable on the plate", (s) => (s.stable ? "yes" : "no"), "orient-m-stable")}
            </dl>
            <p className="mt-2 text-[11px] leading-snug text-muted">A geometric recommendation from overhangs, bed contact, height and stability ({orient.result!.evaluated} orientations compared) — not a guaranteed best orientation for printing. Nothing is rescaled.</p>
          </>
        )}
        <div className="mt-2.5 flex justify-end gap-2">
          <button type="button" className={btn} onClick={cancelOrient} data-testid="orient-cancel">Cancel</button>
          <button type="button" className={primary} disabled={orient.status !== "ready" || !!same} onClick={applyOrient} data-testid="orient-apply">Apply</button>
        </div>
      </div>
    );
  })() : null;

  const legend: ReactNode = active && appearance === "overhangs" && snap.meshes.length > 0 ? (
    <div className="absolute bottom-3 left-3 z-10 w-64 rounded-xl border border-line bg-surface/95 p-3 text-[12px] shadow-[var(--shadow)] backdrop-blur" data-testid="overhang-legend">
      <div className="flex items-center gap-2">
        <span className="size-3 rounded-[3px]" style={{ background: OVERHANG_COLOR }} aria-hidden />
        <span className="flex-1 font-medium">Estimated overhangs</span>
        <button type="button" onClick={() => setAppearance("solid")} aria-label="Hide overhangs" className="text-muted hover:text-ink"><X size={14} /></button>
      </div>
      <label className="mt-2 flex items-center gap-2 text-muted">
        <span className="shrink-0">Steeper than</span>
        <input type="range" min={10} max={80} step={1} value={thresholdDeg} onChange={(e) => setThreshold(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" aria-label="Overhang threshold (degrees from vertical)" data-testid="overhang-threshold" />
        <span className="num w-14 shrink-0 text-right text-ink">{thresholdDeg}° <span className="text-faint">vert.</span></span>
      </label>
      <p className="mt-1.5 leading-snug text-muted">Downward surfaces past this angle, from the model&apos;s geometry. The supports the slicer actually generates appear in Preview after slicing.</p>
    </div>
  ) : null;

  return {
    thresholdDeg, readiness, details, orientPanel, legend, preflightChip,
    canOrient: !!one && !!asset && active,
    startOrient: () => startOrient(),
    orienting: !!orient,
  };
}

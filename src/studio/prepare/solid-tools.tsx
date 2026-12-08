"use client";

/**
 * Solid tools in Prepare (v2.11): Boolean (union, difference, intersection), Text (standalone,
 * embossed, engraved), Simplify and Remove small parts. Each opens a floating panel only when it
 * applies to the selection, computes a preview in the solid-geometry worker, shows what will
 * change, and changes nothing until Apply. Every apply is one undo step and makes the plate's
 * slices outdated like any geometry change.
 *
 * These permanently change mesh geometry. Negative volumes and modifiers (v2.6) are different:
 * they shape the print at slicing time and leave the mesh as it is.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Blend, Eraser, Loader2, Shrink, Type, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { mapSoup } from "@/lib/solid/bridge";
import { BOOLEAN_LABEL, type BooleanOp, type BooleanStats, type SimplifyStats } from "@/lib/solid/ops";
import { MAX_TEXT, TEXT_DEFAULTS, TEXT_FONTS, type TextCheck, type TextDefinition } from "@/lib/solid/text";
import type { Piece } from "@/lib/mesh/edit";
import { linearOf } from "@/lib/mesh/overhang";
import type { Vec3 } from "@/lib/mesh/types";
import { emitStudio } from "../learn/events";
import { inPractice } from "@/lib/local-store";
import type { StudioEngine } from "../engine/engine";
import type { MeshEntity } from "../scene/workspace";
import { Cancelled, GeometryClient } from "./geometry-client";
import { solidInput } from "./connectors-ui";
import { SolidClient } from "./solid-client";
import type { PrepareSnapshot, PrepareStore } from "./store";
import type { PickedSpot } from "./use-prepare";

type Panel =
  | { kind: "boolean"; op: BooleanOp; primary: string; ids: string[] }
  | { kind: "text"; def: TextDefinition; targetId: string | null; spot: PickedSpot | null }
  | { kind: "simplify"; id: string; tolerance: number }
  | { kind: "cleanup"; id: string; minShare: number };

interface Preview { piece: Piece; world: Float32Array; stats?: BooleanStats | SimplifyStats | null; check?: TextCheck | null; note?: string }

const fmt = (v: number, d = 1) => v.toLocaleString("en", { maximumFractionDigits: d, minimumFractionDigits: d });
const annotated = (e: MeshEntity | null | undefined) => !!e && !!(e.paint || e.ranges?.length || e.layerProfile?.length);

export function useSolidTools({ store, snap, engine, active, lineWidth, layerHeight, requestPick }: {
  store: PrepareStore | null; snap: PrepareSnapshot; engine: StudioEngine | null; active: boolean;
  lineWidth: number; layerHeight: number; requestPick: (cb: (s: PickedSpot) => void) => void;
}) {
  const solidRef = useRef<SolidClient | null>(null);
  const geoRef = useRef<GeometryClient | null>(null);
  useEffect(() => () => { solidRef.current?.dispose(); geoRef.current?.dispose(); }, []);
  const solid = () => (solidRef.current ??= new SolidClient());
  const [panel, setPanel] = useState<Panel | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<{ busy?: string; error?: string }>({});
  const job = useRef<{ cancel: () => void } | null>(null);

  const objects = snap.selected.filter((m) => !m.role);
  const one = objects.length === 1 ? objects[0] : null;
  const close = useCallback(() => { job.current?.cancel(); job.current = null; setPanel(null); setPreview(null); setState({}); }, []);
  // Leaving Prepare closes the tool; so does losing the objects it works on.
  useEffect(() => {
    if (!panel) return;
    const ids = panel.kind === "boolean" ? panel.ids : panel.kind === "text" ? (panel.targetId ? [panel.targetId] : []) : [panel.id];
    // eslint-disable-next-line react-hooks/set-state-in-effect -- end a stale tool session
    if (!active || ids.some((id) => !store?.entity(id))) close();
  }, [active, panel, store, snap.meshes, close]);

  // Preview in the viewport.
  useEffect(() => {
    engine?.models.setGhosts(preview && panel && active ? [{ positions: preview.world, color: panel.kind === "simplify" || panel.kind === "cleanup" ? "#2d8a6e" : "#ff4f12", solid: true }] : []);
    engine?.requestRender();
  }, [engine, preview, panel, active]);
  useEffect(() => () => { engine?.models.setGhosts([]); }, [engine]);

  const input = useCallback((e: MeshEntity) => (store ? solidInput(solid(), store, e) : null), [store]);
  const toWorld = (p: Piece, e: MeshEntity | null) => {
    if (!e) return mapSoup(p.positions, [1, 0, 0, 0, 1, 0, 0, 0, 1], p.offset);
    // Mesh coordinates (with the piece's offset) → printer coordinates under the object's transform.
    const L = Array.from(linearOf(e.transform.rotationDeg, e.transform.scale));
    const shifted = mapSoup(p.positions, [1, 0, 0, 0, 1, 0, 0, 0, 1], p.offset);
    return mapSoup(shifted, L, e.transform.position);
  };

  // ---- computing previews ---------------------------------------------------------------------
  const key = panel ? JSON.stringify(panel.kind === "text" ? { ...panel, spot: panel.spot && { ...panel.spot, point: panel.spot.point.map((x) => +x.toFixed(2)) } } : panel) : "";
  useEffect(() => {
    if (!panel || !store) return;
    const t = setTimeout(() => {
      job.current?.cancel();
      setState({ busy: "Working…" });
      const fail = (e: Error) => { if (!(e instanceof Cancelled) && e.message !== "cancelled") { setPreview(null); setState({ error: e.message }); } };
      if (panel.kind === "boolean") {
        const prim = store.entity(panel.primary);
        const tools = panel.ids.filter((id) => id !== panel.primary).map((id) => store.entity(id)).filter((x): x is MeshEntity => !!x);
        const a = prim && input(prim);
        const ts = tools.map((x) => input(x)).filter((x): x is NonNullable<typeof x> => !!x);
        if (!a || !ts.length) return;
        const j = solid().run({ op: "boolean", op2: panel.op, primary: a, tools: ts });
        job.current = j;
        j.promise.then((r) => { setPreview({ piece: r.piece, world: toWorld(r.piece, null), stats: r.stats }); setState({}); }, fail);
      } else if (panel.kind === "text") {
        const target = panel.targetId ? store.entity(panel.targetId) : null;
        const tIn = target ? input(target) : null;
        let point: Vec3 = [0, 0, 0], normal: Vec3 = [0, 0, 1];
        if (panel.def.mode !== "standalone" && target) {
          if (panel.spot && panel.spot.entityId === target.id) { point = panel.spot.point; normal = panel.spot.normal; }
          else {
            const b = store.boundsOf(target);
            point = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.max[2]];
          }
        }
        const j = solid().run({ op: "text", def: panel.def, target: panel.def.mode === "standalone" ? null : tIn, point, normal, tangent: [1, 0, 0], lineWidth, layerHeight });
        job.current = j;
        j.promise.then((r) => {
          const world = panel.def.mode === "standalone" ? (() => {
            // Shown next to nothing in particular: at the plate centre, on the plate.
            const pr = store.plateRect();
            return mapSoup(r.piece.positions, [1, 0, 0, 0, 1, 0, 0, 0, 1], [(pr.x0 + pr.x1) / 2, (pr.y0 + pr.y1) / 2, r.piece.analysis.size[2] / 2]);
          })() : toWorld(r.piece, null);
          setPreview({ piece: r.piece, world, check: r.check });
          setState({});
        }, fail);
      } else if (panel.kind === "simplify") {
        const e = store.entity(panel.id), obj = e && input(e);
        if (!e || !obj) return;
        const j = solid().run({ op: "simplify", obj, tolerance: panel.tolerance });
        job.current = j;
        j.promise.then((r) => { setPreview({ piece: r.piece, world: toWorld(r.piece, e), stats: r.stats }); setState({}); }, fail);
      } else if (panel.kind === "cleanup") {
        const e = store.entity(panel.id), a = e && store.assets.get(e.assetId);
        if (!e || !a) return;
        const g = (geoRef.current ??= new GeometryClient());
        const j = g.run({ op: "split", positions: a.positions.slice() });
        job.current = j;
        j.promise.then((pieces) => {
          const vols = pieces.map((p) => Math.abs(p.analysis.volumeMm3) || p.analysis.surfaceAreaMm2 * 0.01);
          const max = Math.max(...vols);
          const keep = pieces.filter((_, i) => vols[i] >= max * panel.minShare);
          const removed = pieces.length - keep.length;
          if (!removed) { setPreview(null); setState({ error: `No part is smaller than ${Math.round(panel.minShare * 100)}% of the largest.` }); return; }
          const total = keep.reduce((n, p) => n + p.positions.length, 0);
          const merged = new Float32Array(total);
          let o = 0;
          for (const p of keep) { merged.set(mapSoup(p.positions, [1, 0, 0, 0, 1, 0, 0, 0, 1], p.offset), o); o += p.positions.length; }
          const asPiece: Piece = { positions: merged, hull: new Float32Array(0), analysis: a.analysis, offset: [0, 0, 0] };
          setPreview({ piece: asPiece, world: toWorld(asPiece, e), note: `Removes ${removed} of ${pieces.length} parts (${fmt(vols.filter((v) => v < max * panel.minShare).reduce((s, v) => s + v, 0), 1)} mm³ in all).` });
          setState({});
        }, fail);
      }
    }, panel.kind === "text" ? 350 : 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the panel's contents
  }, [key, store, input, lineWidth, layerHeight]);

  // ---- applying ---------------------------------------------------------------------------------
  const apply = () => {
    if (!panel || !store || !preview) return;
    const tool = panel.kind;
    if (panel.kind === "boolean") {
      const prim = store.entity(panel.primary)!;
      const others = panel.ids.filter((id) => id !== panel.primary).map((id) => store.entity(id)!.name);
      store.replaceWithWorld([panel.primary, ...panel.ids.filter((id) => id !== panel.primary)], preview.piece, `${prim.name} (${BOOLEAN_LABEL[panel.op].toLowerCase()})`, `${BOOLEAN_LABEL[panel.op]} ${prim.name}`, `bool-${panel.op}`,
        { provenance: { op: "boolean", from: [prim.name, ...others], detail: BOOLEAN_LABEL[panel.op] } });
    } else if (panel.kind === "text") {
      const def = panel.def;
      if (def.mode === "standalone" || !panel.targetId) store.addMade(`Text “${def.text.slice(0, 20)}”`, preview.piece, `text:${def.font}:${def.size}:${def.thickness}:${def.text}`, { provenance: { op: "text", from: [], detail: "Standalone text" }, text: def });
      else {
        const target = store.entity(panel.targetId)!;
        store.replaceWithWorld([target.id], preview.piece, target.name, `${def.mode === "emboss" ? "Emboss" : "Engrave"} “${def.text.slice(0, 20)}”`, `text-${def.mode}`, { provenance: { op: "text", from: [target.name], detail: `${def.mode === "emboss" ? "Embossed" : "Engraved"} “${def.text}”` }, text: def });
      }
    } else if (panel.kind === "simplify") {
      const s = preview.stats as SimplifyStats;
      store.replaceTopology(panel.id, mapSoup(preview.piece.positions, [1, 0, 0, 0, 1, 0, 0, 0, 1], preview.piece.offset), "Simplify", "simplify", { op: "simplify", from: [store.entity(panel.id)!.name], detail: `Simplified ${s.before.toLocaleString("en")} → ${s.after.toLocaleString("en")} triangles` });
    } else if (panel.kind === "cleanup") {
      store.replaceTopology(panel.id, preview.piece.positions, "Remove small parts", "cleanup", { op: "cleanup", from: [store.entity(panel.id)!.name], detail: preview.note });
    }
    emitStudio({ type: "tool-used", tool: tool === "boolean" ? "boolean" : tool === "text" ? "text" : tool === "simplify" ? "simplify" : "cleanup" }, inPractice() ? "practice" : "main");
    close();
  };

  // ---- opening ----------------------------------------------------------------------------------
  const openBoolean = (op: BooleanOp = "union") => { if (objects.length >= 2) { setPreview(null); setPanel({ kind: "boolean", op, primary: objects[0].id, ids: objects.map((o) => o.id) }); } };
  const openText = (mode?: TextDefinition["mode"]) => { setPreview(null); setPanel({ kind: "text", def: { ...TEXT_DEFAULTS, mode: mode ?? (one ? "emboss" : "standalone") }, targetId: one?.id ?? null, spot: null }); };
  const openSimplify = () => { if (one) { setPreview(null); setPanel({ kind: "simplify", id: one.id, tolerance: 0.05 }); } };
  const openCleanup = () => { if (one) { setPreview(null); setPanel({ kind: "cleanup", id: one.id, minShare: 0.02 }); } };

  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
  const primaryBtn = "h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
  const components = one ? store?.assets.get(one.assetId)?.analysis.components ?? 1 : 1;
  /** Buttons for one selected object (in the object panel). */
  const singleButtons: ReactNode = one ? <>
    <button type="button" className={btn} onClick={() => openText()} data-testid="text-start"><Type size={14} /> Text</button>
    <button type="button" className={btn} onClick={openSimplify} data-testid="simplify-start"><Shrink size={14} /> Simplify</button>
    {components > 1 && <button type="button" className={btn} onClick={openCleanup} data-testid="cleanup-start"><Eraser size={14} /> Remove small parts</button>}
  </> : null;
  /** Buttons for several selected objects. */
  const multiButtons: ReactNode = objects.length >= 2 ? <button type="button" className={btn} onClick={() => openBoolean()} data-testid="boolean-start"><Blend size={14} /> Combine…</button> : null;

  const seg = <T extends string>(label: string, value: T, set: (v: T) => void, opts: { v: T; label: string }[], testid: string) => (
    <div className="flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label={label} data-testid={testid}>
      {opts.map((o) => <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => set(o.v)} className={cn("flex-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium", value === o.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")} data-testid={`${testid}-${o.v}`}>{o.label}</button>)}
    </div>
  );
  const numIn = (label: string, value: number, set: (v: number) => void, testid: string, step = 0.1, min = 0) => (
    <label className="flex items-center justify-between gap-2 text-muted">{label}
      <input type="number" step={step} min={min} value={value} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min) set(v); }} className="num h-7 w-20 rounded-md border border-line bg-surface px-1.5 text-right text-ink" data-testid={testid} />
    </label>
  );

  const panelNode: ReactNode = panel && active && store ? (() => {
    let title = "", body: ReactNode = null, applyLabel = "Apply", blocked = !preview || !!state.busy;
    const lost = (ids: string[]) => ids.some((id) => annotated(store.entity(id)));
    let annotations = false;
    if (panel.kind === "boolean") {
      title = "Combine objects";
      annotations = lost(panel.ids);
      const s = preview?.stats as BooleanStats | undefined;
      body = <>
        {seg("Operation", panel.op, (op) => setPanel({ ...panel, op }), (["union", "difference", "intersection"] as const).map((v) => ({ v, label: BOOLEAN_LABEL[v] })), "boolean-op")}
        <label className="mt-2 flex items-center justify-between gap-2 text-muted">{panel.op === "difference" ? "Cut from" : "Keep settings of"}
          <select value={panel.primary} onChange={(e) => setPanel({ ...panel, primary: e.target.value })} className="h-7 max-w-[14rem] rounded-md border border-line bg-surface px-1 text-ink" data-testid="boolean-primary">
            {panel.ids.map((id) => <option key={id} value={id}>{store.entity(id)?.name}</option>)}
          </select>
        </label>
        <p className="mt-1.5 text-[11.5px] text-muted">{panel.op === "union" ? "Joins the objects into one solid." : panel.op === "difference" ? "Removes the other objects' shapes from it (they are used up)." : "Keeps only where the objects overlap."} The result replaces the objects; Undo brings them back. Unlike a negative volume, this changes the mesh itself.</p>
        {s && <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 text-[12px]" data-testid="boolean-stats">
          <dt className="text-muted">Volume</dt><dd className="num">{fmt(s.volumeBefore / 1000, 2)} → {fmt(s.volumeAfter / 1000, 2)} cm³</dd>
          <dt className="text-muted">Triangles</dt><dd className="num">{s.triangles.toLocaleString("en")}</dd>
          {s.parts > 1 && <><dt className="text-muted">Separate parts</dt><dd className="num text-warn">{s.parts}</dd></>}
        </dl>}
      </>;
    } else if (panel.kind === "text") {
      title = "Text";
      const d = panel.def;
      const set = (p: Partial<TextDefinition>) => setPanel({ ...panel, def: { ...d, ...p } });
      annotations = d.mode !== "standalone" && lost(panel.targetId ? [panel.targetId] : []);
      applyLabel = d.mode === "standalone" ? "Add text" : d.mode === "emboss" ? "Emboss" : "Engrave";
      body = <>
        {seg("Mode", d.mode, (mode) => set({ mode }), [{ v: "standalone", label: "Separate object" }, ...(panel.targetId ? [{ v: "emboss" as const, label: "Emboss" }, { v: "engrave" as const, label: "Engrave" }] : [])], "text-mode")}
        <textarea value={d.text} maxLength={MAX_TEXT} rows={2} onChange={(e) => set({ text: e.target.value })} className="mt-2 w-full rounded-md border border-line bg-surface px-2 py-1 text-[13px]" aria-label="Text" data-testid="text-input" />
        <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
          <label className="col-span-2 flex items-center justify-between gap-2 text-muted">Font
            <select value={d.font} onChange={(e) => set({ font: e.target.value as TextDefinition["font"] })} className="h-7 rounded-md border border-line bg-surface px-1 text-ink" data-testid="text-font">
              {TEXT_FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          {numIn("Size (mm)", d.size, (size) => set({ size: Math.max(1, size) }), "text-size", 0.5, 1)}
          {numIn(d.mode === "engrave" ? "Depth (mm)" : "Height (mm)", d.thickness, (thickness) => set({ thickness: Math.max(0.1, thickness) }), "text-thickness", 0.1, 0.1)}
          {numIn("Spacing (mm)", d.spacing, (spacing) => set({ spacing }), "text-spacing", 0.1, -5)}
          {numIn("Rotation (°)", d.rotationDeg, (rotationDeg) => set({ rotationDeg }), "text-rotation", 15, -360)}
          <div className="col-span-2">{seg("Alignment", d.align, (align) => set({ align }), [{ v: "left", label: "Left" }, { v: "center", label: "Centre" }, { v: "right", label: "Right" }], "text-align")}</div>
        </div>
        {d.mode !== "standalone" && (
          <div className="mt-2 flex items-center gap-2 text-[12px]">
            <span className="text-muted">{panel.spot ? "On the picked spot" : "On the top of the object"}</span>
            <button type="button" className="ml-auto rounded-md border border-line px-2 py-1 font-medium hover:bg-surface-2" onClick={() => requestPick((spot) => setPanel((p) => (p && p.kind === "text" ? { ...p, spot, targetId: spot.entityId } : p)))} data-testid="text-pick">Pick a flat spot</button>
            {panel.spot && <button type="button" className="text-muted hover:text-ink" onClick={() => setPanel({ ...panel, spot: null })}>Top</button>}
          </div>
        )}
        <p className="mt-1.5 text-[11px] text-faint">Latin letters; text goes on flat surfaces (curved surfaces aren&apos;t supported yet). Fonts are bundled: Inter, Roboto Slab, JetBrains Mono.</p>
        {preview?.check?.warnings.map((w) => <p key={w} className="mt-1 text-[11.5px] text-warn" data-testid="text-warning">{w}</p>)}
        {preview?.check && <p className="num mt-1 text-[11.5px] text-muted" data-testid="text-size-readout">{fmt(preview.check.widthMm)} × {fmt(preview.check.heightMm)} mm</p>}
      </>;
    } else if (panel.kind === "simplify") {
      title = "Simplify mesh";
      const s = preview?.stats as SimplifyStats | undefined;
      annotations = lost([panel.id]);
      const risky = !!s && (Math.abs(s.volumeChange) > 0.01 || s.sizeChange > 0.005);
      body = <>
        <label className="flex items-center gap-2 text-muted">Allowed deviation
          <input type="range" min={0.01} max={1} step={0.01} value={panel.tolerance} onChange={(e) => setPanel({ ...panel, tolerance: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--accent)]" data-testid="simplify-tolerance" />
          <span className="num w-14 text-right text-ink">{panel.tolerance.toFixed(2)} mm</span>
        </label>
        {s && <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 text-[12px]" data-testid="simplify-stats">
          <dt className="text-muted">Triangles</dt><dd className="num">{s.before.toLocaleString("en")} → {s.after.toLocaleString("en")}</dd>
          <dt className="text-muted">Reduction</dt><dd className="num">{s.before ? Math.round((1 - s.after / s.before) * 100) : 0}%</dd>
          <dt className="text-muted">Volume change</dt><dd className={cn("num", Math.abs(s.volumeChange) > 0.01 && "text-warn")}>{(s.volumeChange * 100).toFixed(2)}%</dd>
        </dl>}
        {risky && <p className="mt-1 text-[11.5px] text-warn" data-testid="simplify-warning">This deviation changes the model&apos;s size or volume noticeably: small details may be lost. Lower it to keep them.</p>}
        <p className="mt-1.5 text-[11.5px] text-muted">The green preview is the simplified surface; no point moves more than the allowed deviation.</p>
      </>;
    } else {
      title = "Remove small parts";
      annotations = lost([panel.id]);
      body = <>
        <label className="flex items-center gap-2 text-muted">Smaller than
          <input type="range" min={0.001} max={0.5} step={0.001} value={panel.minShare} onChange={(e) => setPanel({ ...panel, minShare: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--accent)]" data-testid="cleanup-share" />
          <span className="num w-20 text-right text-ink">{(panel.minShare * 100).toFixed(1)}% of largest</span>
        </label>
        {preview?.note && <p className="mt-1 text-[12px]" data-testid="cleanup-note">{preview.note}</p>}
      </>;
    }
    blocked ||= panel.kind === "text" && !panel.def.text.trim();
    return (
      <div className="absolute bottom-3 left-1/2 z-20 w-[min(94%,25rem)] -translate-x-1/2 rounded-xl border border-line bg-surface/97 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="dialog" aria-label={title} data-testid={`${panel.kind}-panel`}>
        <div className="mb-2 flex items-center justify-between"><p className="font-medium">{title}</p><button type="button" onClick={close} aria-label="Close" className="text-muted hover:text-ink"><X size={15} /></button></div>
        {body}
        {annotations && <p className="mt-1.5 text-[11.5px] text-warn" data-testid="solid-annotations">The new geometry won&apos;t keep painting, height ranges or a layer profile: they belong to the old triangles. Undo brings them back.</p>}
        {state.busy && <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted"><Loader2 size={12} className="animate-spin" /> {state.busy}</p>}
        {state.error && <p className="mt-1.5 text-[11.5px] text-danger" role="alert" data-testid="solid-error">{state.error}</p>}
        <div className="mt-2.5 flex justify-end gap-2">
          <button type="button" className={btn} onClick={close}>Cancel</button>
          <button type="button" className={primaryBtn} disabled={blocked} onClick={apply} data-testid={`${panel.kind}-apply`}>{applyLabel}</button>
        </div>
      </div>
    );
  })() : null;

  return { singleButtons, multiButtons, panel: panelNode, openBoolean, openText, openSimplify, openCleanup, open: !!panel };
}

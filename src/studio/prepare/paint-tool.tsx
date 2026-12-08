"use client";

/**
 * Painting mode (v2.6): support enforce / block and seam prefer / avoid, painted on the selected
 * object's (or part's) full-resolution triangles in the viewport.
 *
 * A left-drag on the model paints; a drag that starts off the model still turns the camera. The
 * brush covers connected, camera-facing triangles within its radius (src/lib/mesh/paint.ts), so
 * it never paints a surface behind the one under the pointer. Each stroke is one undo step. The
 * coloured overlay (and its GPU buffers) exists only while painting.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as THREE from "three";
import { Brush, Eraser, X } from "lucide-react";
import { matrixOf } from "@/lib/mesh/transform";
import { PaintSurface, toWorld } from "@/lib/mesh/paint";
import { cn } from "@/components/ui/cn";
import { emitStudio } from "../learn/events";
import { inPractice } from "@/lib/local-store";
import type { StudioEngine } from "../engine/engine";
import type { PrepareStore } from "./store";

export type PaintKind = "support" | "seam" | "material";
const COLORS: Record<Exclude<PaintKind, "material">, [string, string]> = { support: ["#22a55e", "#e5484d"], seam: ["#2f80ed", "#f5a524"] };
const LABELS: Record<Exclude<PaintKind, "material">, [string, string]> = { support: ["Enforce", "Block"], seam: ["Prefer seam", "Avoid seam"] };
const TITLES: Record<PaintKind, [string, string]> = { support: ["Paint supports", "Clear support painting"], seam: ["Paint seams", "Clear seam painting"], material: ["Paint materials", "Clear material painting"] };
const noop = () => () => {};

export function usePaintTool({ engine, store }: { engine: StudioEngine | null; store: PrepareStore | null }) {
  const [state, setState] = useState<{ id: string; kind: PaintKind } | null>(null);
  const [value, setValue] = useState(1);
  const [radius, setRadius] = useState(3);
  const live = useRef({ value, radius });
  useEffect(() => { live.current = { value, radius }; }, [value, radius]);
  const snap = useSyncExternalStore(store?.subscribe ?? noop, () => store?.getSnapshot() ?? null, () => null);
  const entity = state && snap ? snap.state.entities.find((e) => e.id === state.id && e.kind === "mesh") : null;
  // v2.7.2: material painting uses the plate's materials (brush 1…N = material N, 0 = the object's own).
  const plateOf = entity && entity.kind === "mesh" && snap ? (entity.parentId ? snap.state.entities.find((e) => e.id === entity.parentId) : entity) : null;
  const slots = snap && plateOf && plateOf.kind === "mesh" ? snap.state.plates.find((p) => p.id === (plateOf.plateId ?? snap.state.plates[0].id))?.materials?.slots ?? [] : [];
  const brush: { v: number; color: string | null; label: string }[] = !state ? []
    : state.kind === "material" ? [...slots.map((sl, i) => ({ v: i + 1, color: sl.color, label: sl.label || `Material ${i + 1}` })), { v: 0, color: null, label: "Erase" }]
      : [1, 2, 0].map((v) => ({ v, color: v ? COLORS[state.kind as "support"][v - 1] : null, label: v ? LABELS[state.kind as "support"][v - 1] : "Erase" }));
  const slotColors = slots.map((x) => x.color).join(",");

  // Session: surface + overlay for one object and kind; rebuilt when its geometry or placement changes.
  useEffect(() => {
    if (!state || !engine || !store || !entity || entity.kind !== "mesh") return;
    const asset = store.assets.get(entity.assetId);
    if (!asset) return;
    const world = toWorld(asset.positions, matrixOf(entity.transform).elements);
    const surface = new PaintSurface(world);
    const tris = surface.count;
    let values = entity.paint?.[state.kind]?.length === tris ? entity.paint[state.kind]!.slice() : new Uint8Array(tris);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(world, 3));
    const colors = new Float32Array(tris * 12);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 4));
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 6;
    engine.models.group.add(mesh);
    const cols = (state.kind === "material" ? slotColors.split(",") : COLORS[state.kind]).map((c) => new THREE.Color(c || "#888888"));
    const paintTri = (t: number) => {
      const v = values[t];
      const c = v ? cols[v - 1] ?? null : null;
      for (let k = 0; k < 3; k++) colors.set(c ? [c.r, c.g, c.b, 0.85] : [0, 0, 0, 0], t * 12 + k * 4);
    };
    for (let t = 0; t < tris; t++) paintTri(t);
    (g.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
    engine.requestRender();

    let stroke: Uint8Array | null = null;
    const apply = (ray: { origin: [number, number, number]; dir: [number, number, number] }) => {
      const t0 = surface.hit(ray.origin, ray.dir);
      if (t0 < 0) return false;
      const center = surface.pointOn(t0, ray.origin, ray.dir);
      for (const t of surface.brush(t0, center, live.current.radius, ray.dir)) {
        values[t] = live.current.value;
        paintTri(t);
      }
      (g.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
      engine.requestRender();
      return true;
    };
    engine.setPointerTool({
      down: (ray) => {
        stroke = values.slice();
        if (apply(ray)) return true;
        stroke = null;
        return false;
      },
      move: (ray, stroking) => { if (stroking && stroke) apply(ray); },
      up: () => {
        if (!stroke) return;
        const changed = stroke.some((x, i) => x !== values[i]);
        stroke = null;
        if (!changed) return;
        const e = store.getSnapshot().state.entities.find((x) => x.id === state.id);
        if (!e || e.kind !== "mesh") return;
        const next = values.slice();
        store.setModel(state.id, { paint: { ...e.paint, [state.kind]: next.some((x) => x) ? next : undefined } }, TITLES[state.kind][0]);
      },
    });
    // Undo / redo (or Clear) change the stored painting: show it.
    const unsub = store.subscribe(() => {
      const e = store.getSnapshot().state.entities.find((x) => x.id === state.id);
      if (!e || e.kind !== "mesh" || stroke) return;
      const stored = e.paint?.[state.kind];
      if (stored === values) return;
      const next = stored?.length === tris ? stored : new Uint8Array(tris);
      if (next.every((x, i) => x === values[i])) { values = next.slice(); return; }
      values = next.slice();
      for (let t = 0; t < tris; t++) paintTri(t);
      (g.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
      engine.requestRender();
    });
    return () => {
      unsub();
      engine.setPointerTool(null);
      mesh.removeFromParent();
      g.dispose();
      mat.dispose();
      engine.requestRender();
    };
    // Rebuild only when the object, its geometry or placement changes (not on every paint).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.id, state?.kind, engine, store, entity && entity.kind === "mesh" ? entity.assetId : null, entity && entity.kind === "mesh" ? JSON.stringify(entity.transform) : null, slotColors]);

  // The object went away (deleted, undone): leave painting.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leaving the mode is the purpose
    if (state && snap && !entity) setState(null);
  }, [state, snap, entity]);
  useEffect(() => {
    if (!state) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setState(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [state]);

  const start = useCallback((id: string, kind: PaintKind) => {
    emitStudio({ type: "tool-used", tool: kind === "support" ? "paint-support" : kind === "seam" ? "paint-seam" : "paint-material" }, inPractice() ? "practice" : "main");
    setValue(1);
    setState({ id, kind });
  }, []);
  const clear = () => {
    if (!state || !store || !entity || entity.kind !== "mesh") return;
    store.setModel(state.id, { paint: { ...entity.paint, [state.kind]: undefined } }, TITLES[state.kind][1]);
  };

  const panel = state && entity ? (
    <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface/95 px-3 py-2 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="toolbar" aria-label="Painting" data-testid="paint-panel">
      <span className="font-medium">{TITLES[state.kind][0]}</span>
      <span className="text-muted">· {entity.name}</span>
      <div className="flex rounded-lg border border-line bg-sunken p-0.5" role="radiogroup" aria-label="Brush">
        {brush.map((b) => (
          <button key={b.v} type="button" role="radio" aria-checked={value === b.v} onClick={() => setValue(b.v)} data-testid={`paint-mode-${b.v}`}
            className={cn("flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium", value === b.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>
            {b.color ? <span className="size-2 rounded-sm" style={{ background: b.color }} aria-hidden /> : <Eraser size={12} />}
            {b.label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1.5 text-muted"><Brush size={13} aria-hidden /> Size
        <input type="range" min={0.5} max={25} step={0.5} value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label="Brush size (mm)" data-testid="paint-size" />
        <span className="num w-12 text-right text-ink">{radius} mm</span>
      </label>
      <button type="button" className="rounded-md px-2 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-ink" onClick={clear} data-testid="paint-clear">Clear all</button>
      <button type="button" className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-white" onClick={() => setState(null)} data-testid="paint-done"><X size={13} /> Done</button>
      <span className="basis-full text-[11px] text-muted">Drag on the model to paint; drag elsewhere to turn the view. {state.kind === "seam" ? "The engine prefers painted areas for seams but other constraints can still move them." : state.kind === "material" ? "Painted faces print in that material; Erase returns them to the object's own. Every material change costs purge." : "Enforcing needs supports on; with “Only in enforcer volumes”, supports go only where you paint."} Undo: Ctrl/⌘ Z.</span>
    </div>
  ) : null;
  return { start, panel, active: !!state };
}

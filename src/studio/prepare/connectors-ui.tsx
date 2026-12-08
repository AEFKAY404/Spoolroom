"use client";

/**
 * Cut connectors in the Cut panel (v2.11): choose a kind, place connectors on the cutting plane
 * (automatically from the cut surface, or by coordinates), see them in the viewport where they
 * will be, and the check result before cutting. The cut itself (pieces, sockets, dowels) runs in
 * the solid-geometry worker; nothing is applied until Cut.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2, Wand2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { mapSoup } from "@/lib/solid/bridge";
import { CONNECTOR_DEFAULTS, CONNECTOR_KINDS, connectorDepth, connectorPose, planeFrame, type ConnectorKind, type ConnectorReport, type ConnectorSpec, type Vec3 } from "@/lib/solid/connectors";
import { box, cylinder } from "@/lib/mesh/primitives";
import { linearOf } from "@/lib/mesh/overhang";
import type { MeshEntity } from "../scene/workspace";
import type { PrepareStore } from "./store";
import { SolidClient } from "./solid-client";
import type { SolidInput } from "./solid-protocol";

export interface CutPlaneWorld { entityId: string; normal: Vec3; point: Vec3 }

/** The plane in the object's metric frame (rotation·scale applied, origin at the object's position). */
export function metricPlane(e: MeshEntity, p: CutPlaneWorld) {
  const T = e.transform.position;
  const d = p.normal[0] * (p.point[0] - T[0]) + p.normal[1] * (p.point[1] - T[1]) + p.normal[2] * (p.point[2] - T[2]);
  return { normal: p.normal, d };
}

export function solidInput(client: SolidClient, store: PrepareStore, e: MeshEntity): SolidInput | null {
  const a = store.assets.get(e.assetId);
  if (!a) return null;
  const lin = Array.from(linearOf(e.transform.rotationDeg, e.transform.scale));
  return client.input(`${a.id}`, () => a.positions, lin, e.transform.position);
}

/** Preview solids (printer coordinates): pins, dowels and joint keys where the cut will put them. */
function ghostsOf(e: MeshEntity, plane: CutPlaneWorld, specs: ConnectorSpec[]): Float32Array[] {
  const { normal, d } = metricPlane(e, plane);
  const f = planeFrame(normal, d);
  const T = e.transform.position;
  return specs.map((c) => {
    const { lin, o } = connectorPose(f, c);
    let local: Float32Array, z0: number, z1: number;
    if (c.kind === "dowel") { z0 = -c.length / 2; z1 = c.length / 2; local = cylinder(c.size / 2, c.length, 32); }
    else if (c.kind === "square-pin") { z0 = 0; z1 = c.length; local = box(c.size, c.size, c.length); }
    else if (c.kind === "dovetail" || c.kind === "key") { z0 = 0; z1 = c.length; local = box(c.size, 30, c.length); }
    else { z0 = 0; z1 = c.length; local = cylinder(c.size / 2, c.length, 32); }
    const mid = (z0 + z1) / 2;
    const shifted = mapSoup(local, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, mid]);
    return mapSoup(shifted, lin, [o[0] + T[0], o[1] + T[1], o[2] + T[2]]);
  });
}

export function useCutConnectors({ store, entity, plane, enabled, setGhosts }: {
  store: PrepareStore | null; entity: MeshEntity | null; plane: CutPlaneWorld | null; enabled: boolean;
  setGhosts: (g: { positions: Float32Array; color?: string }[]) => void;
}) {
  const client = useRef<SolidClient | null>(null);
  useEffect(() => () => { client.current?.dispose(); client.current = null; }, []);
  const solid = () => (client.current ??= new SolidClient());
  const [kind, setKind] = useState<ConnectorKind>("round-pin");
  const [dims, setDims] = useState(CONNECTOR_DEFAULTS["round-pin"]);
  const [count, setCount] = useState(2);
  const [specs, setSpecs] = useState<ConnectorSpec[]>([]);
  const [report, setReport] = useState<ConnectorReport | null>(null);
  const [status, setStatus] = useState<{ busy?: string; error?: string }>({});

  // A new object or the tool closing clears the connectors.
  const entityId = entity?.id ?? null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset per cut session
    setSpecs([]); setReport(null); setStatus({});
  }, [entityId]);

  const planeKey = plane ? `${plane.normal.map((x) => x.toFixed(4))}|${plane.point.map((x) => x.toFixed(2))}` : "";
  // Viewport preview.
  const ghosts = useMemo(() => (enabled && entity && plane && specs.length ? ghostsOf(entity, plane, specs) : []), [enabled, entity, plane, specs]);
  useEffect(() => {
    setGhosts(ghosts.map((positions, i) => ({ positions, color: report?.issues.some((x) => x.index === i) ? "#d64545" : "#ff4f12" })));
  }, [ghosts, report, setGhosts]);
  useEffect(() => () => setGhosts([]), [setGhosts]);

  // Check (debounced): every change re-runs the cut in the worker without applying it.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!enabled || !store || !entity || !plane || !specs.length) { setReport(null); return; }
      const obj = solidInput(solid(), store, entity);
      if (!obj) return;
      const { normal, d } = metricPlane(entity, plane);
      const j = solid().run({ op: "connect", obj, normal, d, specs, preview: true });
      j.promise.then((r) => { setReport(r.report); setStatus({}); }, (e: Error) => { if (e.message !== "cancelled") setStatus({ error: e.message }); });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- planeKey stands for the plane
  }, [enabled, store, entity, planeKey, specs]);

  const autoPlace = () => {
    if (!store || !entity || !plane) return;
    const obj = solidInput(solid(), store, entity);
    if (!obj) return;
    const { normal, d } = metricPlane(entity, plane);
    setStatus({ busy: "Finding room on the cut surface…" });
    solid().run({ op: "layout", obj, normal, d, count, spec: { kind, size: dims.size, clearance: dims.clearance } }).promise.then((lay) => {
      if (!lay.points.length) { setStatus({ error: lay.area > 0 ? "No room for this connector size on the cut surface: try a smaller size or fewer connectors." : "The plane doesn't cross the object." }); return; }
      setSpecs(lay.points.map(([u, v]) => ({ kind, ...dims, u: +u.toFixed(2), v: +v.toFixed(2), rotationDeg: 0 })));
      setStatus(lay.points.length < count ? { error: `Room for ${lay.points.length} of ${count}.` } : {});
    }, (e: Error) => setStatus({ error: e.message }));
  };
  const setKindAll = (k: ConnectorKind) => {
    setKind(k);
    const d = CONNECTOR_DEFAULTS[k];
    setDims(d);
    setSpecs((s) => s.map((c) => ({ ...c, kind: k, ...d })));
  };
  const setDim = (key: "size" | "length" | "clearance", v: number) => {
    if (!Number.isFinite(v) || v <= 0 && key !== "clearance") return;
    setDims((d) => ({ ...d, [key]: v }));
    setSpecs((s) => s.map((c) => ({ ...c, [key]: v })));
  };
  const patch = (i: number, p: Partial<ConnectorSpec>) => setSpecs((s) => s.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const blocking = !!report?.issues.length;

  const num = (label: string, value: number, set: (v: number) => void, testid: string, step = 0.1) => (
    <label className="flex items-center gap-1 text-[11.5px] text-muted">{label}
      <input type="number" step={step} value={value} onChange={(e) => set(Number(e.target.value))} className="num h-7 w-14 rounded-md border border-line bg-surface px-1 text-right text-[12px] text-ink" data-testid={testid} />
    </label>
  );
  const section = enabled ? (
    <div className="mt-2 rounded-lg border border-line bg-sunken/60 p-2" data-testid="cut-connectors">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">Connectors</p>
        <select value={kind} onChange={(e) => setKindAll(e.target.value as ConnectorKind)} className="h-7 rounded-md border border-line bg-surface px-1 text-[12px]" aria-label="Connector kind" data-testid="connector-kind">
          {CONNECTOR_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
        {num(kind === "round-pin" || kind === "dowel" ? "Diameter" : "Width", dims.size, (v) => setDim("size", v), "connector-size")}
        {num(kind === "dowel" ? "Length" : kind === "dovetail" || kind === "key" ? "Height" : "Pin length", dims.length, (v) => setDim("length", v), "connector-length")}
        {num("Clearance", dims.clearance, (v) => setDim("clearance", Math.max(0, v)), "connector-clearance", 0.05)}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1 text-[11.5px] text-muted">Count
          <input type="number" min={1} max={8} value={count} onChange={(e) => setCount(Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 1))))} className="num h-7 w-10 rounded-md border border-line bg-surface px-1 text-right text-[12px] text-ink" data-testid="connector-count" />
        </label>
        <button type="button" onClick={autoPlace} className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[12px] font-medium hover:bg-surface-2" data-testid="connector-auto"><Wand2 size={12} /> Place automatically</button>
        <button type="button" onClick={() => setSpecs((s) => [...s, { kind, ...dims, u: 0, v: 0, rotationDeg: 0 }])} className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted hover:text-ink" data-testid="connector-add"><Plus size={12} /> Add</button>
      </div>
      {specs.length > 0 && (
        <ul className="mt-1.5 space-y-1" data-testid="connector-list">
          {specs.map((c, i) => (
            <li key={i} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1 py-0.5", report?.issues.some((x) => x.index === i) && "bg-danger/8")} data-testid="connector-item">
              <span className="num w-4 text-[11px] text-faint">{i + 1}</span>
              {num("u", c.u, (v) => patch(i, { u: v }), `connector-u-${i}`, 0.5)}
              {num("v", c.v, (v) => patch(i, { v }), `connector-v-${i}`, 0.5)}
              {num("°", c.rotationDeg, (v) => patch(i, { rotationDeg: v }), `connector-rot-${i}`, 15)}
              <button type="button" onClick={() => setSpecs((s) => s.filter((_, j) => j !== i))} className="ml-auto rounded p-1 text-muted hover:text-ink" aria-label={`Remove connector ${i + 1}`}><Trash2 size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      {status.busy && <p className="mt-1 text-[11.5px] text-muted">{status.busy}</p>}
      {status.error && <p className="mt-1 text-[11.5px] text-warn" role="alert" data-testid="connector-error">{status.error}</p>}
      {report?.issues.map((x, i) => <p key={i} className="mt-1 text-[11.5px] text-danger" role="alert" data-testid="connector-issue">{x.text}</p>)}
      {report && !report.issues.length && specs.length > 0 && (
        <p className="mt-1 text-[11.5px] text-ok" data-testid="connector-ok">
          {kind === "dowel" ? `${specs.length} dowel${specs.length > 1 ? "s" : ""} with a socket on each side, each ${connectorDepth(specs[0]).toFixed(1)} mm deep.` : kind === "dovetail" || kind === "key" ? "The joint slides in along its arrow direction (turn it with °)." : `${specs.length} pin${specs.length > 1 ? "s" : ""} on the lower part, matching sockets ${connectorDepth(specs[0]).toFixed(1)} mm deep in the upper part.`} Clearance {specs[0].clearance} mm per side.
        </p>
      )}
      <p className="mt-1 text-[10.5px] text-faint">Positions are millimetres on the cutting plane. Fit depends on your printer and material: test print a small cut first. No strength is implied.</p>
    </div>
  ) : null;

  return { section, specs, blocking, client: solid, kindLabel: CONNECTOR_KINDS.find((k) => k.id === kind)!.label };
}

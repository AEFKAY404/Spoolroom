"use client";

/**
 * v2.6 object model in the inspector: what's inside an object (parts, negative volumes,
 * modifiers, support volumes), settings for one object or volume, height ranges and the
 * layer-height profile. Settings show what they inherit from the plate; anything changed is
 * marked and can be reset. Only settings the engine applies at that scope are offered
 * (src/lib/slicing/scopes.ts).
 */
import { Fragment, useMemo, useState } from "react";
import { Brush, Layers, RotateCcw, Trash2, X } from "lucide-react";
import { FIELDS, type Field, type PrintSettings } from "@/lib/slicing/settings/schema";
import { rangeIssues, scopeOf, type HeightRange } from "@/lib/slicing/scopes";
import { layerProfileIssues } from "@/lib/slicing/contract";
import { adaptiveSamples, brushSamples, fromProfile, layerZs, smoothSamples, STEP, toProfile, uniformSamples, type Limits } from "@/lib/slicing/layer-profile";
import { cn } from "@/components/ui/cn";
import { VOLUME_LABELS, type MeshEntity, type VolumeRole } from "../scene/workspace";
import { VOLUME_COLORS } from "../engine/model-renderer";
import type { PrepareStore } from "./store";

const btn = "inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-[12px] font-medium hover:bg-surface-2 disabled:opacity-40";
const field = (id: string) => FIELDS.find((f) => f.id === id) as Field | undefined;
const show = (f: Field | undefined, v: unknown) => {
  if (v === undefined) return "—";
  if (f?.kind === "enum") return f.options.find((o) => o.value === v)?.label ?? String(v);
  if (f?.kind === "bool") return v ? "On" : "Off";
  return `${v}${f && "unit" in f && f.unit ? ` ${f.unit === "%" ? "%" : f.unit}` : ""}`;
};

export const VOLUME_HELP: Record<VolumeRole, string> = {
  "part": "Printed as part of the object, with its own settings if you set any.",
  "negative-volume": "Cut out of the object when it's sliced: holes and cavities. Never printed.",
  "modifier": "Changes settings only inside its shape. Never printed.",
  "support-enforcer": "Supports are generated inside this volume (with supports on).",
  "support-blocker": "No supports are generated inside this volume.",
};

/** Setting overrides for one scope: inherited values, changed marker, reset. */
export function OverridesEditor({ scope, value, base, onChange, testid }: {
  scope: keyof typeof scopeOf;
  value: Record<string, unknown> | undefined;
  base: PrintSettings | null;
  onChange: (next: Record<string, unknown> | undefined, label: string) => void;
  testid?: string;
}) {
  const v = value ?? {};
  const keys = Object.keys(v).filter((k) => scopeOf[scope].includes(k));
  const free = scopeOf[scope].filter((k) => !keys.includes(k));
  const set = (k: string, x: unknown) => onChange({ ...v, [k]: x }, `Set ${field(k)?.label ?? k}`);
  const reset = (k: string) => {
    const n = { ...v };
    delete n[k];
    onChange(Object.keys(n).length ? n : undefined, `Reset ${field(k)?.label ?? k}`);
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid={testid}>
      {keys.map((k) => {
        const f = field(k);
        const inherited = base?.[k as keyof PrintSettings];
        const changed = inherited === undefined || inherited !== v[k];
        return (
          <div key={k} className="grid grid-cols-[1fr_auto_auto] items-center gap-1.5 text-[12px]" data-testid="override-row" data-key={k}>
            <span className="min-w-0">
              <span className="flex items-center gap-1 truncate">{changed && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label="Changed here" />}{f?.label ?? k}</span>
              <span className="block truncate text-[11px] text-muted">Plate: {show(f, inherited)}</span>
            </span>
            <Input f={f} value={v[k]} onChange={(x) => set(k, x)} testid={`override-${k}`} />
            <button type="button" className="text-muted hover:text-ink" aria-label={`Reset ${f?.label ?? k} to the plate's value`} title="Use the plate's value" onClick={() => reset(k)} data-testid="override-reset"><RotateCcw size={13} /></button>
          </div>
        );
      })}
      {free.length > 0 && (
        <select className="h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink" value="" aria-label="Change a setting here" data-testid={testid ? `${testid}-add` : undefined}
          onChange={(e) => { const k = e.target.value; if (k) set(k, base?.[k as keyof PrintSettings] ?? (field(k)?.kind === "bool" ? false : 0)); }}>
          <option value="">Change a setting…</option>
          {free.map((k) => <option key={k} value={k}>{field(k)?.label ?? k}</option>)}
        </select>
      )}
    </div>
  );
}

function Input({ f, value, onChange, testid }: { f: Field | undefined; value: unknown; onChange: (v: unknown) => void; testid: string }) {
  if (f?.kind === "enum") return (
    <select className="h-7 max-w-28 rounded-md border border-line bg-surface px-1 text-[12px]" value={String(value)} onChange={(e) => onChange(e.target.value)} data-testid={testid}>
      {f.options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
  if (f?.kind === "bool") return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} data-testid={testid} aria-label={f.label} />;
  const n = f?.kind === "number" ? f : null;
  return (
    <input type="number" className="num h-7 w-20 rounded-md border border-line bg-surface px-1.5 text-right text-[12px]" defaultValue={Number(value)} key={String(value)} min={n?.min} max={n?.max} step={n?.step}
      onBlur={(e) => { const x = Number(e.target.value); if (Number.isFinite(x) && x !== value) onChange(n ? Math.max(n.min, Math.min(n.max, x)) : x); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid={testid} aria-label={f?.label} />
  );
}

/** Height ranges of an object: settings that apply between two heights. */
export function RangesEditor({ ranges, height, base, onChange }: {
  ranges: HeightRange[] | undefined;
  height: number;
  base: PrintSettings | null;
  onChange: (next: HeightRange[] | undefined, label: string) => void;
}) {
  const list = ranges ?? [];
  const issues = rangeIssues(list, height);
  const put = (i: number, r: HeightRange | null, label: string) => {
    const next = list.flatMap((x, k) => (k === i ? (r ? [r] : []) : [x]));
    onChange(next.length ? next : undefined, label);
  };
  const add = () => {
    const top = list.reduce((m, r) => Math.max(m, r.max), 0);
    const min = +Math.min(top || height / 2, height - 0.5).toFixed(2);
    onChange([...list, { min, max: +height.toFixed(2), overrides: {} }], "Add height range");
  };
  return (
    <div className="flex flex-col gap-2" data-testid="height-ranges">
      {list.map((r, i) => (
        <div key={i} className="rounded-lg border border-line p-2" data-testid="height-range">
          <div className="flex items-center gap-1.5 text-[12px]">
            <span className="text-muted">From</span>
            <Num value={r.min} onChange={(x) => put(i, { ...r, min: x }, "Edit height range")} testid="range-min" />
            <span className="text-muted">to</span>
            <Num value={r.max} onChange={(x) => put(i, { ...r, max: x }, "Edit height range")} testid="range-max" />
            <span className="text-muted">mm</span>
            <button type="button" className="ml-auto text-muted hover:text-ink" aria-label="Remove this range" onClick={() => put(i, null, "Remove height range")}><X size={13} /></button>
          </div>
          <div className="mt-1.5"><OverridesEditor scope="range" value={r.overrides} base={base} onChange={(o) => put(i, { ...r, overrides: o ?? {} }, "Edit height range")} testid="range-overrides" /></div>
        </div>
      ))}
      {issues.map((m) => <p key={m} className="text-[11.5px] text-danger" role="alert">{m}</p>)}
      <button type="button" className={cn(btn, "self-start")} onClick={add} data-testid="add-range"><Layers size={13} /> Add height range</button>
      <p className="text-[11px] text-muted">Object height: {height.toFixed(2)} mm. Ranges can&apos;t overlap; a range&apos;s settings win over the object&apos;s, and a modifier&apos;s win inside it.</p>
    </div>
  );
}

function Num({ value, onChange, testid }: { value: number; onChange: (v: number) => void; testid: string }) {
  return <input type="number" step={0.1} className="num h-7 w-16 rounded-md border border-line bg-surface px-1.5 text-right text-[12px]" defaultValue={value} key={value}
    onBlur={(e) => { const x = Number(e.target.value); if (Number.isFinite(x) && x !== value) onChange(+x.toFixed(3)); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid={testid} />;
}

/**
 * Manual layer heights: a chart of layer height against height on the object. Drag on it to
 * thin or thicken layers around a height; Automatic fits the surface; Smooth evens it out.
 */
export function LayerProfileEditor({ profile, limits, world, onChange }: {
  profile: number[] | undefined;
  limits: Limits;
  /** The object's triangles as placed (printer mm), for the automatic profile. */
  world: () => Float32Array | null;
  onChange: (next: number[] | undefined, label: string) => void;
}) {
  const [quality, setQuality] = useState(0.5);
  const [brush, setBrush] = useState(2);
  const [draft, setDraft] = useState<number[] | null>(null);
  const samples = useMemo(() => draft ?? (profile ? fromProfile(profile, limits) : null), [draft, profile, limits]);
  const W = 240, H = 150, pad = 4;
  const x = (h: number) => pad + ((h - limits.min) / Math.max(1e-6, limits.max - limits.min)) * (W - 2 * pad);
  const y = (z: number) => H - pad - (z / Math.max(1e-6, limits.height)) * (H - 2 * pad);
  const zs = useMemo(() => (profile ? layerZs(profile, limits) : null), [profile, limits]);
  const issues = profile ? layerProfileIssues(profile, limits.height, limits.first, { layerHeight: { min: limits.min, max: limits.max } }) : [];
  const commit = (s: number[], label: string) => { setDraft(null); onChange(toProfile(s, limits), label); };
  const at = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
    return { h: limits.min + ((px - pad) / (W - 2 * pad)) * (limits.max - limits.min), z: ((H - pad - py) / (H - 2 * pad)) * limits.height };
  };
  const stroke = (e: React.PointerEvent<SVGSVGElement>) => {
    const { h, z } = at(e);
    setDraft(brushSamples(samples ?? uniformSamples(limits, limits.max), limits, z, brush, h, 0.5));
  };
  return (
    <div className="flex flex-col gap-2" data-testid="layer-profile">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none rounded-lg border border-line bg-sunken" role="img" aria-label="Layer height by height on the object"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); stroke(e); }}
        onPointerMove={(e) => { if (e.buttons & 1) stroke(e); }}
        onPointerUp={() => { if (draft) commit(draft, "Edit layer heights"); }} data-testid="layer-chart">
        {zs && zs.map((z, i) => i % Math.max(1, Math.round(zs.length / 120)) === 0 && <line key={i} x1={pad} x2={W - pad} y1={y(z)} y2={y(z)} className="stroke-line" strokeWidth={0.4} />)}
        {samples ? (
          <polyline fill="none" className="stroke-accent" strokeWidth={1.6} points={samples.map((h, i) => `${x(h)},${y(Math.min(limits.height, limits.first + i * STEP))}`).join(" ")} />
        ) : (
          <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-muted text-[10px]">Uniform layers — drag to change</text>
        )}
        <text x={pad + 2} y={H - 6} className="fill-muted text-[8px]">{limits.min} mm</text>
        <text x={W - pad - 2} y={H - 6} textAnchor="end" className="fill-muted text-[8px]">{limits.max} mm</text>
      </svg>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={btn} onClick={() => { const w = world(); if (w) commit(adaptiveSamples(w, limits, quality), "Automatic layer heights"); }} data-testid="layer-auto">Automatic</button>
        <button type="button" className={btn} disabled={!samples} onClick={() => samples && commit(smoothSamples(samples, limits), "Smooth layer heights")} data-testid="layer-smooth">Smooth</button>
        <button type="button" className={btn} disabled={!profile} onClick={() => { setDraft(null); onChange(undefined, "Uniform layers"); }} data-testid="layer-reset">Reset to uniform</button>
      </div>
      <label className="flex items-center gap-2 text-[11.5px] text-muted">Detail
        <input type="range" min={0} max={1} step={0.05} value={quality} onChange={(e) => setQuality(Number(e.target.value))} aria-label="Quality against speed for Automatic" className="flex-1" /> Speed
      </label>
      <label className="flex items-center gap-2 text-[11.5px] text-muted">Brush
        <input type="range" min={0.5} max={10} step={0.5} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label="Brush height (mm)" className="flex-1" /><span className="num w-12 text-right">{brush} mm</span>
      </label>
      {profile && zs && <p className="text-[11px] text-muted" data-testid="layer-count">{zs.length} layers · {Math.min(...profile.filter((_, i) => i % 2 && i > 1))}–{Math.max(...profile.filter((_, i) => i % 2 && i > 1))} mm · first {limits.first} mm</p>}
      {issues.map((m) => <p key={m} className="text-[11.5px] text-danger" role="alert">{m}</p>)}
      <p className="text-[11px] text-muted">Within {limits.min}–{limits.max} mm for this printer. Layers that skip over fine features can leave them out; check Preview.</p>
    </div>
  );
}

/** One object's model section: what's inside it and what differs from the plate. */
export function ObjectModelPanel({ store, one, volumes, base, limits, world, onPaint }: {
  store: PrepareStore;
  one: MeshEntity;
  volumes: MeshEntity[];
  base: PrintSettings | null;
  limits: Limits | null;
  world: () => Float32Array | null;
  onPaint: (kind: "support" | "seam" | "material") => void;
}) {
  const others = store.getSnapshot().meshes.filter((m) => m.id !== one.id && !store.getSnapshot().volumes.some((v) => v.parentId === m.id));
  const painted = (k: "support" | "seam") => !!one.paint?.[k]?.some((x) => x);
  const count = Object.keys(one.overrides ?? {}).length;
  return (
    <Fragment>
      <section className="border-b border-line px-4 py-3" data-testid="object-parts">
        <div className="flex flex-wrap items-center gap-1.5">
          <select className="h-7 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink" value="" aria-label="Add to this object" data-testid="add-volume"
            onChange={(e) => {
              const [role, kind] = e.target.value.split("|");
              if (!role) return;
              const id = store.addVolume(one.id, role as VolumeRole, kind as "cube" | "cylinder" | "sphere");
              if (id) store.select(id);
            }}>
            <option value="">Add to object…</option>
            {(["part", "negative-volume", "modifier", "support-enforcer", "support-blocker"] as const).map((r) => (
              <optgroup key={r} label={VOLUME_LABELS[r]}>
                {(["cube", "cylinder", "sphere"] as const).map((k) => <option key={k} value={`${r}|${k}`}>{VOLUME_LABELS[r]} ({k === "cube" ? "box" : k})</option>)}
              </optgroup>
            ))}
          </select>
          {others.length > 0 && (
            <select className="h-7 max-w-44 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink" value="" aria-label="Use another object inside this one" data-testid="attach-object"
              onChange={(e) => { const [id, role] = e.target.value.split("|"); if (id && store.attachAs(id, one.id, role as VolumeRole)) store.select(id); }}>
              <option value="">Use another object as…</option>
              {others.map((m) => (["part", "negative-volume", "modifier"] as const).map((r) => <option key={`${m.id}|${r}`} value={`${m.id}|${r}`}>{m.name} → {VOLUME_LABELS[r].toLowerCase()}</option>))}
            </select>
          )}
        </div>
        {volumes.length > 0 && <p className="mt-1.5 text-[11px] text-muted">{volumes.length} inside: select one in the list to move, scale or change it.</p>}
      </section>

      <details className="border-b border-line px-4 py-3 text-[12.5px]" data-testid="object-settings" open={count > 0 || undefined}>
        <summary className="cursor-pointer text-ink-2">Settings for this object {count > 0 && <span className="num ml-1 rounded bg-accent/15 px-1 text-[11px] text-accent">{count} changed</span>}</summary>
        <div className="mt-2"><OverridesEditor scope="object" value={one.overrides} base={base} onChange={(o, label) => store.setModel(one.id, { overrides: o }, label)} testid="object-overrides" /></div>
        <p className="mt-1.5 text-[11px] text-muted">Changes here apply to this object only; everything else follows the plate&apos;s settings. Changing them makes only this plate&apos;s slice out of date.</p>
      </details>

      <details className="border-b border-line px-4 py-3 text-[12.5px]" data-testid="object-ranges" open={one.ranges?.length ? true : undefined}>
        <summary className="cursor-pointer text-ink-2">Settings by height {one.ranges?.length ? <span className="num text-muted">· {one.ranges.length}</span> : null}</summary>
        <div className="mt-2">{limits && <RangesEditor ranges={one.ranges} height={limits.height} base={base} onChange={(r, label) => store.setModel(one.id, { ranges: r }, label)} />}</div>
      </details>

      <details className="border-b border-line px-4 py-3 text-[12.5px]" data-testid="object-layers" open={one.layerProfile ? true : undefined}>
        <summary className="cursor-pointer text-ink-2">Layer heights {one.layerProfile ? <span className="text-muted">· variable</span> : <span className="text-muted">· uniform</span>}</summary>
        <div className="mt-2">{limits ? <LayerProfileEditor profile={one.layerProfile} limits={limits} world={world} onChange={(p, label) => store.setModel(one.id, { layerProfile: p }, label)} /> : <p className="text-muted">Choose a printer first.</p>}</div>
      </details>

      <section className="border-b border-line px-4 py-3" data-testid="object-paint">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={btn} onClick={() => onPaint("support")} data-testid="paint-support"><Brush size={13} /> Paint supports{painted("support") && <span className="size-1.5 rounded-full bg-accent" aria-label="Painted" />}</button>
          <button type="button" className={btn} onClick={() => onPaint("seam")} data-testid="paint-seam"><Brush size={13} /> Paint seams{painted("seam") && <span className="size-1.5 rounded-full bg-accent" aria-label="Painted" />}</button>
          {materialsOf(store, one) && <button type="button" className={btn} onClick={() => onPaint("material")} data-testid="paint-material"><Brush size={13} /> Paint materials{one.paint?.material?.some((x) => x) && <span className="size-1.5 rounded-full bg-accent" aria-label="Painted" />}</button>}
        </div>
      </section>
      <SlotPicker store={store} one={one} />
    </Fragment>
  );
}

/** A selected volume: what it does, its settings (parts, modifiers), detach or delete. */
export function VolumePanel({ store, one, base, onPaint }: { store: PrepareStore; one: MeshEntity; base: PrintSettings | null; onPaint: (kind: "support" | "seam" | "material") => void }) {
  const role = one.role!;
  return (
    <section className="border-b border-line px-4 py-3" data-testid="volume-panel">
      <p className="flex items-center gap-1.5 text-[12.5px]"><span className="size-2.5 rounded-sm" style={{ background: VOLUME_COLORS[role] }} aria-hidden />{VOLUME_HELP[role]}</p>
      <select className="mt-2 h-8 w-full rounded-lg border border-line bg-surface px-2 text-[12.5px]" value={role} onChange={(e) => store.setVolumeRole(one.id, e.target.value as VolumeRole)} aria-label="Volume type" data-testid="volume-role">
        {(["part", "negative-volume", "modifier", "support-enforcer", "support-blocker"] as const).map((r) => <option key={r} value={r}>{VOLUME_LABELS[r]}</option>)}
      </select>
      {(role === "part" || role === "modifier") && (
        <div className="mt-2">
          <p className="mb-1 text-[11.5px] text-muted">{role === "modifier" ? "Settings inside this modifier" : "Settings for this part"}</p>
          <OverridesEditor scope="region" value={one.overrides} base={base} onChange={(o, label) => store.setModel(one.id, { overrides: o }, label)} testid="volume-overrides" />
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" className={btn} onClick={() => one.parentId && store.select(one.parentId)}>Select its object</button>
        {role === "part" && <button type="button" className={btn} onClick={() => onPaint("support")}><Brush size={13} /> Paint</button>}
        {role === "part" && materialsOf(store, one) && <button type="button" className={btn} onClick={() => onPaint("material")}><Brush size={13} /> Paint materials</button>}
        {role === "part" && <button type="button" className={btn} onClick={() => store.detach(one.id)} data-testid="detach-part">Make separate object</button>}
        <button type="button" className={btn} onClick={() => store.deleteSelected()}><Trash2 size={13} /> Delete</button>
      </div>
      {role === "part" && <div className="-mx-4 mt-2"><SlotPicker store={store} one={one} /></div>}
      <p className="mt-2 text-[11.5px] text-muted">Move, turn and scale it with the gizmo or the fields above. It moves with its object.{role === "modifier" ? " Where modifiers overlap, the one added later wins." : ""}</p>
    </section>
  );
}

/** v2.7.2: the materials of the plate an object (or a part's object) is on, if it has several. */
function materialsOf(store: PrepareStore, one: MeshEntity) {
  const snap = store.getSnapshot();
  const owner = one.parentId ? snap.state.entities.find((e) => e.id === one.parentId) : one;
  const plateId = (owner?.kind === "mesh" ? owner.plateId : undefined) ?? snap.state.plates[0].id;
  return snap.state.plates.find((p) => p.id === plateId)?.materials ?? null;
}

/** v2.7.2: which material an object or printable part prints with (one undo step per change). */
function SlotPicker({ store, one }: { store: PrepareStore; one: MeshEntity }) {
  const m = materialsOf(store, one);
  if (!m) return null;
  const cur = one.slot ?? 1;
  return (
    <section className="border-b border-line px-4 py-3" data-testid="slot-picker">
      <p className="mb-1.5 text-[11.5px] text-muted">{one.role ? "This part prints in" : "This object prints in"}</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Material">
        {m.slots.map((sl, i) => (
          <button key={i} type="button" role="radio" aria-checked={cur === i + 1} onClick={() => store.assignSlot([one.id], i + 1)} data-testid={`slot-${i + 1}`}
            className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[12px]", cur === i + 1 ? "border-accent bg-accent/10 text-ink" : "border-line text-muted hover:text-ink")}>
            <span className="size-3 rounded-sm border border-line" style={{ background: sl.color }} aria-hidden />
            <span className="num">{i + 1}</span> {sl.label || sl.material}
          </button>
        ))}
      </div>
      {cur > m.slots.length && <p className="mt-1 text-[11.5px] text-danger" role="alert">Material {cur} isn&apos;t loaded on this plate: choose one of these.</p>}
    </section>
  );
}

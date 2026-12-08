"use client";

import { Pause, Play, RotateCcw, StepBack, StepForward } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { duration } from "@/lib/format";
import type { LayerInfo } from "@/lib/toolpath/types";

export type LayerMode = "all" | "upto" | "single" | "range";
export type PlayMode = "off" | "seq" | "time";

export interface LayerControlsProps {
  layers: LayerInfo[];
  mode: LayerMode;
  sel: number;
  range: [number, number];
  onMode: (m: LayerMode) => void;
  onSel: (i: number) => void;
  onRange: (r: [number, number]) => void;
  compact?: boolean;
}

const MODES: { v: LayerMode; label: string }[] = [
  { v: "all", label: "All" },
  { v: "upto", label: "Up to" },
  { v: "single", label: "Only" },
  { v: "range", label: "Range" },
];

const label = (l: LayerInfo | undefined) => (!l ? "—" : l.kind === "startup" ? "Start" : String(l.number));

export function LayerControls({ layers, mode, sel, range, onMode, onSel, onRange, compact }: LayerControlsProps) {
  const last = Math.max(0, layers.length - 1);
  const total = layers.filter((l) => l.kind === "layer").length;
  const cur = layers[mode === "range" ? range[1] : sel];
  const disabled = layers.length === 0;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Layers shown" className="inline-flex shrink-0 rounded-lg border border-line bg-sunken p-0.5">
          {MODES.map((m) => (
            <button key={m.v} type="button" role="radio" aria-checked={mode === m.v} disabled={disabled}
              onClick={() => onMode(m.v)}
              className={cn("rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-40", mode === m.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>
              {m.label}
            </button>
          ))}
        </div>
        <span className="num ml-auto truncate text-[12px] text-muted" data-testid="layer-readout">
          {mode === "all" ? `${total} layers` : mode === "range" ? `${label(layers[range[0]])}–${label(layers[range[1]])} / ${total}` : `Layer ${label(cur)} / ${total}`}
          {cur && mode !== "all" ? ` · Z ${cur.z.toFixed(2)} mm` : ""}
        </span>
      </div>
      {mode === "range" ? (
        <div className={cn("grid gap-2", compact ? "grid-cols-1" : "grid-cols-2")}>
          <input type="range" min={0} max={last} value={range[0]} aria-label="Lowest layer shown (hide layers below)" className="studio-range"
            onChange={(e) => onRange([Math.min(Number(e.target.value), range[1]), range[1]])} />
          <input type="range" min={0} max={last} value={range[1]} aria-label="Highest layer shown" className="studio-range"
            onChange={(e) => onRange([range[0], Math.max(Number(e.target.value), range[0])])} />
        </div>
      ) : (
        <input type="range" min={0} max={last} value={mode === "all" ? last : sel} disabled={disabled || mode === "all"} aria-label="Layer"
          aria-valuetext={cur ? `Layer ${label(cur)}, Z ${cur.z.toFixed(2)} millimetres` : undefined}
          className="studio-range" data-testid="layer-slider"
          onChange={(e) => onSel(Number(e.target.value))} />
      )}
    </div>
  );
}

export interface PlaybackProps {
  mode: PlayMode;
  playing: boolean;
  value: number;
  max: number;
  speed: number;
  speeds: number[];
  timeScale: number;
  layer: LayerInfo | null;
  nozzle: [number, number, number] | null;
  canTime: boolean;
  disabled: boolean;
  onMode: (m: PlayMode) => void;
  onToggle: () => void;
  onRestart: () => void;
  onStep: (dir: -1 | 1) => void;
  onSeek: (v: number) => void;
  onSpeed: (s: number) => void;
}

export function PlaybackControls(p: PlaybackProps) {
  const btn = "flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2 hover:text-ink disabled:opacity-40";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={btn} disabled={p.disabled} onClick={p.onRestart} aria-label="Restart playback"><RotateCcw size={15} /></button>
        <button type="button" className={btn} disabled={p.disabled} onClick={() => p.onStep(-1)} aria-label="Previous layer"><StepBack size={15} /></button>
        <button type="button" disabled={p.disabled} onClick={p.onToggle} aria-label={p.playing ? "Pause" : "Play"}
          className="flex size-9 items-center justify-center rounded-full bg-ink text-bg disabled:opacity-40" data-testid="play-toggle">
          {p.playing ? <Pause size={15} /> : <Play size={15} className="translate-x-px" />}
        </button>
        <button type="button" className={btn} disabled={p.disabled} onClick={() => p.onStep(1)} aria-label="Next layer"><StepForward size={15} /></button>
        <select aria-label="Playback order" value={p.mode} disabled={p.disabled} onChange={(e) => p.onMode(e.target.value as PlayMode)}
          className="ml-1 h-8 rounded-lg border border-line bg-surface px-2 text-[12px]">
          <option value="off">Playback off</option>
          <option value="seq">By toolpath order</option>
          <option value="time" disabled={!p.canTime}>By estimated time</option>
        </select>
        <select aria-label="Playback speed" value={p.speed} disabled={p.disabled || p.mode === "off"} onChange={(e) => p.onSpeed(Number(e.target.value))}
          className="h-8 rounded-lg border border-line bg-surface px-2 text-[12px]">
          {p.speeds.map((s) => <option key={s} value={s}>{p.mode === "time" ? `${s}×` : `${s.toLocaleString()} moves/s`}</option>)}
        </select>
        <span className="num ml-auto truncate text-[12px] text-muted" data-testid="play-readout">
          {p.mode === "off" ? "" : p.mode === "time" ? `${duration(p.value * p.timeScale)} / ${duration(p.max * p.timeScale)}` : `${Math.round(p.value).toLocaleString()} / ${p.max.toLocaleString()}`}
          {p.mode !== "off" && p.layer ? ` · layer ${p.layer.kind === "startup" ? "start" : p.layer.number}` : ""}
          {p.mode !== "off" && p.nozzle ? ` · nozzle ${p.nozzle.map((v) => v.toFixed(1)).join(", ")}` : ""}
        </span>
      </div>
      <input type="range" className="studio-range" min={0} max={Math.max(1, p.max)} step={p.mode === "time" ? 0.1 : 1} value={p.mode === "off" ? p.max : p.value}
        disabled={p.disabled || p.mode === "off"} aria-label="Playback position" data-testid="play-scrub"
        onChange={(e) => p.onSeek(Number(e.target.value))} />
      {p.mode === "time" && <p className="text-[11px] text-muted">Timing follows the slicer&apos;s estimate spread over commanded speeds — an approximation, not a simulation of the printer.</p>}
    </div>
  );
}

// ---- Desktop: vertical two-thumb layer rail + compact playback bar -------------------------

/** The rail's two thumbs as a [low, high] pair of layer indexes, derived from the mode. */
export function thumbsFor(mode: LayerMode, sel: number, range: [number, number], last: number): [number, number] {
  if (mode === "all") return [0, last];
  if (mode === "upto") return [0, sel];
  if (mode === "single") return [sel, sel];
  return range;
}

/** The mode a pair of thumbs means: both ends → all; from the bottom → up to; equal → one layer. */
export function modeFor(lo: number, hi: number, last: number): { mode: LayerMode; sel: number; range: [number, number] } {
  if (lo <= 0 && hi >= last) return { mode: "all", sel: last, range: [0, last] };
  if (lo === hi) return { mode: "single", sel: hi, range: [lo, hi] };
  if (lo <= 0) return { mode: "upto", sel: hi, range: [0, hi] };
  return { mode: "range", sel: hi, range: [lo, hi] };
}

export function layerReadout(layers: LayerInfo[], mode: LayerMode, sel: number, range: [number, number]) {
  const total = layers.filter((l) => l.kind === "layer").length;
  const cur = layers[mode === "range" ? range[1] : sel];
  return (mode === "all" ? `${total} layers` : mode === "range" ? `${label(layers[range[0]])}–${label(layers[range[1]])} / ${total}` : `Layer ${label(cur)} / ${total}`)
    + (cur && mode !== "all" ? ` · Z ${cur.z.toFixed(2)} mm` : "");
}

/**
 * v2.7.1: filament (colour) changes by height on the layer rail — markers at each change, a
 * button to add one at the top layer shown, and a small editor (colour, name, move, remove).
 */
export interface ColorRail {
  start: string;
  changes: { z: number; color: string; label?: string }[];
  /** The printer's own pause command, for the explanation. */
  command: string;
  /** A change can be added (the printer supports it and the limit isn't reached). */
  canAdd: boolean;
  add: (z: number) => void;
  update: (index: number, patch: { z?: number; color?: string; label?: string }) => void;
  remove: (index: number) => void;
  setStart: (color: string) => void;
}

export function LayerRail({ layers, mode, sel, range, onChange, elapsedS, colors }: {
  layers: LayerInfo[]; mode: LayerMode; sel: number; range: [number, number];
  onChange: (lo: number, hi: number) => void;
  /** Elapsed print time at the top of the high thumb's layer, when it's calibrated to the slicer's total. */
  elapsedS: ((i: number) => number) | null;
  colors?: ColorRail;
}) {
  const last = Math.max(0, layers.length - 1);
  const [lo, hi] = thumbsFor(mode, sel, range, last);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<"lo" | "hi" | null>(null);
  const [edit, setEdit] = useState(false);
  const total = layers.filter((l) => l.kind === "layer").length;
  const pct = (v: number) => (last ? (v / last) * 100 : 0);
  const at = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (r.bottom - clientY) / Math.max(1, r.height))) * last);
  };
  const set = (which: "lo" | "hi", v: number) => {
    v = Math.max(0, Math.min(last, v));
    if (which === "lo") onChange(Math.min(v, hi), hi);
    else onChange(lo, Math.max(v, lo));
  };
  const key = (which: "lo" | "hi") => (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1
      : e.key === "PageUp" ? 10 : e.key === "PageDown" ? -10 : 0;
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      return set(which, e.key === "Home" ? 0 : last);
    }
    if (!step) return;
    e.preventDefault();
    // Shift moves both thumbs together, keeping the window (e.g. step one layer at a time).
    if (e.shiftKey) {
      const d = Math.max(-lo, Math.min(last - hi, step));
      return onChange(lo + d, hi + d);
    }
    set(which, (which === "lo" ? lo : hi) + step);
  };
  const thumb = (which: "lo" | "hi") => {
    const v = which === "lo" ? lo : hi;
    const l = layers[v];
    return (
      <div role="slider" tabIndex={0} aria-orientation="vertical" aria-label={which === "lo" ? "Lowest layer shown" : "Highest layer shown"}
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={v} aria-valuetext={l ? `Layer ${label(l)}, Z ${l.z.toFixed(2)} millimetres` : undefined}
        data-testid={`layer-${which}`} onKeyDown={key(which)}
        className="absolute left-1/2 size-3.5 -translate-x-1/2 translate-y-1/2 cursor-grab rounded-full border-[3px] border-accent bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        style={{ bottom: `${pct(v)}%`, zIndex: which === "hi" ? 2 : 1 }} />
    );
  };
  const disabled = layers.length === 0;
  const elapsed = elapsedS && mode !== "all" ? elapsedS(hi) : null;
  const [editing, setEditing] = useState<number | "start" | null>(null);
  // Each change sits at the layer printed at its height (the first layer in the new colour).
  const indexOfZ = (z: number) => { let best = 0; layers.forEach((l, i) => { if (Math.abs(l.z - z) < Math.abs(layers[best].z - z)) best = i; }); return best; };
  const topLayer = layers[hi];
  const canAddHere = !!colors?.canAdd && !!topLayer && hi > 0 && topLayer.kind === "layer" && !colors.changes.some((c) => Math.abs(c.z - topLayer.z) < 1e-3);
  return (
    <div className={cn("absolute top-14 right-3 bottom-[160px] z-10 flex items-stretch gap-2.5", disabled && "pointer-events-none opacity-40")} data-testid="layer-rail">
      <div className="relative flex w-0 flex-col items-end">
        <div className="absolute right-0 flex translate-y-1/2 flex-col items-end" style={{ bottom: `${pct(hi)}%` }}>
          <button type="button" onClick={() => setEdit((x) => !x)} title="Choose layers precisely" aria-expanded={edit}
            className="flex flex-col items-end whitespace-nowrap rounded-lg border border-line-strong bg-surface/95 px-2 py-1 text-right backdrop-blur hover:bg-surface-2">
            <span className="num text-[12.5px]" data-testid="layer-readout">{layerReadout(layers, mode, sel, range)}</span>
            {elapsed !== null && <span className="num text-[11.5px] text-muted" data-testid="layer-elapsed">{duration(elapsed)} elapsed</span>}
          </button>
          {edit && (
            <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-line bg-surface p-1.5 text-[12px] shadow-[var(--shadow)]" data-testid="layer-precise">
              <label className="flex items-center gap-1 text-muted">From
                <input type="number" min={0} max={total} defaultValue={layers[lo]?.number ?? 0} key={`lo${lo}`} aria-label="From layer" data-testid="layer-from"
                  className="num h-7 w-14 rounded-md border border-line bg-surface px-1 text-right text-ink"
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  onBlur={(e) => { const i = layers.findIndex((x) => x.number === Number(e.target.value)); if (i >= 0) set("lo", i); }} />
              </label>
              <label className="flex items-center gap-1 text-muted">to
                <input type="number" min={0} max={total} defaultValue={layers[hi]?.number ?? 0} key={`hi${hi}`} aria-label="To layer" data-testid="layer-to"
                  className="num h-7 w-14 rounded-md border border-line bg-surface px-1 text-right text-ink"
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  onBlur={(e) => { const i = layers.findIndex((x) => x.number === Number(e.target.value)); if (i >= 0) set("hi", i); }} />
              </label>
              <button type="button" className="rounded-md px-1.5 py-1 text-muted hover:text-ink" onClick={() => onChange(0, last)}>All</button>
            </div>
          )}
          {colors && canAddHere && (
            <button type="button" className="mt-1 whitespace-nowrap rounded-lg border border-line bg-surface/95 px-2 py-1 text-[12px] text-ink-2 backdrop-blur hover:bg-surface-2" data-testid="color-change-add"
              title={`Pauses the print with the printer's ${colors.command} before this layer, for you to swap the filament`}
              onClick={() => { colors.add(topLayer.z); setEditing(colors.changes.filter((c) => c.z < topLayer.z).length); }}>
              + Filament change here
            </button>
          )}
        </div>
        {colors && editing !== null && (
          <div className="absolute right-6 bottom-0 w-60 rounded-lg border border-line bg-surface p-2.5 text-[12px] shadow-[var(--shadow)]" role="dialog" aria-label="Filament change" data-testid="color-change-editor"
            style={{ bottom: `${pct(editing === "start" ? 0 : indexOfZ(colors.changes[editing]?.z ?? 0))}%` }}>
            {editing === "start" ? (
              <label className="flex items-center justify-between gap-2">First filament
                <input type="color" value={colors.start} onChange={(e) => colors.setStart(e.target.value)} aria-label="First filament colour" data-testid="color-start-color" />
              </label>
            ) : colors.changes[editing] && (
              <>
                <p className="mb-1.5 font-medium">Filament change at {colors.changes[editing].z.toFixed(2)} mm</p>
                <label className="flex items-center justify-between gap-2">Next colour
                  <input type="color" value={colors.changes[editing].color} onChange={(e) => colors.update(editing, { color: e.target.value })} aria-label="Next filament colour" data-testid="color-change-color" />
                </label>
                <input type="text" maxLength={60} placeholder="Name (optional)" defaultValue={colors.changes[editing].label ?? ""} key={`l${editing}${colors.changes[editing].z}`}
                  className="mt-1.5 h-7 w-full rounded-md border border-line bg-surface px-2" aria-label="Filament name" data-testid="color-change-label"
                  onBlur={(e) => colors.update(editing as number, { label: e.target.value.trim() || undefined })} />
                <div className="mt-2 flex gap-1.5">
                  {topLayer && hi > 0 && Math.abs(topLayer.z - colors.changes[editing].z) > 1e-3 && !colors.changes.some((c) => Math.abs(c.z - topLayer.z) < 1e-3) && (
                    <button type="button" className="rounded-md border border-line px-2 py-1 hover:bg-surface-2" data-testid="color-change-move"
                      onClick={() => { colors.update(editing as number, { z: topLayer.z }); setEditing(null); }}>Move to {topLayer.z.toFixed(2)} mm</button>
                  )}
                  <button type="button" className="rounded-md border border-line px-2 py-1 text-bad hover:bg-surface-2" data-testid="color-change-remove"
                    onClick={() => { colors.remove(editing as number); setEditing(null); }}>Remove</button>
                </div>
              </>
            )}
            <button type="button" className="mt-2 text-muted hover:text-ink" onClick={() => setEditing(null)}>Done</button>
          </div>
        )}
      </div>
      <div ref={track} className="relative w-3.5 cursor-pointer touch-none" role="group" aria-label="Layers shown"
        onPointerDown={(e) => {
          const v = at(e.clientY);
          drag.current = Math.abs(v - hi) <= Math.abs(v - lo) && !(v < lo) ? "hi" : "lo";
          if (lo === hi) drag.current = v >= hi ? "hi" : "lo";
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          set(drag.current, v);
        }}
        onPointerMove={(e) => drag.current && set(drag.current, at(e.clientY))}
        onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
        <div className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-line-strong" />
        <div className="absolute left-1/2 w-1 -translate-x-1/2 rounded-full bg-accent" style={{ bottom: `${pct(lo)}%`, top: `${100 - pct(hi)}%` }} />
        {thumb("lo")}
        {thumb("hi")}
        {colors && (
          <>
            <button type="button" aria-label="First filament colour" title="First filament" data-testid="color-start"
              className="absolute right-full mr-1.5 size-3 translate-y-1/2 rounded-sm border border-line-strong" style={{ bottom: "0%", background: colors.start }}
              onPointerDown={(e) => e.stopPropagation()} onClick={() => setEditing("start")} />
            {colors.changes.map((c, i) => (
              <button key={c.z} type="button" aria-label={`Filament change at ${c.z.toFixed(2)} mm${c.label ? ` to ${c.label}` : ""}`} title={`${c.z.toFixed(2)} mm: pause (${colors.command}), then ${c.label ?? c.color}`}
                data-testid="color-marker" className="absolute right-full mr-1.5 size-3 translate-y-1/2 rounded-sm border border-line-strong ring-1 ring-bg"
                style={{ bottom: `${pct(indexOfZ(c.z))}%`, background: c.color }}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => setEditing(i)} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** Compact transport under the model: every playback control, in one line. */
export function PlaybackBar(p: PlaybackProps) {
  const btn = "flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink disabled:opacity-40";
  const sel = "h-7 rounded-md border border-line bg-surface px-1.5 text-[11.5px] disabled:opacity-40";
  return (
    <div className="absolute bottom-3 left-1/2 z-10 flex w-[min(640px,calc(100%-264px))] -translate-x-1/2 items-center gap-1.5 rounded-xl border border-line bg-surface/92 px-2 py-1.5 shadow-[var(--shadow)] backdrop-blur" data-testid="playback-bar" aria-label="Playback">
      <button type="button" className={btn} disabled={p.disabled} onClick={p.onRestart} aria-label="Restart playback"><RotateCcw size={14} /></button>
      <button type="button" className={btn} disabled={p.disabled} onClick={() => p.onStep(-1)} aria-label="Previous layer"><StepBack size={14} /></button>
      <button type="button" disabled={p.disabled} onClick={p.onToggle} aria-label={p.playing ? "Pause" : "Play"}
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-bg disabled:opacity-40" data-testid="play-toggle">
        {p.playing ? <Pause size={14} /> : <Play size={14} className="translate-x-px" />}
      </button>
      <button type="button" className={btn} disabled={p.disabled} onClick={() => p.onStep(1)} aria-label="Next layer"><StepForward size={14} /></button>
      <input type="range" className="studio-range min-w-0 flex-1" min={0} max={Math.max(1, p.max)} step={p.mode === "time" ? 0.1 : 1} value={p.mode === "off" ? p.max : p.value}
        disabled={p.disabled || p.mode === "off"} aria-label="Playback position" data-testid="play-scrub"
        onChange={(e) => p.onSeek(Number(e.target.value))} />
      <span className="num hidden shrink-0 text-[11.5px] text-muted min-[1180px]:inline" data-testid="play-readout"
        title={p.mode !== "off" && p.nozzle ? `Nozzle ${p.nozzle.map((v) => v.toFixed(1)).join(", ")}` : undefined}>
        {p.mode === "off" ? "" : p.mode === "time" ? `${duration(p.value * p.timeScale)} / ${duration(p.max * p.timeScale)}` : `${Math.round(p.value).toLocaleString()} / ${p.max.toLocaleString()}`}
        {p.mode !== "off" && p.layer ? ` · layer ${p.layer.kind === "startup" ? "start" : p.layer.number}` : ""}
      </span>
      <select aria-label="Playback order" value={p.mode} disabled={p.disabled} onChange={(e) => p.onMode(e.target.value as PlayMode)} className={sel}
        title={p.mode === "time" ? "Timing follows the slicer's estimate spread over commanded speeds — an approximation, not a simulation of the printer." : undefined}>
        <option value="off">Off</option>
        <option value="seq">Toolpath order</option>
        <option value="time" disabled={!p.canTime}>Estimated time</option>
      </select>
      <select aria-label="Playback speed" value={p.speed} disabled={p.disabled || p.mode === "off"} onChange={(e) => p.onSpeed(Number(e.target.value))} className={sel}>
        {p.speeds.map((s) => <option key={s} value={s}>{p.mode === "time" ? `${s}×` : `${s.toLocaleString()}/s`}</option>)}
      </select>
    </div>
  );
}

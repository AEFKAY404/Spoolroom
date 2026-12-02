"use client";

import { Pause, Play, RotateCcw, StepBack, StepForward } from "lucide-react";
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

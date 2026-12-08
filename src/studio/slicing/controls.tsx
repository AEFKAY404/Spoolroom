"use client";

/**
 * Compact controls for the print settings (the approved slicer-controls design, see
 * docs/design/slicer-controls). Every control is keyboard operable and uses the existing tokens:
 * segmented tracks for small exclusive choices, a switch for on/off, number fields that commit on
 * Enter or blur, revert on Escape and step with the arrow keys (Shift for ×10).
 */
import { ChevronDown, Minus, Plus, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import type { NumberField } from "@/lib/slicing/settings/schema";

/** Decimal places a field's step implies (0.01 → 2). */
export const decimals = (step: number) => (step >= 1 ? 0 : (String(step).split(".")[1]?.length ?? 2));
export const fmt = (v: number, dp = 2) => (Math.round(v * 10 ** dp) / 10 ** dp).toFixed(dp);

export function Switch({ checked, onChange, label, id, disabled, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string; disabled?: boolean; testId?: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} data-testid={testId}
      className={cn("relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40",
        checked ? "border-accent bg-accent" : "border-line-strong bg-sunken hover:border-faint")}>
      <span className={cn("block size-4 rounded-full shadow-[0_1px_2px_rgb(0_0_0/0.3)] transition-transform duration-150", checked ? "translate-x-[18px] bg-accent-ink" : "translate-x-[2px] bg-ink-2")} />
    </button>
  );
}

export interface SegOption<T extends string> { value: T; label: ReactNode; hint?: string; title?: string; disabled?: boolean }

/** A radio group drawn as a segmented track. Arrow keys move the selection (Home/End jump). */
export function Seg<T extends string>({ value, options, onChange, label, size = "md", testId }: { value: T; options: SegOption<T>[]; onChange: (v: T) => void; label: string; size?: "md" | "lg"; testId?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-line bg-sunken p-0.5" data-testid={testId}
      onKeyDown={(e) => {
        const keys = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"];
        if (!keys.includes(e.key)) return;
        e.preventDefault();
        const enabled = options.filter((o) => !o.disabled);
        if (!enabled.length) return;
        const i = Math.max(0, enabled.findIndex((o) => o.value === value));
        const next = e.key === "Home" ? enabled[0] : e.key === "End" ? enabled[enabled.length - 1]
          : enabled[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length];
        onChange(next.value);
        (e.currentTarget.querySelector(`[data-v="${CSS.escape(next.value)}"]`) as HTMLElement | null)?.focus();
      }}>
      {options.map((o) => {
        const on = value === o.value;
        // Only the selected option is a tab stop; if none is selected, the first enabled one is.
        const stop = on || (!options.some((x) => x.value === value) && o === options.find((x) => !x.disabled));
        return (
          <button key={o.value} data-v={o.value} type="button" role="radio" aria-checked={on} tabIndex={stop ? 0 : -1} disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}
            className={cn("flex min-w-0 flex-1 flex-col items-center justify-center rounded-md px-2 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-35",
              size === "lg" ? "py-1.5 text-[12.5px]" : "py-1 text-[12px]",
              on ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.18)]" : "text-muted hover:text-ink")}>
            <span className="max-w-full truncate">{o.label}</span>
            {o.hint && <span className={cn("num mt-0.5 text-[10.5px] font-normal", on ? "text-muted" : "text-faint")}>{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A number field: type a value, Enter or blur commits, Escape reverts the draft (and doesn't close
 * the panel), ↑/↓ step by the schema's step (Shift ×10). Values are clamped to the schema's range;
 * a value that isn't a number is discarded.
 */
export function NumField({ value, field, onCommit, disabled, id, width = "w-[104px]", unit, label, testId, describedBy }: {
  value: number; field: Pick<NumberField, "min" | "max" | "step" | "integer" | "unit">; onCommit: (v: number) => void; disabled?: boolean; id?: string; width?: string; unit?: string; label?: string; testId?: string; describedBy?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const dp = decimals(field.step);
  const clamp = (n: number) => Math.min(field.max, Math.max(field.min, n));
  const round = (n: number) => (field.integer ? Math.round(n) : Number(n.toFixed(Math.max(dp, 2))));
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft.trim().replace(",", "."));
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(n)) {
      const v = round(clamp(n));
      if (v !== value) onCommit(v);
    }
  };
  return (
    <span className={cn("flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-1.5 transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent hover:border-line-strong", disabled && "opacity-50", width)}>
      <input id={id} inputMode="decimal" autoComplete="off" disabled={disabled} aria-label={label} aria-describedby={describedBy} data-testid={testId}
        value={draft ?? fmt(value, dp)} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            // Revert only: the panel stays open (its Escape listener checks defaultPrevented).
            if (draft !== null) {
              e.preventDefault();
              e.stopPropagation();
              setDraft(null);
            }
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const from = draft !== null && Number.isFinite(Number(draft.replace(",", "."))) ? Number(draft.replace(",", ".")) : value;
            const n = round(clamp(from + (e.key === "ArrowUp" ? 1 : -1) * field.step * (e.shiftKey ? 10 : 1)));
            setDraft(null);
            if (n !== value) onCommit(n);
          }
        }}
        className="ring-on-wrapper num h-full w-full min-w-0 bg-transparent text-right text-[12.5px] text-ink outline-none disabled:cursor-not-allowed" />
      {(unit ?? field.unit) && <span className="shrink-0 text-[10.5px] text-faint">{unit ?? field.unit}</span>}
    </span>
  );
}

/** − value + for small whole-number or stepped values (walls, layers, loops). */
export function Stepper({ value, min, max, step = 1, onChange, label, format, testId, disabled }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; label: string; format?: (v: number) => string; testId?: string; disabled?: boolean }) {
  const set = (v: number) => {
    const n = Math.min(max, Math.max(min, Number(v.toFixed(4))));
    if (n !== value) onChange(n);
  };
  return (
    <div className={cn("flex h-7 shrink-0 items-center rounded-md border border-line bg-surface", disabled && "opacity-50")} role="group" aria-label={label} data-testid={testId}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        set(value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
      }}>
      <button type="button" onClick={() => set(value - step)} disabled={disabled || value <= min} className="flex h-full w-7 items-center justify-center rounded-l-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" aria-label={`Decrease ${label.toLowerCase()}`}><Minus size={12} aria-hidden /></button>
      <span className="num min-w-[52px] px-1 text-center text-[12.5px]" aria-live="polite" data-testid={testId ? `${testId}-value` : undefined}>{format ? format(value) : value}</span>
      <button type="button" onClick={() => set(value + step)} disabled={disabled || value >= max} className="flex h-full w-7 items-center justify-center rounded-r-md text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30" aria-label={`Increase ${label.toLowerCase()}`}><Plus size={12} aria-hidden /></button>
    </div>
  );
}

export function Select({ value, onChange, options, label, disabled, className, id, testId }: { value: string; onChange: (v: string) => void; options: { value: string; label: string; disabled?: boolean }[]; label: string; disabled?: boolean; className?: string; id?: string; testId?: string }) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <select id={id} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-testid={testId}
        className="h-7 w-full appearance-none truncate rounded-md border border-line bg-surface pr-7 pl-2 text-[12.5px] text-ink transition-colors hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-50">
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" aria-hidden />
    </span>
  );
}

/**
 * The Modified mark: an accent dot shown only when a value differs from its preset. It is also the
 * reset button: hovering or focusing it shows the reset arrow; Enter or Space resets.
 */
export function ModMark({ on, onReset, what, preset, testId }: { on: boolean; onReset: () => void; what: string; preset?: string; testId?: string }) {
  return (
    <button type="button" onClick={onReset} disabled={!on} tabIndex={on ? 0 : -1} aria-hidden={!on} aria-label={`${what} modified. Reset${preset ? ` to ${preset}` : ""}`} title={preset ? `Modified · reset to ${preset}` : "Modified · reset"} data-testid={testId} data-modified={on ? "true" : "false"}
      className={cn("group flex size-6 shrink-0 items-center justify-center rounded-md transition-opacity", on ? "opacity-100 hover:bg-surface-2" : "pointer-events-none opacity-0")}>
      <span className="size-1.5 rounded-full bg-accent group-hover:hidden group-focus-visible:hidden [@media(pointer:coarse)]:hidden" aria-hidden />
      <RotateCcw size={12} className="hidden text-ink-2 group-hover:block group-focus-visible:block [@media(pointer:coarse)]:block" aria-hidden />
    </button>
  );
}

/** Height-animated disclosure (200 ms ease-out, no spring); closed content is inert. */
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out", open ? "visible grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0")} aria-hidden={!open} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** A range slider with tick marks and the preset's value marked. */
export function RangeSlider({ id, value, min, max, step = 1, onChange, preset, valueText, ticks, label, testId, disabled }: {
  id?: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; preset?: number; valueText: string; ticks?: number[]; label?: string; testId?: string; disabled?: boolean;
}) {
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  return (
    <div className="relative mt-2">
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} aria-valuetext={valueText} data-testid={testId}
        className="settings-range relative z-10 w-full" style={{ ["--fill" as string]: `${pct(value)}%` }} />
      {ticks && (
        <div className="pointer-events-none mt-0.5 flex justify-between px-[7px]" aria-hidden>
          {ticks.map((t) => <span key={t} className={cn("h-1 w-px", t <= value ? "bg-line-strong" : "bg-line")} />)}
        </div>
      )}
      {preset !== undefined && preset !== value && <span className="pointer-events-none absolute -top-0.5 h-1.5 w-px bg-faint" style={{ left: `calc(7px + (100% - 14px) * ${pct(preset) / 100})` }} title="Preset value" aria-hidden />}
    </div>
  );
}

// ---- Summary glyphs (lucide-style, 24 grid, 1.75 stroke) ------------------------------------

const ico = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const QualityIcon = () => <svg {...ico}><path d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>;
export const InfillIcon = () => <svg {...ico}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12 12 4M4 20 20 4M12 20l8-8" /></svg>;
export const SupportIcon = () => <svg {...ico}><path d="M3 5h18v4H3z" /><path d="M15 9v11h5V9" /><path d="M6 9v2m0 3v2m0 3v1M10 9v2m0 3v2m0 3v1" /></svg>;
export const AdhesionIcon = () => <svg {...ico}><path d="M8 4h8v12H8z" /><path d="M3 20h18M5 16.5h3m8 0h3" /></svg>;

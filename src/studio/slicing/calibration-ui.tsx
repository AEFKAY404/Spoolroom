"use client";

/**
 * Guided calibration (v2.3): choose a test and its range, get a plate with the generated model,
 * print it, then pick the best block and apply its value to the settings. Results are kept in
 * this browser with the settings they changed (and listed here); nothing leaves the device.
 */
import { localGet, localSet } from "@/lib/local-store";
import { useMemo, useState } from "react";
import { cn } from "@/components/ui/cn";
import { buildCalibration, CALIBRATIONS, values, type CalibrationKind, type CalibrationParams, type CalibrationPrinter } from "@/lib/calibration/calibration";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { FIELD_BY_ID } from "@/lib/slicing/settings/schema";
import type { ResolvedCalibration } from "./calibration-plate";
import { Modal } from "./custom-printer";

const HISTORY_KEY = "spoolroom.calibration.v1";
export interface CalibrationRecord { at: string; printer: string; material: string; kind: CalibrationKind; value: number; applied: string }
export function loadHistory(): CalibrationRecord[] {
  try {
    const raw = JSON.parse(localGet(HISTORY_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((r) => r && typeof r.kind === "string" && typeof r.value === "number").slice(-30) : [];
  } catch {
    return [];
  }
}
function saveHistory(list: CalibrationRecord[]) {
  try {
    localSet(HISTORY_KEY, JSON.stringify(list.slice(-30)));
  } catch {
    // storage unavailable: the result is still applied to the settings
  }
}

const btn = "h-8 rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
const primary = "h-8 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
const num = "num h-8 w-20 rounded-lg border border-line bg-sunken px-2 text-right text-[12.5px] outline-none focus:border-accent";

export function CalibrationDialog({ settings, printer, range, maxTemp, onCreate, onClose }: {
  settings: PrintSettings;
  printer: CalibrationPrinter;
  range: [number, number];
  maxTemp: number;
  onCreate: (kind: CalibrationKind, params: CalibrationParams) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<CalibrationKind>("temperature");
  const def = CALIBRATIONS.find((c) => c.kind === kind)!;
  const [params, setParams] = useState<Record<CalibrationKind, CalibrationParams>>(() => Object.fromEntries(CALIBRATIONS.map((c) => [c.kind, c.defaults(settings, range, printer)])) as Record<CalibrationKind, CalibrationParams>);
  const [history] = useState(loadHistory);
  const p = params[kind];
  const lim = def.limits(range, maxTemp);
  const set = (k: keyof CalibrationParams, v: number) => setParams((x) => ({ ...x, [kind]: { ...x[kind], [k]: v } }));
  const list = values(p);
  const error = useMemo(() => {
    if (![p.start, p.end, p.step].every(Number.isFinite)) return "Enter numbers.";
    if (p.start < lim.min || p.start > lim.max || p.end < lim.min || p.end > lim.max) return `Values must be between ${lim.min} and ${lim.max} ${def.unit}.`;
    if (Math.abs(p.step) < lim.stepMin || Math.abs(p.step) > lim.stepMax) return `The step must be between ${lim.stepMin} and ${lim.stepMax} ${def.unit}.`;
    if (list.length < 2) return "Choose at least two values.";
    if (list.length > 12) return "At most 12 values: use a larger step.";
    try {
      buildCalibration(kind, p, settings, printer);
    } catch (e) {
      return (e as Error).message;
    }
    return null;
  }, [p, lim, list.length, kind, settings, printer, def.unit]);
  return (
    <Modal title="Calibration test" onClose={onClose} testid="calibration-dialog"
      footer={<><button type="button" className={btn} onClick={onClose}>Cancel</button><button type="button" className={primary} disabled={!!error} onClick={() => onCreate(kind, p)} data-testid="calibration-create">Create test plate</button></>}>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Test">
        {CALIBRATIONS.map((c) => (
          <button key={c.kind} type="button" role="radio" aria-checked={kind === c.kind} onClick={() => setKind(c.kind)} data-testid={`calibration-${c.kind}`}
            className={cn("rounded-xl border p-3 text-left", kind === c.kind ? "border-accent bg-accent-soft/40" : "border-line hover:bg-surface-2")}>
            <span className="block text-[13px] font-medium">{c.label}</span>
            <span className="mt-1 block text-[11.5px] leading-snug text-muted">{c.blurb}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {(["start", "end", "step"] as const).map((k) => (
          <label key={k} className="flex flex-col gap-1 text-muted">{k === "start" ? "From" : k === "end" ? "To" : "Step"} ({def.unit})
            <input type="number" className={num} value={p[k]} step={k === "step" ? lim.stepMin : 1} onChange={(e) => set(k, Number(e.target.value))} data-testid={`calibration-${k}`} />
          </label>
        ))}
        <p className="num pb-1.5 text-[12px] text-muted" data-testid="calibration-values">{list.length <= 12 ? list.map((v) => `${v}`).join(" · ") : ""} {def.unit}</p>
      </div>
      {error && <p className="mt-2 text-[12px] text-danger" role="alert" data-testid="calibration-error">{error}</p>}
      {history.length > 0 && (
        <div className="mt-4" data-testid="calibration-history">
          <p className="text-[11.5px] font-medium text-ink-2">Results applied in this browser</p>
          <ul className="mt-1 space-y-0.5 text-[11.5px] text-muted">
            {history.slice(-5).reverse().map((r) => <li key={r.at}><span className="num">{r.at.slice(0, 10)}</span> · {r.printer} · {r.material} · {r.applied}</li>)}
          </ul>
        </div>
      )}
      <p className="mt-4 text-[11.5px] leading-relaxed text-muted">
        The test gets a plate of its own and is sliced with your current printer and material. The values change at fixed heights
        through the printer&apos;s layer-change commands, within its limits; the G-code checks confirm each change before you download.
      </p>
    </Modal>
  );
}

/** Shown on a calibration plate: how to read it, and applying the chosen block. */
export function CalibrationCard({ name, resolved, settings, onApply }: {
  name: string;
  resolved: ResolvedCalibration;
  settings: PrintSettings;
  onApply: (changes: Partial<PrintSettings>, value: number) => void;
}) {
  const t = resolved.test;
  const [pick, setPick] = useState<number | null>(null);
  const [open, setOpen] = useState(true);
  if (!t) return null;
  const seg = pick === null ? null : t.segments[pick];
  const changes = seg ? t.result(seg) : null;
  const sz = resolved.scaleZ;
  return (
    <div className="pointer-events-auto w-80 rounded-xl border border-line bg-surface/95 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" data-testid="calibration-card">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-medium">{name}</p>
        <button type="button" className="text-[11.5px] text-muted underline underline-offset-4" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? "Hide" : "Show"}</button>
      </div>
      {open && <>
        <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11.5px] leading-snug text-ink-2">{t.guide.map((g) => <li key={g}>{g}</li>)}</ol>
        <p className="mt-2 text-[11px] text-muted">This plate also prints with: {Object.keys(t.overrides).map((k) => FIELD_BY_ID.get(k as never)?.label.toLowerCase()).filter(Boolean).join(", ")}. Your settings are unchanged.</p>
        <p className="mt-3 text-[11.5px] font-medium">After printing, choose the best {t.kind === "flow" ? "step" : t.kind === "maxflow" ? "band" : "block"}:</p>
        <ul className="mt-1 grid max-h-44 grid-cols-2 gap-1 overflow-y-auto" role="radiogroup" aria-label="Result">
          {t.segments.map((s) => (
            <li key={s.index}>
              <button type="button" role="radio" aria-checked={pick === s.index} onClick={() => setPick(s.index)} data-testid="calibration-segment"
                className={cn("flex w-full items-center justify-between gap-1 rounded-md border px-2 py-1 text-left text-[11.5px]", pick === s.index ? "border-accent bg-accent-soft/40" : "border-line hover:bg-surface-2")}>
                <span className="num">{s.index + 1}. {s.label}</span><span className="num text-[10.5px] text-muted">{Math.round(s.z0 * sz)}–{Math.round(s.z1 * sz)} mm</span>
              </button>
            </li>
          ))}
        </ul>
        {changes && (
          <div className="mt-2 flex items-center gap-2">
            <p className="min-w-0 flex-1 text-[11.5px] text-ink-2" data-testid="calibration-change">
              {Object.entries(changes).map(([k, v]) => `${FIELD_BY_ID.get(k as never)?.label}: ${String(settings[k as keyof PrintSettings])} → ${String(v)}`).join("; ")}
            </p>
            <button type="button" className={primary} onClick={() => onApply(changes, seg!.value)} data-testid="calibration-apply">Apply</button>
          </div>
        )}
      </>}
    </div>
  );
}

export function recordResult(r: Omit<CalibrationRecord, "at">) {
  saveHistory([...loadHistory(), { ...r, at: new Date().toISOString() }]);
}

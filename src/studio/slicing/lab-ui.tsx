"use client";

/**
 * Spoolroom Lab (v2.4): set up an experiment on a plate (one parameter, a range or a list of
 * values), watch each candidate being sliced by the real engine, compare the measurements, and
 * inspect or apply one. Applying changes only the settings (after confirming); the current slice
 * becomes out of date and is sliced again the usual way.
 */
import { localGet } from "@/lib/local-store";
import { CheckCircle2, CircleDashed, FlaskConical, Loader2, OctagonX, RotateCcw, X, XCircle } from "lucide-react";
import { useState } from "react";
import { cn } from "@/components/ui/cn";
import { budgetResult, cleanInputs, money } from "@/lib/budget/budget";
import { buildCandidates, LAB_PARAMS, MAX_CANDIDATES, nonDominated, sweep, type LabParamId } from "@/lib/lab/lab";
import type { SettingsSupport } from "@/lib/slicing/settings/validate";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { PurgeSettings } from "@/lib/slicing/multi-material";
import { FIELD_BY_ID, type PrintSettings, type SettingId } from "@/lib/slicing/settings/schema";
import { Modal } from "./custom-printer";
import { takeLabPreset } from "../explain/explain-host";
import type { LabExperiment, LabRow } from "./use-lab";

const time = (s: number | null) => {
  if (s === null) return "—";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
const g1 = (g: number | null) => (g === null ? "—" : `${g.toFixed(g >= 100 ? 0 : 1)} g`);
const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2 disabled:opacity-40";
const primary = "inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3 text-[12.5px] font-medium text-bg disabled:opacity-40";
const num = "num h-8 w-20 rounded-lg border border-line bg-sunken px-2 text-right text-[12.5px] outline-none focus:border-accent";

export interface LabController {
  exp: LabExperiment | null;
  running: boolean;
  plates: { id: string; name: string; disabled: string | null }[];
  activePlate: string;
  settings: PrintSettings;
  profile: SlicingPrinterProfile;
  support: SettingsSupport;
  /** v2.7.2: a plate's purge settings when it prints several materials (null: one material). */
  purgeFor: (plateId: string) => PurgeSettings | null;
  start: (e: LabExperiment) => void;
  cancel: () => void;
  retry: () => void;
  clear: () => void;
  inspect: (i: number) => void;
  apply: (i: number) => void;
}

function Setup({ c, onStart }: { c: LabController; onStart: (e: LabExperiment) => void }) {
  const [plateId, setPlateId] = useState(c.plates.find((p) => p.id === c.activePlate && !p.disabled)?.id ?? c.plates.find((p) => !p.disabled)?.id ?? "");
  const [pid, setPid] = useState<LabParamId>(() => takeLabPreset() ?? "infillDensity");
  const purgeBase = c.purgeFor(plateId);
  const kind = c.profile.tools && c.profile.tools.kind !== "single" ? c.profile.tools.kind : null;
  const params = LAB_PARAMS.filter((p) => !p.purge || (purgeBase && (p.purge.tools === "any" || p.purge.tools === kind)));
  const param = params.find((p) => p.id === pid) ?? params[0];
  const def = param.range?.(c.settings, c.profile);
  const [ranges, setRanges] = useState<Record<string, { start: number; end: number; step: number }>>({});
  const r = ranges[pid] ?? (def ? { start: def.start, end: def.end, step: def.step } : null);
  const choices = param.choices?.(c.settings) ?? [];
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const sel = picked[pid] ?? choices.slice(0, 4).map((x) => x.value);
  const vals: (number | string)[] = param.kind === "number" && r ? sweep(r.start, r.end, r.step) : sel;
  const outOfRange = param.kind === "number" && def && r && (r.start < def.min || r.end < def.min || r.start > def.max || r.end > def.max) ? `Values must be between ${def.min} and ${def.max}${param.unit ? ` ${param.unit}` : ""}.` : null;
  const cands = buildCandidates(param, vals, c.settings, c.profile, c.support, purgeBase);
  const plate = c.plates.find((p) => p.id === plateId);
  const error = !plate ? "Choose a plate with objects." : plate.disabled ?? outOfRange ?? (vals.length < 2 ? "Choose at least two values." : null);
  return (
    <div className="flex flex-col gap-4" data-testid="lab-setup">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[12px] text-muted">Plate
          <select className="h-8 rounded-lg border border-line bg-sunken px-2 text-[12.5px] text-ink" value={plateId} onChange={(e) => setPlateId(e.target.value)} data-testid="lab-plate">
            {c.plates.map((p) => <option key={p.id} value={p.id} disabled={!!p.disabled}>{p.name}{p.disabled ? " (not available)" : ""}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-muted">Vary
          <select className="h-8 rounded-lg border border-line bg-sunken px-2 text-[12.5px] text-ink" value={pid} onChange={(e) => setPid(e.target.value as LabParamId)} data-testid="lab-param">
            {params.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </div>
      {param.kind === "number" && r ? (
        <div className="flex flex-wrap items-end gap-3">
          {(["start", "end", "step"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1 text-[12px] text-muted">{k === "start" ? "From" : k === "end" ? "To" : "Step"}{param.unit ? ` (${param.unit})` : ""}
              <input type="number" className={num} value={r[k]} step={param.id === "layerHeight" ? 0.01 : param.id === "flushMultiplier" ? 0.05 : 1} onChange={(e) => setRanges((x) => ({ ...x, [pid]: { ...r, [k]: Number(e.target.value) } }))} data-testid={`lab-${k}`} />
            </label>
          ))}
          <p className="pb-1.5 text-[11.5px] text-muted">Up to {MAX_CANDIDATES} candidates.</p>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Values">
          {choices.map((ch) => {
            const on = sel.includes(ch.value);
            return <button key={ch.value} type="button" aria-pressed={on} onClick={() => setPicked((x) => ({ ...x, [pid]: on ? sel.filter((v) => v !== ch.value) : [...sel, ch.value].slice(0, MAX_CANDIDATES) }))}
              className={cn("rounded-lg border px-2.5 py-1 text-[12px]", on ? "border-accent bg-accent-soft/40" : "border-line hover:bg-surface-2")}>{ch.label}</button>;
          })}
        </div>
      )}
      <div>
        <p className="mb-1 text-[12px] font-medium text-ink-2">{cands.length} candidate{cands.length === 1 ? "" : "s"}; every other setting stays as it is now.</p>
        <ul className="flex flex-wrap gap-1.5 text-[11.5px]" data-testid="lab-candidates">
          {cands.map((x) => <li key={x.id} className={cn("rounded-md border px-2 py-0.5", x.invalid ? "border-danger/40 text-danger" : x.isCurrent ? "border-accent text-ink" : "border-line text-muted")} title={x.invalid ?? undefined}>{x.label}{x.isCurrent ? " (now)" : ""}{x.invalid ? " — invalid" : ""}</li>)}
        </ul>
      </div>
      {error && <p className="text-[12px] text-danger" role="alert" data-testid="lab-error">{error}</p>}
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-muted">Each candidate is sliced by the engine on this device, one after another, and checked like any slice. Nothing is downloaded or applied.</p>
        <button type="button" className={primary} disabled={!!error || !plate} data-testid="lab-run"
          onClick={() => onStart({ plateId, plateName: plate!.name, param, base: c.settings, at: new Date().toISOString(), rows: cands.map((x) => ({ candidate: x, status: "pending" })) })}>
          <FlaskConical size={14} /> Run {cands.filter((x) => !x.invalid).length}
        </button>
      </div>
    </div>
  );
}

const STATUS_ICON: Record<LabRow["status"], React.ReactNode> = {
  pending: <CircleDashed size={13} className="text-faint" />, running: <Loader2 size={13} className="animate-spin text-accent" />, done: <CheckCircle2 size={13} className="text-ok" />,
  failed: <XCircle size={13} className="text-danger" />, skipped: <OctagonX size={13} className="text-muted" />, cancelled: <CircleDashed size={13} className="text-muted" />,
};

function Scatter({ rows, best, selected, onSelect }: { rows: LabRow[]; best: Set<number>; selected: number | null; onSelect: (i: number) => void }) {
  const pts = rows.map((r, i) => (r.measure?.timeS != null && r.measure.grams != null ? { i, x: r.measure.timeS / 60, y: r.measure.grams } : null)).filter(Boolean) as { i: number; x: number; y: number }[];
  if (pts.length < 2) return null;
  const W = 300, H = 170, P = 34;
  const [x0, x1] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))];
  const [y0, y1] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
  const sx = (x: number) => P + ((x - x0) / Math.max(x1 - x0, 1e-6)) * (W - P - 12);
  const sy = (y: number) => H - P + 8 - ((y - y0) / Math.max(y1 - y0, 1e-6)) * (H - P - 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-sm text-muted" role="img" aria-label="Print time against filament" data-testid="lab-scatter">
      <line x1={P} y1={H - P + 12} x2={W - 6} y2={H - P + 12} stroke="currentColor" strokeOpacity={0.4} />
      <line x1={P - 6} y1={6} x2={P - 6} y2={H - P + 12} stroke="currentColor" strokeOpacity={0.4} />
      <text x={W - 6} y={H - 4} textAnchor="end" fontSize="9" fill="currentColor">print time (min) →</text>
      <text x={4} y={12} fontSize="9" fill="currentColor">filament (g)</text>
      <text x={P} y={H - P + 24} fontSize="9" fill="currentColor">{x0.toFixed(0)}</text>
      <text x={W - 10} y={H - P + 24} textAnchor="end" fontSize="9" fill="currentColor">{x1.toFixed(0)}</text>
      <text x={P - 9} y={sy(y0)} textAnchor="end" fontSize="9" fill="currentColor">{y0.toFixed(1)}</text>
      <text x={P - 9} y={sy(y1) + 6} textAnchor="end" fontSize="9" fill="currentColor">{y1.toFixed(1)}</text>
      {pts.map((p) => (
        <g key={p.i} onClick={() => onSelect(p.i)} className="cursor-pointer" data-testid="lab-point">
          <circle cx={sx(p.x)} cy={sy(p.y)} r={selected === p.i ? 7 : 5} fill={best.has(p.i) ? "var(--accent)" : "var(--surface-2)"} stroke={rows[p.i].candidate.isCurrent ? "var(--ink)" : "var(--accent)"} strokeWidth={rows[p.i].candidate.isCurrent ? 2 : 1} />
          <title>{rows[p.i].candidate.label}: {time(p.x * 60)}, {g1(p.y)}</title>
        </g>
      ))}
    </svg>
  );
}

function Results({ c }: { c: LabController }) {
  const e = c.exp!;
  const [sel, setSel] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const done = e.rows.filter((r) => r.status === "done").length;
  const todo = e.rows.filter((r) => !r.candidate.invalid).length;
  const best = nonDominated(e.rows.map((r) => (r.measure?.timeS != null && r.measure.grams != null && r.measure.failed === 0 ? { timeS: r.measure.timeS, grams: r.measure.grams } : null)));
  const price = (() => { try { return cleanInputs(JSON.parse(localGet("spoolroom.budget.v1") ?? "null")); } catch { return null; } })();
  const cost = (g: number | null) => (price?.pricePerKg && g !== null ? money(budgetResult(g, price).cost!, price.currency) : null);
  const failed = e.rows.some((r) => r.status === "failed" || r.status === "cancelled");
  const chosen = confirm !== null ? e.rows[confirm] : null;
  const changes = chosen ? (Object.keys(chosen.candidate.settings) as SettingId[]).filter((k) => (chosen.candidate.settings as PrintSettings)[k] !== c.settings[k]) : [];
  return (
    <div className="flex flex-col gap-3" data-testid="lab-results">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[12.5px]"><span className="font-medium">{e.param.label}</span> on {e.plateName} · <span className="num" data-testid="lab-progress">{done} of {todo}</span> sliced</p>
        <div className="ml-auto flex gap-2">
          {c.running ? <button type="button" className={btn} onClick={c.cancel} data-testid="lab-cancel">Cancel</button> : <>
            {failed && <button type="button" className={btn} onClick={c.retry} data-testid="lab-retry"><RotateCcw size={13} /> Retry failed</button>}
            <button type="button" className={btn} onClick={c.clear} data-testid="lab-new">New experiment</button>
          </>}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
        <table className="w-full text-[12px]" data-testid="lab-table">
          <thead><tr className="text-[10.5px] text-muted"><th className="text-left font-normal" /><th className="text-left font-normal">Candidate</th><th className="text-right font-normal">Time</th><th className="text-right font-normal">Filament</th><th className="text-right font-normal">{e.param.purge ? "Purge" : "Supports"}</th><th className="text-right font-normal">Layers</th><th className="text-right font-normal">Checks</th></tr></thead>
          <tbody>
            {e.rows.map((r, i) => (
              <tr key={r.candidate.id} onClick={() => r.measure && setSel(i)} className={cn("cursor-pointer border-t border-line/60", sel === i && "bg-surface-2")} data-testid="lab-row" data-status={r.status}>
                <td className="py-1 pr-1">{STATUS_ICON[r.status]}</td>
                <td className="py-1">{r.candidate.label}{r.candidate.isCurrent && <span className="ml-1 text-[10.5px] text-muted">(now)</span>}{best.has(i) && <span className="ml-1 rounded bg-accent-soft px-1 text-[10px] text-accent" title="No other candidate is both faster and lighter">best trade-off</span>}
                  {r.error && <span className="block text-[11px] text-danger">{r.error}</span>}</td>
                <td className="num text-right">{time(r.measure?.timeS ?? null)}</td>
                <td className="num text-right">{g1(r.measure?.grams ?? null)}{r.measure && cost(r.measure.grams) && <span className="block text-[10.5px] text-muted">{cost(r.measure.grams)}</span>}</td>
                <td className="num text-right">{r.measure ? g1(e.param.purge ? r.measure.purgeG : r.measure.supportG) : "—"}</td>
                <td className="num text-right">{r.measure?.layers ?? "—"}</td>
                <td className={cn("text-right", r.measure?.failed ? "text-danger" : r.measure?.warned ? "text-warn" : "text-ok")}>{r.measure ? (r.measure.failed ? `${r.measure.failed} failed` : r.measure.warned ? `${r.measure.warned} warn` : "pass") : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-col gap-2">
          <Scatter rows={e.rows} best={best} selected={sel} onSelect={setSel} />
          <p className="text-[11px] leading-snug text-muted">Measured from each generated G-code. “Best trade-off”: no other candidate is both faster and lighter. Faster or lighter isn&apos;t stronger.</p>
        </div>
      </div>
      {sel !== null && e.rows[sel].measure && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px]" data-testid="lab-selected">
          <span className="font-medium">{e.rows[sel].candidate.label}</span>
          <span className="text-muted">· {time(e.rows[sel].measure!.timeS)} · {g1(e.rows[sel].measure!.grams)}</span>
          <div className="ml-auto flex gap-2">
            <button type="button" className={btn} disabled={c.running} onClick={() => c.inspect(sel)} data-testid="lab-inspect">Inspect in Preview</button>
            <button type="button" className={primary} disabled={c.running || e.rows[sel].candidate.isCurrent || e.rows[sel].measure!.failed > 0} onClick={() => setConfirm(sel)} data-testid="lab-apply">Apply…</button>
          </div>
        </div>
      )}
      {chosen && (
        <div className="rounded-lg border border-accent/50 px-3 py-2 text-[12.5px]" role="alertdialog" aria-label="Apply this candidate" data-testid="lab-confirm">
          <p className="font-medium">Apply {chosen.candidate.label} to your settings?</p>
          <p className="mt-0.5 text-[12px] text-muted">{chosen.candidate.purge ? `${e.plateName}'s purge settings change to ${chosen.candidate.label.toLowerCase()}` : changes.map((k) => `${FIELD_BY_ID.get(k)?.label}: ${String(c.settings[k])} → ${String((chosen.candidate.settings as PrintSettings)[k])}`).join(" · ")}. The current slice becomes out of date; slice again to use it.{chosen.candidate.purge ? " Less purge can mix colours at each change: inspect it in Preview first." : ""}</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => setConfirm(null)}>Keep my settings</button>
            <button type="button" className={primary} onClick={() => { c.apply(confirm!); setConfirm(null); }} data-testid="lab-apply-confirm">Apply</button>
          </div>
        </div>
      )}
      {c.running && <p className="text-[11px] text-muted">Inspecting a candidate slices it again (only its measurements were kept).</p>}
    </div>
  );
}

export function LabDialog({ c, onClose }: { c: LabController; onClose: () => void }) {
  return (
    <Modal title="Spoolroom Lab" onClose={onClose} testid="lab-dialog"
      footer={<button type="button" className={btn} onClick={onClose} data-testid="lab-close"><X size={13} /> {c.running ? "Hide (keeps running)" : "Close"}</button>}>
      {c.exp ? <Results c={c} /> : <Setup c={c} onStart={c.start} />}
    </Modal>
  );
}

"use client";

/**
 * Comparison with a baseline (v2.4): keep one slice as the baseline, change settings, slice
 * again, and see what changed — side by side, with the reasons a comparison may mean less.
 * Viewing the baseline in Preview never makes it the downloadable G-code.
 */
import { localGet } from "@/lib/local-store";
import { AlertTriangle, ArrowLeftRight, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { budgetResult, cleanInputs, money } from "@/lib/budget/budget";
import type { Baseline, Comparison, CompareRow } from "@/lib/slicing/baseline";

export interface BaselineUI {
  baseline: Baseline | null;
  comparison: Comparison | null;
  canSet: boolean;
  set: () => void;
  clear: () => void;
  show: () => void;
  showCurrent: () => void;
  viewing: boolean;
}

const time = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
const value = (r: CompareRow, v: number | null) => (v === null ? "—" : r.key === "durationS" ? time(v) : r.key === "layers" || r.key === "toolChanges" ? String(Math.round(v)) : `${v.toFixed(v >= 100 ? 0 : 1)} g`);
const delta = (r: CompareRow) => {
  if (r.diff === null) return "—";
  if (Math.abs(r.diff) < (r.key === "durationS" ? 30 : r.key === "layers" ? 0.5 : 0.05)) return "same";
  const sign = r.diff > 0 ? "+" : "−";
  const abs = Math.abs(r.diff);
  const a = r.key === "durationS" ? time(abs) : r.key === "layers" ? String(Math.round(abs)) : `${abs.toFixed(abs >= 100 ? 0 : 1)} g`;
  return `${sign}${a}${r.pct !== null ? ` (${sign}${Math.abs(r.pct * 100).toFixed(Math.abs(r.pct) < 0.1 ? 1 : 0)}%)` : ""}`;
};

function priceInputs() {
  try {
    return cleanInputs(JSON.parse(localGet("spoolroom.budget.v1") ?? "null"));
  } catch {
    return null;
  }
}

export function BaselineSection({ b, openLab }: { b: BaselineUI; openLab?: () => void }) {
  const btn = "inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[12px] font-medium hover:bg-surface-2 disabled:opacity-40";
  if (!b.baseline) {
    return (
      <div className="border-t border-line px-4 py-2.5">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={!b.canSet} onClick={b.set} data-testid="baseline-set" title="Keep this slice to compare later slices against it">Keep as baseline</button>
          {openLab && <button type="button" className={btn} onClick={openLab} data-testid="open-lab" title="Slice a range of values for one setting and compare them">Experiment in Lab</button>}
        </div>
      </div>
    );
  }
  const c = b.comparison;
  const price = typeof window === "undefined" ? null : priceInputs();
  const gramsRow = c?.rows.find((r) => r.key === "grams");
  const cost = (g: number | null) => (price?.pricePerKg && g !== null ? money(budgetResult(g, price).cost!, price.currency) : null);
  return (
    <div className="border-t border-line px-4 py-3" data-testid="baseline">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h4 className="text-[12px] font-medium text-ink-2">Compared with the baseline</h4>
        <div className="flex gap-1.5">
          <button type="button" className={btn} onClick={b.viewing ? b.showCurrent : b.show} data-testid="baseline-toggle"><ArrowLeftRight size={12} /> {b.viewing ? "Current" : "Baseline"}</button>
          <button type="button" className="rounded p-1 text-muted hover:text-ink" onClick={b.clear} aria-label="Clear the baseline" data-testid="baseline-clear"><X size={13} /></button>
        </div>
      </div>
      {!c ? (
        <p className="text-[12px] text-muted">This is the baseline. Change settings and slice again to compare.</p>
      ) : (
        <>
          <table className="w-full text-[12px]" data-testid="baseline-table">
            <thead><tr className="text-[10.5px] text-muted"><th className="text-left font-normal" /><th className="text-right font-normal">Baseline</th><th className="text-right font-normal">Now</th><th className="text-right font-normal">Change</th></tr></thead>
            <tbody>
              {c.rows.map((r) => (
                <tr key={r.key} data-testid={`baseline-row-${r.key}`}>
                  <td className="py-[2px] text-muted">{r.label}</td>
                  <td className="num text-right text-muted">{value(r, r.base)}</td>
                  <td className="num text-right">{value(r, r.cur)}</td>
                  <td className={cn("num text-right", r.diff !== null && r.diff < 0 ? "text-ok" : r.diff !== null && r.diff > 0 ? "text-warn" : "text-muted")}>{delta(r)}</td>
                </tr>
              ))}
              {gramsRow && cost(gramsRow.base) && (
                <tr><td className="py-[2px] text-muted">Cost</td><td className="num text-right text-muted">{cost(gramsRow.base)}</td><td className="num text-right">{cost(gramsRow.cur)}</td><td /></tr>
              )}
            </tbody>
          </table>
          <p className="mt-1.5 text-[11.5px] text-muted" data-testid="baseline-changes">
            {c.changes.length ? <>Changed: {c.changes.slice(0, 8).map((x) => `${x.label} ${x.from} → ${x.to}`).join(" · ")}{c.changes.length > 8 ? ` · and ${c.changes.length - 8} more` : ""}</> : "No setting changed."}
          </p>
          {c.caveats.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-1 text-[11.5px] text-warn" data-testid="baseline-caveats">
              {c.caveats.map((x) => <li key={x} className="flex gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden />{x}</li>)}
            </ul>
          )}
        </>
      )}
      <p className="mt-1.5 text-[11px] text-faint">Baseline sliced {new Date(b.baseline.at).toLocaleTimeString()} on {b.baseline.plateName}. It is for comparing only and can&apos;t be downloaded.</p>
    </div>
  );
}

/** Over the viewport while the baseline is shown. */
export function BaselineBanner({ b }: { b: BaselineUI }) {
  if (!b.viewing || !b.baseline) return null;
  const st = b.baseline.stats;
  return (
    <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-accent/50 bg-surface/95 px-3 py-1.5 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" data-testid="baseline-banner">
      <span className="rounded bg-accent-soft px-1.5 py-px text-[10.5px] font-semibold tracking-wide text-accent uppercase">Baseline</span>
      <span className="num text-muted">{st.durationS !== null ? time(st.durationS) : "—"} · {st.grams !== null ? `${st.grams.toFixed(1)} g` : "—"} · {st.layers ?? "—"} layers</span>
      <span className="hidden text-muted sm:inline">Not the current slice; it can&apos;t be downloaded.</span>
      <button type="button" className="font-medium underline underline-offset-4" onClick={b.showCurrent} data-testid="baseline-back">Back to current</button>
    </div>
  );
}

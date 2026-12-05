"use client";

/**
 * Preflight list (v2.4): the plate's warnings by class, each with its explanation, a suggested
 * fix and — where Spoolroom knows where it is — a way to see it. Used in Prepare (geometry and
 * placement) and in Preview (the G-code checks).
 */
import { AlertTriangle, ChevronDown, CircleHelp, Crosshair, Info, OctagonX, ShieldAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { CLASS_LABEL, CLASS_ORDER, type PreflightClass, type PreflightItem } from "@/lib/preflight/preflight";

export interface PreflightRow extends PreflightItem {
  /** Shows it (selects the object, frames and highlights the region); absent when it can't be located. */
  show?: () => void;
  /** The observation's own fix (Repair, Auto orient, settings…), run by the list's owner. */
  fix?: { label: string; id: string };
}

const ICON: Record<PreflightClass, ReactNode> = {
  safety: <OctagonX size={14} className="text-danger" aria-hidden />,
  defect: <ShieldAlert size={14} className="text-warn" aria-hidden />,
  risk: <AlertTriangle size={14} className="text-warn" aria-hidden />,
  unknown: <CircleHelp size={14} className="text-muted" aria-hidden />,
  info: <Info size={14} className="text-muted" aria-hidden />,
};

export function PreflightList({ rows, focused, showObject = true, onFix }: { rows: PreflightRow[]; focused: string | null; showObject?: boolean; onFix?: (r: PreflightRow) => void }) {
  const link = "inline-flex items-center gap-1 text-[11.5px] font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline";
  return (
    <ul className="flex flex-col gap-2" data-testid="preflight-list">
      {rows.map((r) => (
        <li key={r.key} className={cn("flex gap-2 rounded-lg px-1.5 py-1 text-[12.5px] leading-snug", focused === r.key && "bg-surface-2")} data-testid="preflight-item" data-class={r.cls} data-key={r.key} data-focused={focused === r.key ? "true" : "false"}>
          <span className="mt-0.5 shrink-0">{ICON[r.cls]}</span>
          <div className="min-w-0 flex-1">
            <p>
              <span className={cn("mr-1.5 rounded border px-1 py-px align-[1px] text-[10px] font-medium tracking-wide uppercase", r.cls === "safety" ? "border-danger/50 text-danger" : r.cls === "unknown" ? "border-dashed border-line text-muted" : "border-line text-muted")}>{CLASS_LABEL[r.cls]}</span>
              {showObject && r.objectName && <span className="mr-1 font-medium">{r.objectName}:</span>}
              <span className={cn(r.cls === "safety" && "text-danger")}>{r.explain}</span>
            </p>
            {r.suggest && <p className="mt-0.5 text-[11.5px] text-muted">{r.suggest}</p>}
            {(r.show || (r.fix && onFix)) && (
              <div className="mt-0.5 flex flex-wrap gap-3">
                {r.show && <button type="button" className={link} onClick={r.show} data-testid="preflight-show"><Crosshair size={11} aria-hidden /> Show</button>}
                {r.fix && onFix && <button type="button" className={link} onClick={() => onFix(r)} data-testid="preflight-fix">{r.fix.label}</button>}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Counts by class, most serious first (info is left out of the chip). */
export function preflightCounts(rows: PreflightRow[]) {
  return CLASS_ORDER.filter((c) => c !== "info").map((c) => [c, rows.filter((r) => r.cls === c).length] as const).filter(([, n]) => n > 0);
}

/** The plate's Preflight in Prepare: a compact chip that opens the full list. */
export function PreflightChip({ rows, focused, checking, onClear, onFix }: { rows: PreflightRow[]; focused: string | null; checking: boolean; onClear: () => void; onFix?: (r: PreflightRow) => void }) {
  const [open, setOpen] = useState(false);
  const counts = preflightCounts(rows);
  const worst = counts[0]?.[0] ?? null;
  return (
    <div className="pointer-events-auto flex w-80 flex-col items-end gap-1.5" data-testid="preflight">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="preflight-chip"
        className="flex h-8 items-center gap-2 rounded-xl border border-line bg-surface/92 px-2.5 text-[12.5px] shadow-[var(--shadow)] backdrop-blur hover:bg-surface">
        {worst ? ICON[worst] : <Info size={14} className="text-ok" aria-hidden />}
        <span className="font-medium">Preflight</span>
        <span className="num text-muted" data-testid="preflight-summary">
          {counts.length ? counts.map(([c, n]) => `${n} ${CLASS_LABEL[c].toLowerCase()}${n > 1 && c !== "unknown" ? "s" : ""}`).join(" · ") : checking ? "checking…" : "nothing found"}
        </span>
        <ChevronDown size={13} className={cn("text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="max-h-[min(28rem,60vh)] w-full overflow-y-auto rounded-xl border border-line bg-surface/97 p-2.5 shadow-[var(--shadow)] backdrop-blur" data-testid="preflight-panel">
          {rows.length ? <PreflightList rows={rows} focused={focused} onFix={onFix} /> : <p className="text-[12.5px] text-muted">{checking ? "Checking the objects on this plate…" : "No problems found in the geometry or placement."}</p>}
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2 text-[11px] text-muted">
            <span>Checks find likely problems; only a print shows how it prints.</span>
            {focused && <button type="button" className="shrink-0 underline underline-offset-4" onClick={onClear}>Clear highlight</button>}
          </div>
        </div>
      )}
    </div>
  );
}

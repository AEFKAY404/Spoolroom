"use client";

/**
 * Print Intent dialog: pick a goal, see exactly which settings change and why, which stay, the
 * trade-offs and limits, then confirm. Applying is one undoable step; the result can be exported
 * as a recipe. Nothing is applied without the confirmation.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Target, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { INTENTS, planIntent, type IntentId } from "@/lib/intent/intent";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import type { SettingsSupport } from "@/lib/slicing/settings/validate";
import { useCommands } from "../commands/registry";

export function IntentDialog({ settings, profile, support, apply, onClose }: {
  settings: PrintSettings; profile: SlicingPrinterProfile; support: SettingsSupport;
  apply: (next: PrintSettings, name: string) => void; onClose: () => void;
}) {
  const [id, setId] = useState<IntentId | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const plan = useMemo(() => (id ? planIntent(INTENTS.find((i) => i.id === id)!, settings, profile, support) : null), [id, settings, profile, support]);
  const errors = plan?.issues.filter((i) => i.severity === "error") ?? [];
  const recipe = useCommands().find((c) => c.id === "recipe-export");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-label="Print intent" data-testid="intent-dialog" className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-line bg-surface p-4 shadow-[var(--shadow)] outline-none">
        <div className="mb-2 flex items-center gap-2"><Target size={16} className="text-accent" aria-hidden /><h2 className="flex-1 text-[15px] font-semibold">Print intent</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-muted hover:text-ink"><X size={15} /></button></div>
        <p className="mb-3 text-[12.5px] text-muted">Pick a goal: Spoolroom shows the fixed setting changes it maps to for {profile.name}. Nothing changes until you apply, and Undo restores your settings.</p>
        <div className="grid gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="Goal">
          {INTENTS.map((i) => (
            <button key={i.id} type="button" role="radio" aria-checked={id === i.id} onClick={() => { setId(i.id); setApplied(null); }} data-testid={`intent-${i.id}`}
              className={cn("rounded-lg border px-2.5 py-2 text-left", id === i.id ? "border-accent bg-accent/8" : "border-line hover:bg-surface-2")}>
              <span className="block text-[13px] font-medium">{i.title}</span><span className="block text-[11.5px] text-muted">{i.goal}</span>
            </button>
          ))}
        </div>
        {plan && (
          <div className="mt-3 text-[12.5px]" data-testid="intent-plan">
            {plan.unavailable ? <p className="text-warn" role="alert">{plan.unavailable}</p> : <>
              <h3 className="mb-1 font-medium">Changes</h3>
              {plan.changes.length === 0 ? <p className="text-muted">Your settings already match this goal.</p> : (
                <table className="w-full"><tbody>
                  {plan.changes.map((c) => (
                    <tr key={c.id} className="border-t border-line/60 align-top" data-testid="intent-change">
                      <td className="py-1 pr-2 text-ink-2">{c.label}</td><td className="num py-1 pr-1 text-muted">{c.from}</td><td className="px-1 text-faint">→</td><td className="num py-1 pr-2">{c.to}</td>
                      <td className="py-1 text-[11.5px] text-muted">{c.why}</td>
                    </tr>
                  ))}
                </tbody></table>
              )}
              {plan.unchanged.length > 0 && <p className="mt-2 text-[12px] text-muted"><span className="font-medium text-ink-2">Unchanged:</span> {plan.unchanged.map((u) => `${u.label} (${u.value})`).join(" · ")}</p>}
              <h3 className="mt-2 mb-0.5 font-medium">Trade-offs</h3>
              <ul className="list-disc pl-4 text-muted">{plan.intent.tradeoffs.map((t) => <li key={t}>{t}</li>)}</ul>
              <p className="mt-1.5 text-[11.5px] text-faint">{plan.intent.limits} Settings are a starting point, not a guarantee of strength or print success.</p>
              {errors.map((e) => <p key={e.message} className="mt-1 text-danger" role="alert">{e.message}</p>)}
            </>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {applied ? <>
                <span className="text-ok" data-testid="intent-applied">Applied “{applied}”. Undo it from the notice, or slice to see the result.</span>
                {recipe && !recipe.unavailable && <button type="button" className="rounded-lg border border-line px-2.5 py-1" onClick={() => recipe.run()} data-testid="intent-recipe">Export as recipe</button>}
              </> : <button type="button" disabled={!!plan.unavailable || plan.changes.length === 0 || errors.length > 0} onClick={() => { apply(plan.next, plan.intent.title); setApplied(plan.intent.title); }}
                className="rounded-lg bg-ink px-3 py-1.5 font-medium text-bg disabled:opacity-40" data-testid="intent-apply">Apply {plan.changes.length} change{plan.changes.length === 1 ? "" : "s"}</button>}
              <button type="button" className="rounded-lg px-2 py-1.5 text-muted hover:text-ink" onClick={onClose}>Close</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

/**
 * Opens a visual explanation (the "?" beside a setting, the command palette, lessons). The drawing
 * is labelled as an illustration; "Compare on the real engine" hands the setting to Spoolroom Lab,
 * which slices for real only when the person runs it.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { FlaskConical, HelpCircle, X } from "lucide-react";
import type { SettingId } from "@/lib/slicing/settings/schema";
import type { LabParamId } from "@/lib/lab/lab";
import { useCommands, useRegisterCommands, type Command } from "../commands/registry";
import { EXPLANATIONS, explanationById, explanationFor } from "./registry";
import { mascotVisible, useGuidance } from "../learn/guidance";
import { MascotArt } from "../learn/mascot";

let open: string | null = null;
const listeners = new Set<() => void>();
const set = (v: string | null) => { open = v; for (const l of listeners) l(); };
export const openExplanation = (id: string) => set(id);
const useOpen = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => open, () => null);

/** Lab reads this once when it opens (a parameter handed over from an explanation). */
let labPreset: LabParamId | null = null;
export const takeLabPreset = () => { const p = labPreset; labPreset = null; return p; };
/** Lab opens on this parameter next time (Learn's guided experiments, explanations). */
export const presetLab = (p: LabParamId) => { labPreset = p; };

// One stable list: the host also reads the registry, so a fresh array per render would loop.
const EXPLAIN_COMMANDS: Command[] = EXPLANATIONS.map((e) => ({ id: `explain-${e.id}`, title: `Explain: ${e.title}`, group: "Learn", keywords: `setting what does ${e.summary}`, run: () => openExplanation(e.id) }));

/** The "?" beside a setting that has an explanation. */
export function ExplainButton({ setting }: { setting: SettingId }) {
  const e = explanationFor(setting);
  if (!e) return null;
  return (
    <button type="button" onClick={() => openExplanation(e.id)} className="shrink-0 rounded p-0.5 text-faint hover:text-ink" aria-label={`Explain ${e.title}`} title={`What does ${e.title.toLowerCase()} do?`} data-testid={`explain-${setting}`}>
      <HelpCircle size={13} />
    </button>
  );
}

export function ExplainHost({ active }: { active: boolean }) {
  const id = useOpen();
  const commands = useCommands();
  useRegisterCommands("explain", EXPLAIN_COMMANDS, active);
  const e = id ? explanationById(id) : null;
  // Asked for, so allowed in Assisted too; Independent keeps Studio free of the guide.
  const showGuide = mascotVisible(useGuidance());
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!e) return;
    ref.current?.focus();
    const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") set(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [e]);
  if (!e) return null;
  const lab = commands.find((c) => c.id === "lab");
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) set(null); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-label={e.title} className="w-full max-w-md rounded-xl border border-line bg-surface p-4 shadow-[var(--shadow)] outline-none" data-testid="explain-dialog">
        <div className="mb-1 flex items-center gap-2">
          {showGuide && <MascotArt state="tip" scale={0.55} />}
          <h2 className="flex-1 text-[15px] font-semibold">{e.title}</h2>
          <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium text-muted" data-testid="explain-illustration">Illustration — not your print</span>
          <button type="button" onClick={() => set(null)} aria-label="Close" className="rounded p-1 text-muted hover:text-ink"><X size={15} /></button>
        </div>
        <p className="mb-2 text-[12.5px] text-muted">{e.summary}</p>
        <e.Visual />
        {e.lab && (
          <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-[12px]">
            <button type="button" disabled={!lab || !!lab.unavailable} onClick={() => { labPreset = e.lab!; set(null); lab?.run(); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 font-medium hover:bg-surface-2 disabled:opacity-40" data-testid="explain-lab">
              <FlaskConical size={13} /> Compare on the real engine
            </button>
            <span className="text-muted">{lab && !lab.unavailable ? "Opens Lab with this setting; it slices only when you run it." : lab?.unavailable ?? "Lab is available in Studio with a model on the plate."}</span>
          </div>
        )}
      </div>
    </div>
  );
}

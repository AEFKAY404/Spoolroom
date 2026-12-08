/**
 * Command registry (Experience & Learn): every Studio action the palette (Cmd/Ctrl+K) can run,
 * contributed by the part of Studio that owns it, so the palette calls the same code as the
 * buttons. Commands register only while their workspace is active; each says whether it's
 * available now and, if not, why.
 */
import { useEffect, useSyncExternalStore } from "react";

export type CommandGroup = "Studio" | "Model" | "Settings" | "View" | "Plates" | "Project" | "Calibration" | "Lab" | "Learn" | "Preferences";
export interface Command {
  id: string;
  title: string;
  group: CommandGroup;
  keywords?: string;
  /** Display form, e.g. "⌘Z" / "Ctrl+Z" (the key itself is handled where it always was). */
  shortcut?: string;
  /** null when available, else the reason it isn't (shown greyed out with the reason). */
  unavailable?: string | null;
  run: () => void;
}

const sources = new Map<string, Command[]>();
const listeners = new Set<() => void>();
let snapshot: Command[] = [];
const publish = () => {
  snapshot = [...sources.values()].flat();
  for (const l of listeners) l();
};

/** Registers a part of Studio's commands while `enabled` (the list is replaced on every change). */
export function useRegisterCommands(source: string, commands: Command[], enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    sources.set(source, commands);
    publish();
    return () => {
      if (sources.get(source) === commands) {
        sources.delete(source);
        publish();
      }
    };
  }, [source, commands, enabled]);
}

export function useCommands(): Command[] {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => snapshot, () => snapshot);
}

/** Ranked matches for a query: every word must appear in the title, group or keywords. */
export function searchCommands(all: Command[], q: string): Command[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (c: Command) => `${c.title} ${c.group} ${c.keywords ?? ""}`.toLowerCase();
  const hits = all.filter((c) => words.every((w) => hay(c).includes(w)));
  const score = (c: Command) => (words.length && c.title.toLowerCase().startsWith(words[0]) ? 0 : 1) + (c.unavailable ? 2 : 0);
  return hits.sort((a, b) => score(a) - score(b) || a.group.localeCompare(b.group) || a.title.localeCompare(b.title));
}

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** "mod+shift+z" → "⇧⌘Z" on a Mac, "Ctrl+Shift+Z" elsewhere. */
export function shortcutLabel(s: string): string {
  const parts = s.split("+");
  const key = parts.pop()!.toUpperCase();
  if (isMac()) return parts.map((p) => ({ mod: "⌘", shift: "⇧", alt: "⌥" } as Record<string, string>)[p] ?? p).join("") + key;
  return [...parts.map((p) => ({ mod: "Ctrl", shift: "Shift", alt: "Alt" } as Record<string, string>)[p] ?? p), key].join("+");
}

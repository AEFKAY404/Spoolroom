/**
 * Guidance (Spoolroom Learn): one shared system behind the three modes. Every unsolicited piece
 * of education — the tour, first-use hints, lesson suggestions, mascot reactions — asks `allows`
 * before it appears; lessons and the Learn library stay available in every mode. Nothing here can
 * restrict slicing or hide a safety warning or export confirmation: those don't go through it.
 * Preferences live in this browser only (never in a practice workspace's memory scope).
 */
import { useSyncExternalStore } from "react";

export type GuidanceMode = "guided" | "assisted" | "independent";
export const GUIDANCE_MODES: { id: GuidanceMode; label: string; summary: string }[] = [
  { id: "guided", label: "Guided", summary: "New to 3D printing: walkthroughs, explanations as you go and suggested lessons, with the guide alongside." },
  { id: "assisted", label: "Assisted", summary: "A little help now and then: tips the first time you use a tool and lessons when a check finds something." },
  { id: "independent", label: "Independent", summary: "No tips or pop-ups. Lessons and explanations stay one click away." },
];
export const DEFAULT_MODE: GuidanceMode = "assisted";

export interface GuidancePrefs {
  v: 1;
  mode: GuidanceMode;
  /** The first-time welcome (mode choice) has been answered or skipped. */
  welcomed: boolean;
  /** The mascot appears at all (in modes that show it). */
  mascot: boolean;
  /** Mascot animations (also off whenever the system asks for reduced motion). */
  mascotAnimations: boolean;
  /** Hints dismissed for good ("Don't show again"). */
  dismissed: string[];
}

export type GuidanceKind =
  /** The first-time onboarding tour (offered, never forced). */
  | "tour"
  /** A tip the first time a tool is used. */
  | "first-use"
  /** A lesson linked from a Preflight or slicing finding. */
  | "troubleshooting"
  /** A suggested next lesson. */
  | "suggestion"
  /** The mascot reacting to what just happened (celebrating a slice, etc.). */
  | "reaction";

const POLICY: Record<GuidanceMode, Record<GuidanceKind, boolean>> = {
  guided: { tour: true, "first-use": true, troubleshooting: true, suggestion: true, reaction: true },
  assisted: { tour: false, "first-use": true, troubleshooting: true, suggestion: false, reaction: false },
  independent: { tour: false, "first-use": false, troubleshooting: false, suggestion: false, reaction: false },
};

const KEY = "spoolroom.guidance.v1";
const DEFAULTS: GuidancePrefs = { v: 1, mode: DEFAULT_MODE, welcomed: false, mascot: true, mascotAnimations: true, dismissed: [] };

export function cleanPrefs(raw: unknown): GuidancePrefs {
  const r = (raw ?? {}) as Partial<GuidancePrefs>;
  return {
    v: 1,
    mode: GUIDANCE_MODES.some((m) => m.id === r.mode) ? (r.mode as GuidanceMode) : DEFAULT_MODE,
    welcomed: r.welcomed === true,
    mascot: r.mascot !== false,
    mascotAnimations: r.mascotAnimations !== false,
    dismissed: Array.isArray(r.dismissed) ? r.dismissed.filter((x): x is string => typeof x === "string").slice(0, 500) : [],
  };
}

let prefs: GuidancePrefs | null = null;
const listeners = new Set<() => void>();
function read(): GuidancePrefs {
  if (prefs) return prefs;
  try { prefs = cleanPrefs(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { prefs = { ...DEFAULTS }; }
  return prefs;
}

export function guidancePrefs(): GuidancePrefs {
  return typeof window === "undefined" ? DEFAULTS : read();
}
export function setGuidance(patch: Partial<Omit<GuidancePrefs, "v">>) {
  prefs = cleanPrefs({ ...read(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* not remembered */ }
  for (const l of listeners) l();
}
export function dismiss(id: string) {
  if (!read().dismissed.includes(id)) setGuidance({ dismissed: [...read().dismissed, id] });
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function useGuidance(): GuidancePrefs {
  return useSyncExternalStore(subscribe, guidancePrefs, () => DEFAULTS);
}

/** Whether this kind of unsolicited guidance may appear now (`id`: a dismissable hint). */
export function allows(kind: GuidanceKind, id?: string, p: GuidancePrefs = guidancePrefs()): boolean {
  if (!POLICY[p.mode][kind]) return false;
  return !id || !p.dismissed.includes(id);
}

/** The mascot is shown (it never appears in Independent mode unless the person opens a lesson). */
export const mascotVisible = (p: GuidancePrefs, inLesson = false) => p.mascot && (inLesson || p.mode !== "independent");

export function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
/** Mascot animations play only when allowed by the person and the system. */
export const mascotAnimates = (p: GuidancePrefs) => p.mascotAnimations && !reducedMotion();

/** Tests and the Learn page: a clean slate. */
export function resetGuidanceForTests() { prefs = null; }

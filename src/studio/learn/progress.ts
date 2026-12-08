/**
 * Learning progress (Spoolroom Learn), in this browser only: lessons started and completed, the
 * current step, and when. No account, no scores, no streaks. Switching guidance modes never
 * touches it; "Reset progress" clears it.
 */
import { useSyncExternalStore } from "react";

/** `at` is the last activity; `done` is when the lesson was first completed (absent on records
 *  written before v2.11.2, where `at` of a finished lesson is the closest real record). */
export interface LessonProgress { status: "started" | "done"; step: number; at: string; done?: string }
export interface Progress { v: 1; lessons: Record<string, LessonProgress> }

const KEY = "spoolroom.learn.v1";
const EMPTY: Progress = { v: 1, lessons: {} };

export function cleanProgress(raw: unknown): Progress {
  const r = raw as Partial<Progress> | null;
  const out: Progress = { v: 1, lessons: {} };
  if (!r || typeof r.lessons !== "object" || !r.lessons) return out;
  for (const [id, p] of Object.entries(r.lessons).slice(0, 500)) {
    const q = p as Partial<LessonProgress>;
    if (!/^[a-z0-9-]{1,60}$/.test(id) || (q.status !== "started" && q.status !== "done")) continue;
    out.lessons[id] = { status: q.status, step: Number.isInteger(q.step) && (q.step as number) >= 0 ? (q.step as number) : 0, at: typeof q.at === "string" ? q.at.slice(0, 40) : "" };
    if (q.status === "done" && typeof q.done === "string" && q.done) out.lessons[id].done = q.done.slice(0, 40);
  }
  return out;
}

let cache: Progress | null = null;
const listeners = new Set<() => void>();
function read(): Progress {
  if (cache) return cache;
  try { cache = cleanProgress(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { cache = { ...EMPTY, lessons: {} }; }
  return cache;
}
function write(p: Progress) {
  cache = p;
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* not remembered */ }
  for (const l of listeners) l();
}

export const progress = (): Progress => (typeof window === "undefined" ? EMPTY : read());
export function startLesson(id: string) {
  const p = read();
  if (p.lessons[id]?.status === "done") write({ ...p, lessons: { ...p.lessons, [id]: { ...p.lessons[id], at: new Date().toISOString() } } });
  else write({ ...p, lessons: { ...p.lessons, [id]: { status: "started", step: p.lessons[id]?.step ?? 0, at: new Date().toISOString() } } });
}
export function setLessonStep(id: string, step: number) {
  const p = read();
  const cur = p.lessons[id];
  write({ ...p, lessons: { ...p.lessons, [id]: { ...cur, status: cur?.status ?? "started", step, at: new Date().toISOString() } } });
}
export function completeLesson(id: string) {
  const p = read();
  const now = new Date().toISOString();
  const first = p.lessons[id]?.status === "done" ? (p.lessons[id].done ?? p.lessons[id].at) : now;
  write({ ...p, lessons: { ...p.lessons, [id]: { status: "done", step: 0, at: now, done: first || now } } });
}
export function resetProgress() { write({ v: 1, lessons: {} }); for (const fn of resetHooks) fn(); }
const resetHooks = new Set<() => void>();
/** Awards are derived from progress, so "Reset progress" clears them too (see awards.ts). */
export function onProgressReset(fn: () => void) { resetHooks.add(fn); return () => { resetHooks.delete(fn); }; }
/** When a finished lesson was completed: the first-completion record, else its last activity. */
export const completedAt = (p: Progress, id: string): string | null => (p.lessons[id]?.status === "done" ? p.lessons[id].done || p.lessons[id].at || null : null);

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function useProgress(): Progress {
  return useSyncExternalStore(subscribe, progress, () => EMPTY);
}

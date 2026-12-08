/**
 * The lesson session (Spoolroom Learn): which lesson's practice workspace is open and whether it's
 * paused (the person's own Studio on screen). One per page; Studio's Learn entry points start it,
 * the practice workspace runs it.
 */
import { useSyncExternalStore } from "react";

export interface LearnSession { lesson: string | null; paused: boolean; tour: boolean }
let state: LearnSession = { lesson: null, paused: false, tour: false };
const listeners = new Set<() => void>();
const set = (s: LearnSession) => { state = s; for (const l of listeners) l(); };

export const learnSession = () => state;
/** Opens a lesson (or the Studio tour, a lesson too) in a fresh practice workspace. */
export const startLessonSession = (id: string, tour = false) => set({ lesson: id, paused: false, tour });
export const pauseLesson = () => state.lesson && set({ ...state, paused: true });
export const resumeLesson = () => state.lesson && set({ ...state, paused: false });
export const endLesson = () => set({ lesson: null, paused: false, tour: false });

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function useLearnSession(): LearnSession {
  return useSyncExternalStore(subscribe, learnSession, learnSession);
}

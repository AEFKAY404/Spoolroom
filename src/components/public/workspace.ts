"use client";

import { useSyncExternalStore } from "react";

/**
 * In-memory facts about the public Studio (nothing about the files themselves): whether it
 * holds a file or models (account pages are full page loads, so the navigation asks before
 * leaving), and its workflow stage, which the navigation bar shows and switches (Prepare /
 * Preview). Studio stays mounted for the life of the tab (src/components/public/public-studio.tsx).
 */
const busy = new Set<string>();
export interface StudioStage {
  mode: "prepare" | "preview";
  /** Preview has something to show (a slice of the plate, or an opened G-code file). */
  previewReady: boolean;
  /** Objects on the plate. */
  plate: number;
}
let stage: StudioStage | null = null;
let stageSetter: ((m: "prepare" | "preview") => void) | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function setWorkspaceBusy(id: string, v: boolean) {
  if (busy.has(id) === v) return;
  if (v) busy.add(id);
  else busy.delete(id);
  emit();
}

/** Studio publishes its stage (null when it isn't on screen) and how to change it. */
export function setStudioStage(s: StudioStage | null, setter: ((m: "prepare" | "preview") => void) | null) {
  stageSetter = setter;
  if (stage === s || (stage && s && stage.mode === s.mode && stage.previewReady === s.previewReady && stage.plate === s.plate)) return;
  stage = s;
  emit();
}

export function requestStudioMode(m: "prepare" | "preview") {
  stageSetter?.(m);
}

export function useWorkspaceBusy() {
  return useSyncExternalStore(subscribe, () => busy.size > 0, () => false);
}

export function useStudioStage() {
  return useSyncExternalStore(subscribe, () => stage, () => null);
}

/** Changes whenever anything here changes (for tests and diagnostics). */
export const workspaceVersion = () => version;

export function isWorkspaceBusy() {
  return busy.size > 0;
}

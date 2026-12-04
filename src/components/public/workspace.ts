"use client";

import { useSyncExternalStore } from "react";

/**
 * In-memory facts about the public tools' workspaces (nothing about the files themselves):
 * whether either holds a file or models (account pages are full page loads, so the navigation
 * asks before leaving), and how many objects are on the Slice STL plate (shown on its tab).
 * Both workspaces stay mounted for the life of the tab (src/components/public/public-studio.tsx).
 */
const busy = new Set<string>();
let plateCount = 0;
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

export function setPlateCount(n: number) {
  if (plateCount === n) return;
  plateCount = n;
  emit();
}

export function useWorkspaceBusy() {
  return useSyncExternalStore(subscribe, () => busy.size > 0, () => false);
}

export function usePlateCount() {
  return useSyncExternalStore(subscribe, () => plateCount, () => 0);
}

/** Changes whenever anything here changes (for tests and diagnostics). */
export const workspaceVersion = () => version;

export function isWorkspaceBusy() {
  return busy.size > 0;
}

"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the public Studio holds a file or models. Signing in is a full page load (the
 * account pages aren't cross-origin isolated), which closes them: the navigation asks first.
 * Nothing about the files is stored — only this flag, in memory.
 */
let busy = false;
const listeners = new Set<() => void>();

export function setWorkspaceBusy(v: boolean) {
  if (busy === v) return;
  busy = v;
  for (const l of listeners) l();
}

export function useWorkspaceBusy() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => busy,
    () => false,
  );
}

export function isWorkspaceBusy() {
  return busy;
}

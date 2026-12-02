"use client";

import { useEffect } from "react";

/**
 * Keeps the screen on while `active` (a locked phone suspends the tab mid-analysis or
 * mid-playback). Best effort: browsers without the Screen Wake Lock API, or that refuse
 * (battery saver, hidden tab), simply don't hold one. Released when inactive or unmounted;
 * the browser also releases it when the tab is hidden.
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let released = false;
    navigator.wakeLock.request("screen").then((l) => {
      if (released) void l.release();
      else lock = l;
    }, () => {});
    return () => {
      released = true;
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

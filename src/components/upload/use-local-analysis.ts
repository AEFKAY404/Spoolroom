"use client";

import { useWakeLock } from "@/lib/use-wake-lock";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GcodeAnalysis } from "@/lib/gcode";
import { remainingSeconds } from "@/lib/eta";
import type { WorkerOut } from "@/workers/gcode.worker";

/** How long a worker may take to send its first message before we give up. */
const START_TIMEOUT_MS = 30_000;

type Phase = "idle" | "analyzing" | "ready" | "error";

export interface LocalResult {
  analysis: GcodeAnalysis;
  sha256: string;
  bytes: number;
  ms: number;
  thumbnail: { mime: string; base64: string } | null;
  fileName: string;
}

/**
 * Analyses a G-code file entirely on this device in a Web Worker. Nothing is uploaded:
 * the only network traffic happens later, when the person confirms the print and the
 * resulting metadata is submitted. The File reference is dropped on reset/submit.
 */
export function useLocalAnalysis() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<LocalResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number } | null>(null);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const startedAt = useRef(0);
  const worker = useRef<Worker | null>(null);
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The file being analysed right now; released as soon as analysis ends or is reset. */
  const pending = useRef<File | null>(null);

  const stop = useCallback(() => {
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
    worker.current?.postMessage({ type: "cancel" });
    worker.current?.terminate();
    worker.current = null;
  }, []);

  const reset = useCallback(() => {
    stop();
    pending.current = null;
    setPhase("idle");
    setProgress(0);
    setResult(null);
    setError(null);
    setFileInfo(null);
  }, [stop]);

  const start = useCallback(
    (file: File) => {
      stop();
      pending.current = file;
      startedAt.current = performance.now();
      setPhase("analyzing");
      setProgress(0);
      setEtaSeconds(null);
      setResult(null);
      setError(null);
      setFileInfo({ name: file.name, size: file.size });
      const w = new Worker(new URL("../../workers/gcode.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      // If the worker never starts (script failed to load, browser stalled), don't leave
      // the person watching 0% forever.
      watchdog.current = setTimeout(() => {
        if (worker.current !== w) return;
        w.terminate();
        worker.current = null;
        pending.current = null;
        setError("The analysis didn't start on this device. Choose the file again to retry.");
        setPhase("error");
      }, START_TIMEOUT_MS);
      w.onmessage = (e: MessageEvent<WorkerOut>) => {
        if (watchdog.current) clearTimeout(watchdog.current);
        watchdog.current = null;
        const m = e.data;
        if (m.type === "progress") {
          setProgress(m.fraction);
          setEtaSeconds(remainingSeconds(m.fraction, performance.now() - startedAt.current));
        }
        else if (m.type === "done") {
          setProgress(1);
          setResult({ analysis: m.analysis, sha256: m.sha256, bytes: m.bytes, ms: m.ms, thumbnail: m.thumbnail, fileName: file.name });
          setPhase("ready");
          w.terminate();
          worker.current = null;
          pending.current = null;
        } else if (m.type === "error") {
          setError(m.message);
          setPhase("error");
          w.terminate();
          worker.current = null;
          pending.current = null;
        }
      };
      w.onerror = () => {
        if (watchdog.current) clearTimeout(watchdog.current);
        watchdog.current = null;
        pending.current = null;
        setError("This file couldn't be read.");
        setPhase("error");
      };
      // Structured clone of a File passes a handle, not a copy of its contents.
      w.postMessage({ file });
    },
    [stop],
  );

  // Stop the worker when the component goes away. React may unmount and remount a
  // component without losing its state (Strict Mode in development, and possibly
  // offscreen rendering), even after analysis has begun: resume the analysis in that case
  // instead of leaving the page showing progress for a worker that no longer exists.
  useEffect(() => {
    if (pending.current && !worker.current) start(pending.current);
    return stop;
  }, [start, stop]);

  // Keep a phone's screen on while analysing: a locked screen suspends the tab and a
  // large file can take minutes on a slow phone.
  useWakeLock(phase === "analyzing");

  /** Takes a finished result handed over from Studio (same tab, in memory) — no re-read. */
  const adopt = useCallback((r: LocalResult, size: number) => {
    stop();
    pending.current = null;
    setResult(r);
    setFileInfo({ name: r.fileName, size });
    setProgress(1);
    setError(null);
    setPhase("ready");
  }, [stop]);

  return { phase, progress, etaSeconds, result, error, fileInfo, start, cancel: reset, reset, adopt };
}

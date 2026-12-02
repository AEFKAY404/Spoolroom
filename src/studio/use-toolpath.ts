"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GcodeAnalysis } from "@/lib/gcode";
import type { JobTimings } from "@/lib/toolpath/job";
import type { GeometryBudget, LayerInfo, SegmentChunk, ToolpathSummary, ToolpathWorkerOut } from "@/lib/toolpath/types";
import { remainingSeconds } from "@/lib/eta";

const START_TIMEOUT_MS = 30_000;

export type LoadPhase = "idle" | "loading" | "ready" | "error";

export interface ToolpathResult {
  summary: ToolpathSummary;
  analysis: GcodeAnalysis;
  sha256: string;
  bytes: number;
  ms: number;
  thumbnail: { mime: string; base64: string } | null;
  fileName: string;
}

/**
 * Runs the toolpath worker for one File at a time. A new file (or reset/unmount) terminates
 * the previous worker; every message carries a job id and stale ones are ignored. Chunks go
 * straight to `onChunk` (the engine) without passing through React state.
 */
export interface ToolpathHandlers {
  /** Called at the start of every job (including restarts) — clear previous geometry. */
  onReset: () => void;
  onChunk: (c: SegmentChunk) => void;
  onLayers: (layers: LayerInfo[]) => void;
}

/** Timestamps (performance.now) of one load, for diagnostics and benchmarks. */
export interface LoadMetrics {
  fileBytes: number;
  startedAt: number;
  firstChunkAt: number | null;
  firstLayersAt: number | null;
  readyAt: number | null;
  cancelledAt: number | null;
  chunks: number;
  worker: JobTimings | null;
}

export function useToolpath(handlers: ToolpathHandlers) {
  const [phase, setPhase] = useState<LoadPhase>("idle");
  const [progress, setProgress] = useState({ bytes: 0, total: 0, eta: null as number | null });
  const [result, setResult] = useState<ToolpathResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [firstGeometryMs, setFirstGeometryMs] = useState<number | null>(null);
  const worker = useRef<Worker | null>(null);
  const metrics = useRef<LoadMetrics | null>(null);
  const job = useRef(0);
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ file: File; budget: GeometryBudget; layerHeight?: number } | null>(null);
  const layers = useRef<LayerInfo[]>([]);
  const h = useRef(handlers);
  useEffect(() => {
    h.current = handlers;
  });

  const stop = useCallback(() => {
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
    worker.current?.terminate();
    worker.current = null;
    job.current++;
  }, []);

  const start = useCallback(
    (file: File, budget: GeometryBudget, layerHeight?: number) => {
      stop();
      const id = ++job.current;
      pending.current = { file, budget, layerHeight };
      layers.current = [];
      h.current.onReset();
      setPhase("loading");
      setResult(null);
      setError(null);
      setFirstGeometryMs(null);
      setProgress({ bytes: 0, total: file.size, eta: null });
      const t0 = performance.now();
      let gotGeometry = false;
      const mt: LoadMetrics = { fileBytes: file.size, startedAt: t0, firstChunkAt: null, firstLayersAt: null, readyAt: null, cancelledAt: null, chunks: 0, worker: null };
      metrics.current = mt;
      const w = new Worker(new URL("../workers/toolpath.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      watchdog.current = setTimeout(() => {
        if (job.current !== id) return;
        stop();
        pending.current = null;
        setError("The 3D preview didn't start on this device. Choose the file again to retry.");
        setPhase("error");
      }, START_TIMEOUT_MS);
      w.onmessage = (e: MessageEvent<ToolpathWorkerOut>) => {
        const m = e.data;
        if (m.jobId !== id || job.current !== id) return; // stale
        if (watchdog.current) {
          clearTimeout(watchdog.current);
          watchdog.current = null;
        }
        if (m.type === "progress") {
          setProgress({ bytes: m.bytes, total: m.total, eta: remainingSeconds(m.bytes / Math.max(m.total, 1), performance.now() - t0) });
        } else if (m.type === "chunk") {
          mt.chunks++;
          if (!gotGeometry) {
            gotGeometry = true;
            mt.firstChunkAt = performance.now();
            setFirstGeometryMs(mt.firstChunkAt - t0);
          }
          h.current.onChunk(m.chunk);
        } else if (m.type === "layers") {
          mt.firstLayersAt ??= performance.now();
          layers.current = layers.current.slice(0, m.from).concat(m.layers);
          h.current.onLayers(layers.current);
        } else if (m.type === "done") {
          mt.readyAt = performance.now();
          mt.worker = m.timings;
          pending.current = null;
          setResult({ summary: m.summary, analysis: m.analysis, sha256: m.sha256, bytes: m.bytes, ms: m.ms, thumbnail: m.thumbnail, fileName: file.name });
          setProgress({ bytes: m.bytes, total: m.bytes, eta: null });
          setPhase("ready");
          w.terminate();
          if (worker.current === w) worker.current = null;
        } else if (m.type === "error") {
          pending.current = null;
          setError(m.message);
          setPhase("error");
          w.terminate();
          if (worker.current === w) worker.current = null;
        }
      };
      w.onerror = () => {
        if (job.current !== id) return;
        pending.current = null;
        stop();
        setError("The 3D preview couldn't read this file.");
        setPhase("error");
      };
      w.postMessage({ type: "start", file, budget, nominalLayerHeight: layerHeight, jobId: id });
    },
    [stop],
  );

  const cancel = useCallback(() => {
    if (metrics.current && metrics.current.readyAt === null) metrics.current.cancelledAt = performance.now();
    stop();
    pending.current = null;
    setPhase("idle");
    setProgress({ bytes: 0, total: 0, eta: null });
  }, [stop]);

  // React may unmount/remount (Strict Mode, offscreen) mid-load: resume instead of hanging.
  useEffect(() => {
    const p = pending.current;
    if (p && !worker.current) start(p.file, p.budget, p.layerHeight);
    return stop;
  }, [start, stop]);

  const getMetrics = useCallback(() => (metrics.current ? { ...metrics.current } : null), []);

  return { phase, progress, result, error, firstGeometryMs, start, cancel, getMetrics };
}

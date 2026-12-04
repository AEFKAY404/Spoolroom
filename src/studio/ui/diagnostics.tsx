"use client";

import { useEffect, useRef, useState } from "react";
import type { EngineDiagnostics, StudioEngine } from "../engine/engine";
import type { DeviceBudget } from "../budget";
import type { LoadMetrics } from "../use-toolpath";
import type { ToolpathSummary } from "@/lib/toolpath/types";

/**
 * Developer diagnostics for real-hardware testing (docs/VIEWER_BENCHMARKS.md). Opened with
 * `/studio?diag=1` or Alt+Shift+D. Shows only what the browser and the engine actually
 * report — nothing estimated. "Export JSON" saves a report to this device; nothing is sent
 * anywhere, and the report holds no file name, path or file content.
 */
export interface DiagnosticsProps {
  engine: () => StudioEngine | null;
  metrics: () => LoadMetrics | null;
  summary: ToolpathSummary | null;
  budget: DeviceBudget | null;
  onClose: () => void;
}

interface Measured { frames: number; frameMs: number; fps: number; spin: boolean; at: string }

const ms = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v).toLocaleString("en")} ms`);
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

function browserMemory() {
  const p = performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } };
  const n = navigator as Navigator & { deviceMemory?: number };
  return {
    // Chromium only, main thread only, coarse-grained: null elsewhere.
    jsHeapUsedBytes: p.memory?.usedJSHeapSize ?? null,
    jsHeapLimitBytes: p.memory?.jsHeapSizeLimit ?? null,
    // Chromium only, rounded bucket (GB).
    deviceMemoryGb: n.deviceMemory ?? null,
  };
}

export function buildReport(engine: StudioEngine | null, m: LoadMetrics | null, summary: ToolpathSummary | null, budget: DeviceBudget | null, measured: Measured[]) {
  const d = engine?.diagnostics() ?? null;
  const rel = (t: number | null | undefined) => (m && t ? Math.round(t - m.startedAt) : null);
  return {
    kind: "spoolroom-studio-diagnostics",
    version: 1,
    app: process.env.NEXT_PUBLIC_APP_VERSION ?? null,
    createdAt: new Date().toISOString(),
    environment: {
      userAgent: navigator.userAgent,
      platform: (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
      devicePixelRatio: window.devicePixelRatio,
      screen: [screen.width, screen.height],
      viewport: [innerWidth, innerHeight],
      memory: browserMemory(),
    },
    budget: budget ? { extrudeSegments: budget.geometry.extrude, travelSegments: budget.geometry.travel, detailedSegments: budget.detailedBudget, maxPixelRatio: budget.maxPixelRatio, basis: budget.basis } : null,
    webgl: d?.gl ?? null,
    load: m
      ? {
          fileBytes: m.fileBytes,
          firstChunkMs: rel(m.firstChunkAt),
          firstGeometryFrameMs: rel(d?.firstGeometryFrameAt),
          firstLayersMs: rel(m.firstLayersAt),
          readyMs: rel(m.readyAt),
          cancelledMs: rel(m.cancelledAt),
          chunksReceived: m.chunks,
          worker: m.worker,
          parseMBps: m.worker && m.worker.totalMs > 0 ? +(m.fileBytes / 1048576 / (m.worker.totalMs / 1000)).toFixed(2) : null,
        }
      : null,
    geometry: summary
      ? { moves: summary.moves, extrudeSegments: summary.extrudeSegments, travelSegments: summary.travelSegments, layers: summary.layers, sampledEvery: summary.sampledEvery, sampledFromLayer: summary.sampledFromLayer, truncatedAfterLayer: summary.truncatedAfterLayer }
      : null,
    renderer: d,
    models: engine && engine.mode === "prepare" ? { objects: engine.models.instanceCount, trianglesDrawn: engine.models.drawnTriangles, geometryBytes: engine.models.geometryBytes } : null,
    measurements: measured,
  };
}

export function DiagnosticsPanel({ engine, metrics, summary, budget, onClose }: DiagnosticsProps) {
  const [d, setD] = useState<EngineDiagnostics | null>(null);
  const [m, setM] = useState<LoadMetrics | null>(null);
  const [fps, setFps] = useState(0);
  const [mem, setMem] = useState(browserMemory());
  const [measured, setMeasured] = useState<Measured[]>([]);
  const [busy, setBusy] = useState(false);
  const lastFrames = useRef<{ n: number; t: number } | null>(null);

  useEffect(() => {
    const tick = () => {
      const e = engine();
      const dd = e?.diagnostics() ?? null;
      setD(dd);
      setM(metrics());
      setMem(browserMemory());
      const now = performance.now();
      if (dd && lastFrames.current) setFps(Math.round(((dd.frames - lastFrames.current.n) * 1000) / (now - lastFrames.current.t)));
      lastFrames.current = dd ? { n: dd.frames, t: now } : null;
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [engine, metrics]);

  const measure = async (spin: boolean) => {
    const e = engine();
    if (!e || busy) return;
    setBusy(true);
    const frames = 120;
    const r = await e.measure(frames, spin);
    setMeasured((x) => [...x, { frames, frameMs: r.frameMs, fps: r.fps, spin, at: new Date().toISOString() }]);
    setBusy(false);
  };

  const exportJson = () => {
    const report = buildReport(engine(), metrics(), summary, budget, measured);
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `spoolroom-studio-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const rel = (t: number | null | undefined) => (m && t ? t - m.startedAt : null);
  const rows: [string, string][] = d
    ? [
        ["GPU", d.gl.renderer ?? "not exposed by this browser"],
        ["Rendering", d.gl.software === null ? "unknown" : d.gl.software ? "software (no GPU acceleration)" : "hardware"],
        ["WebGL", d.gl.version],
        ["Frames drawn, last second", d.renderingEnabled ? (fps ? String(fps) : "0 (idle — draws on demand)") : "rendering off"],
        ["Frame interval (recent)", d.frameIntervalMs ? `${d.frameIntervalMs} ms` : "—"],
        ["CPU per frame (last)", `${d.lastCpuMs} ms`],
        ["Draw calls", String(d.drawCalls)],
        ["Segments drawn", `${d.extrudeSegments.toLocaleString("en")} + ${d.travelSegments.toLocaleString("en")} travel`],
        ["In visible layers", `${d.visibleSegments.toLocaleString("en")} (layers ${d.visibleLayers[0]}–${d.visibleLayers[1]})`],
        ["Geometry buffers", mb(d.gpuBytes)],
        ["Uploads", `${d.uploads.frames} frames, ${mb(d.uploads.bytes)}, ${d.uploads.cpuMs} ms CPU`],
        ["Shader programs", String(d.programs)],
        ["Quality", d.quality + (d.detailOverride ? " (approved above the recommendation)" : "")],
        ["WebGL errors after uploads", d.glErrors.length ? d.glErrors.map((e) => (e === 1285 ? "OUT_OF_MEMORY" : `0x${e.toString(16)}`)).join(", ") : "none"],
        ["Canvas", `${d.canvas[0]}×${d.canvas[1]} @${d.pixelRatio}x`],
      ]
    : [];
  if (m) {
    rows.push(
      ["File", mb(m.fileBytes)],
      ["First geometry chunk", ms(rel(m.firstChunkAt))],
      ["First geometry frame", ms(rel(d?.firstGeometryFrameAt))],
      ["Complete", m.cancelledAt ? "cancelled" : ms(rel(m.readyAt))],
      ["Worker pass", m.worker ? `${ms(m.worker.totalMs)} · ${(m.fileBytes / 1048576 / (m.worker.totalMs / 1000)).toFixed(1)} MB/s` : "—"],
    );
  }
  if (d && engine()?.mode === "prepare") {
    const e = engine()!;
    rows.push(
      ["Models", `${e.models.instanceCount} object(s) · ${e.models.drawnTriangles.toLocaleString("en")} triangles drawn`],
      ["Model geometry", mb(e.models.geometryBytes)],
    );
  }
  if (summary && summary.sampledEvery > 1) rows.push(["Sampling", `every ${summary.sampledEvery} layers${summary.sampledFromLayer ? ` from layer ${summary.sampledFromLayer}` : ""}`]);
  rows.push(
    ["JS heap (main thread)", mem.jsHeapUsedBytes !== null ? `${mb(mem.jsHeapUsedBytes)} of ${mb(mem.jsHeapLimitBytes ?? 0)}` : "not exposed by this browser"],
    ["Device memory", mem.deviceMemoryGb !== null ? `~${mem.deviceMemoryGb} GB (browser bucket)` : "not exposed by this browser"],
    ["Budget", budget ? `${budget.geometry.extrude.toLocaleString("en")} segments · ${budget.basis}` : "—"],
  );

  return (
    <section className="absolute top-14 left-3 z-30 max-h-[calc(100%-5rem)] w-[min(92vw,22rem)] overflow-auto rounded-xl border border-line bg-surface/95 p-3 font-mono text-[11px] shadow-[var(--shadow)] backdrop-blur" aria-label="Studio diagnostics" data-testid="diagnostics">
      <div className="mb-2 flex items-center justify-between font-sans">
        <h2 className="text-[12.5px] font-semibold">Diagnostics</h2>
        <button type="button" onClick={onClose} className="text-[12px] text-muted underline underline-offset-4">Close</button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {measured.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-line pt-2" data-testid="diag-measurements">
          {measured.map((r, i) => <li key={i}>{r.spin ? "orbit" : "static"} · {r.frames} frames · {r.frameMs} ms/frame · {r.fps} fps</li>)}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2 font-sans">
        <button type="button" disabled={busy} onClick={() => measure(true)} className="rounded-md border border-line px-2 py-1 text-[12px] disabled:opacity-50">{busy ? "Measuring…" : "Measure 120 frames (orbit)"}</button>
        <button type="button" disabled={busy} onClick={() => measure(false)} className="rounded-md border border-line px-2 py-1 text-[12px] disabled:opacity-50">Static</button>
        <button type="button" onClick={exportJson} className="rounded-md border border-line px-2 py-1 text-[12px]" data-testid="diag-export">Export JSON</button>
      </div>
      <p className="mt-2 font-sans text-[11px] text-faint">Saved to this device only. Measuring waits for the GPU each frame (gl.finish), so it reports real frame cost, not just submission.</p>
    </section>
  );
}

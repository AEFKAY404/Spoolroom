"use client";

/**
 * Spoolroom Lab runner (v2.4): slices each candidate in turn with the real engine (the same
 * client and checks as a normal slice), keeps only its measurements and settings, and lets the
 * person cancel, retry failures, inspect one (sliced again on demand) and apply one. It never
 * changes the plate, never replaces the current slice and never downloads anything.
 */
import { colorPlan, materialPlan } from "./color-changes";
import { useCallback, useRef, useState } from "react";
import { gramsOf } from "@/lib/budget/budget";
import { analyzeText } from "@/lib/gcode";
import { featureFilament, type LabCandidate, type LabMeasure, type LabParam } from "@/lib/lab/lab";
import { validateSliceRequest, type SlicerCapabilities, type SliceRequest } from "@/lib/slicing/contract";
import { validateGeneratedGcode } from "@/lib/slicing/gcode-validate";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { FEATURE } from "@/lib/toolpath/features";
import type { SlicingClient } from "./client";

export type LabStatus = "pending" | "running" | "done" | "failed" | "skipped" | "cancelled";
export interface LabRow { candidate: LabCandidate; status: LabStatus; measure?: LabMeasure; error?: string }
export interface LabExperiment { plateId: string; plateName: string; param: LabParam; rows: LabRow[]; base: PrintSettings; at: string }

export function useLab({ getClient, profile, caps, isolated, buildRequest }: {
  getClient: () => SlicingClient;
  profile: SlicingPrinterProfile | null;
  caps: SlicerCapabilities;
  isolated: boolean;
  /** The plate's slice request with these settings (null: the plate is gone or empty). */
  buildRequest: (plateId: string, settings: PrintSettings) => SliceRequest | null;
}) {
  const [exp, setExp] = useState<LabExperiment | null>(null);
  const [running, setRunning] = useState(false);
  const cancelled = useRef(false);
  // v2.6: the plate's objects as they were when the experiment started — geometry, placement,
  // per-object and regional settings, height ranges, layer profiles and painting — so editing the
  // plate mid-run can't change later candidates. Only the varied settings differ between them.
  const frozen = useRef<{ plateId: string; objects: SliceRequest["objects"] } | null>(null);

  const update = (i: number, patch: Partial<LabRow>) => setExp((e) => (e ? { ...e, rows: e.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) } : e));

  /** Slices one candidate; returns the G-code (only kept when asked for, e.g. to inspect it). */
  const sliceOne = useCallback(async (plateId: string, c: LabCandidate): Promise<{ text: string; measure: LabMeasure; bytes: Uint8Array }> => {
    if (!profile) throw new Error("No slicing profile.");
    const req = buildRequest(plateId, c.settings as PrintSettings);
    if (!req) throw new Error("The plate is empty or gone.");
    if (frozen.current?.plateId === plateId) req.objects = frozen.current.objects;
    // v2.7.2: a purge candidate changes only the plate's purge settings.
    if (c.purge) {
      if (!req.materials) throw new Error("This plate prints one material: there is no purge to compare.");
      req.materials = { ...req.materials, purge: { ...req.materials.purge, ...c.purge } };
    }
    const bad = validateSliceRequest(req, caps, { crossOriginIsolated: isolated }).find((x) => x.severity === "error" && x.code !== "cross_origin_isolation");
    if (bad) throw new Error(bad.message);
    const r = await getClient().slice(req);
    const text = new TextDecoder().decode(r.gcode);
    const a = analyzeText(text);
    const v = validateGeneratedGcode(text, profile, c.settings as PrintSettings, undefined, colorPlan(req.colors), materialPlan(req.materials));
    const f = featureFilament(text);
    const s = c.settings;
    const g = (mm: number | null | undefined) => (mm === null || mm === undefined ? null : gramsOf(mm, s.filamentDiameter, s.density));
    return {
      text, bytes: r.gcode,
      measure: {
        timeS: a.durationS ?? null, grams: g(a.filamentLengthMm), supportG: g(f[FEATURE.support] + f[FEATURE.support_interface]) ?? 0, purgeG: g(f[FEATURE.wipe_tower]) ?? 0, layers: a.layerCount ?? null,
        failed: v.checks.filter((x) => x.status === "fail").length, warned: v.checks.filter((x) => x.status === "warn").length,
      },
    };
  }, [profile, buildRequest, caps, isolated, getClient]);

  /** Runs the pending (or the given) candidates one at a time. */
  const run = useCallback(async (e: LabExperiment, only?: number[]) => {
    cancelled.current = false;
    setRunning(true);
    try {
      for (let i = 0; i < e.rows.length; i++) {
        if (cancelled.current) break;
        const row = e.rows[i];
        if (only ? !only.includes(i) : row.status !== "pending") continue;
        if (row.candidate.invalid) { update(i, { status: "skipped", error: row.candidate.invalid }); continue; }
        update(i, { status: "running", error: undefined });
        try {
          const { measure } = await sliceOne(e.plateId, row.candidate);
          // The G-code is dropped here: only the measurements are kept.
          update(i, { status: "done", measure });
        } catch (err) {
          const er = err as Error;
          update(i, er.name === "AbortError" ? { status: "cancelled" } : { status: "failed", error: er.message || "Slicing failed." });
        }
      }
    } finally {
      setRunning(false);
      if (cancelled.current) setExp((x) => (x ? { ...x, rows: x.rows.map((r) => (r.status === "pending" || r.status === "running" ? { ...r, status: "cancelled" } : r)) } : x));
    }
  }, [sliceOne]);

  const start = useCallback((e: LabExperiment) => {
    const base = e.rows[0] ? buildRequest(e.plateId, e.rows[0].candidate.settings as PrintSettings) : null;
    frozen.current = base ? { plateId: e.plateId, objects: base.objects } : null;
    setExp(e);
    void run(e);
  }, [run, buildRequest]);
  const cancel = useCallback(() => {
    cancelled.current = true;
    getClient().cancel();
  }, [getClient]);
  const retry = useCallback(() => {
    if (!exp || running) return;
    const idx = exp.rows.map((r, i) => (r.status === "failed" || r.status === "cancelled" ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    const next = { ...exp, rows: exp.rows.map((r, i) => (idx.includes(i) ? { ...r, status: "pending" as const, error: undefined } : r)) };
    setExp(next);
    void run(next, idx);
  }, [exp, running, run]);
  /** Slices a candidate again and returns its G-code file for viewing (never for download). */
  const regenerate = useCallback(async (i: number): Promise<File | null> => {
    if (!exp) return null;
    setRunning(true);
    try {
      const { bytes } = await sliceOne(exp.plateId, exp.rows[i].candidate);
      const copy = bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
      return new File([copy], `lab-${exp.rows[i].candidate.id}.gcode`, { type: "text/x-gcode" });
    } finally {
      setRunning(false);
    }
  }, [exp, sliceOne]);

  return { exp, running, start, cancel, retry, regenerate, clear: () => { if (!running) setExp(null); } };
}

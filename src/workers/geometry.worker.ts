/// <reference lib="webworker" />
import { meshHealth } from "@/lib/mesh/health";
import { autoOrient } from "@/lib/mesh/orient";
import { linearOf, orientationStats } from "@/lib/mesh/overhang";
import { repairMesh } from "@/lib/mesh/repair";
import { cutMesh, mirrorMesh, splitComponents, type Piece } from "@/lib/mesh/edit";
import type { GeometryIn } from "@/studio/prepare/geometry-protocol";

/**
 * Prepare's geometry analysis off the main thread (v1.8): mesh health, orientation search,
 * repair, and orientation metrics for the selected object. Runs on copies of the geometry held
 * in this browser; nothing is sent anywhere. Long jobs are cancelled by terminating the worker.
 */
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const buffers = (ps: (Piece | null)[]): Transferable[] => ps.flatMap((p) => (p ? [p.positions.buffer, p.hull.buffer] : []));
const cache = new Map<string, { positions: Float32Array; hull: Float32Array }>();

self.onmessage = (e: MessageEvent<GeometryIn>) => {
  const m = e.data;
  const progress = (f: number) => post({ type: "progress", jobId: m.jobId, f });
  try {
    if (m.op === "inspect") post({ type: "done", jobId: m.jobId, result: meshHealth(m.positions, m.analysis, progress) });
    else if (m.op === "orient") post({ type: "done", jobId: m.jobId, result: autoOrient(m.positions, m.hull, { rotationDeg: m.rotationDeg, scale: m.scale }, m.volume, m.thresholdDeg, progress) });
    else if (m.op === "repair") {
      const r = repairMesh(m.positions, m.analysis, progress, m.displayTriangles ?? Infinity);
      post({ type: "done", jobId: m.jobId, result: r }, [r.positions.buffer, r.hull.buffer, ...(r.preview ? [r.preview.buffer] : [])]);
    } else if (m.op === "stats") {
      if (m.positions && m.hull) cache.set(m.assetId, { positions: m.positions, hull: m.hull });
      const g = cache.get(m.assetId);
      if (!g) throw new Error("geometry not loaded");
      post({ type: "done", jobId: m.jobId, result: orientationStats(g.positions, g.hull, linearOf(m.rotationDeg, m.scale), m.thresholdDeg) });
    } else if (m.op === "cut") {
      const r = cutMesh(m.positions, m.normal, m.d);
      post({ type: "done", jobId: m.jobId, result: r }, buffers([r.below, r.above]));
    } else if (m.op === "split") {
      const pieces = splitComponents(m.positions);
      post({ type: "done", jobId: m.jobId, result: pieces }, buffers(pieces));
    } else if (m.op === "mirror") {
      const out = mirrorMesh(m.positions, m.lin, m.axis);
      post({ type: "done", jobId: m.jobId, result: out }, [out.buffer]);
    } else if (m.op === "forget") {
      cache.delete(m.assetId);
      post({ type: "done", jobId: m.jobId, result: null });
    }
  } catch (err) {
    post({ type: "error", jobId: m.jobId, message: err instanceof RangeError ? "Not enough memory on this device for this analysis." : err instanceof Error ? err.message : String(err) });
  }
};

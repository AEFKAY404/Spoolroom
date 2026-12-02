/// <reference lib="webworker" />
import { compactThumbnail } from "@/lib/gcode/thumbnail";
import { runToolpathJob } from "@/lib/toolpath/job";
import type { SegmentChunk, ToolpathWorkerIn } from "@/lib/toolpath/types";

/**
 * Studio's single local pass over a G-code File: SHA-256, the accounting analysis and the
 * toolpath geometry from the same move stream (src/lib/toolpath/job.ts). Geometry is
 * transferred to the page in chunks (zero-copy) as it's produced, so the canvas fills
 * progressively. Nothing is sent over the network, stored, or kept here after the job ends.
 *
 * Every message carries the job id; the page ignores messages from older jobs.
 */
let current = 0;
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const buffers = (c: SegmentChunk) => [c.pos.buffer, c.feature.buffer, c.speed.buffer, c.flow.buffer, c.layer.buffer, c.seq.buffer, c.t0.buffer, c.t1.buffer];

self.onmessage = async (e: MessageEvent<ToolpathWorkerIn>) => {
  const msg = e.data;
  if (msg.type === "cancel") {
    if (msg.jobId === current) current = -1;
    return;
  }
  const jobId = msg.jobId;
  current = jobId;
  const file = msg.file;
  try {
    const reader = file.stream().getReader();
    const res = await runToolpathJob(
      {
        size: file.size,
        read: async () => {
          const { value, done } = await reader.read();
          return done ? null : value;
        },
        cancel: () => reader.cancel(),
      },
      { budget: msg.budget, nominalLayerHeight: msg.nominalLayerHeight },
      {
        onChunk: (chunk) => post({ type: "chunk", jobId, chunk }, buffers(chunk)),
        onLayers: (from, layers) => post({ type: "layers", jobId, from, layers }),
        onProgress: (bytes, total) => post({ type: "progress", jobId, bytes, total }),
        cancelled: () => current !== jobId,
      },
    );
    if (res.cancelled) return post({ type: "cancelled", jobId });
    const { analysis } = res;
    const thumbnail = analysis.thumbnail ? await compactThumbnail(analysis.thumbnail).catch(() => null) : null;
    delete analysis.thumbnail;
    if (current !== jobId) return post({ type: "cancelled", jobId });
    post({ type: "done", jobId, summary: res.summary, analysis, sha256: res.sha256, bytes: res.bytes, ms: res.timings.totalMs, timings: res.timings, thumbnail });
  } catch (err) {
    post({ type: "error", jobId, message: err instanceof Error ? err.message : "Could not read the file." });
  }
};

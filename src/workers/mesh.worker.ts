/// <reference lib="webworker" />
import { MeshParseError, importModel } from "@/lib/mesh/import";
import type { MeshWorkerIn } from "@/studio/prepare/protocol";

/**
 * Prepare mode's model importer: reads one local file, parses it (STL/OBJ/3MF), analyses and
 * hashes it, and transfers the geometry to the page. Nothing is sent anywhere or stored; the
 * worker is terminated after each file (or on cancel), which frees everything it held.
 */
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<MeshWorkerIn>) => {
  const { jobId, file, budget } = e.data;
  let stage = "reading";
  try {
    post({ type: "phase", jobId, phase: "reading" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = importModel(bytes, file.name, budget, (phase) => {
      stage = phase;
      post({ type: "phase", jobId, phase });
    });
    stage = "transferring";
    const transfer: Transferable[] = [];
    for (const p of r.parts) {
      transfer.push(p.positions.buffer, p.hull.buffer);
      if (p.preview && p.preview.buffer !== p.positions.buffer) transfer.push(p.preview.buffer);
    }
    post({ type: "done", jobId, result: r }, transfer);
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    if (err instanceof MeshParseError) post({ type: "error", jobId, message: err.message, category: err.category, stage, detail });
    else if (err instanceof RangeError) post({ type: "error", jobId, message: "This model is too large for this device's memory. Close other tabs or simplify the model.", category: "out-of-memory", stage, detail });
    else post({ type: "error", jobId, message: "Spoolroom couldn't process this model. The technical details below can help us find out why.", category: stage === "parsing" ? "parse-failed" : "internal", stage, detail });
  }
};

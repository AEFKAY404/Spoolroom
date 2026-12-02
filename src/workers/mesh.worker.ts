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
  try {
    post({ type: "phase", jobId, phase: "reading" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = importModel(bytes, file.name, budget, (phase) => post({ type: "phase", jobId, phase }));
    const transfer: Transferable[] = [];
    for (const p of r.parts) {
      transfer.push(p.positions.buffer, p.hull.buffer);
      if (p.preview && p.preview.buffer !== p.positions.buffer) transfer.push(p.preview.buffer);
    }
    post({ type: "done", jobId, result: r }, transfer);
  } catch (err) {
    const message = err instanceof MeshParseError ? err.message : err instanceof RangeError ? "This model is too large for this device's memory." : "This file couldn't be read as a 3D model.";
    post({ type: "error", jobId, message });
  }
};

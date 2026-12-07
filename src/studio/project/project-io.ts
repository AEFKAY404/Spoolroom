/**
 * Runs project packing and unpacking in a worker (src/workers/project.worker.ts), falling back to
 * the main thread where workers aren't available.
 */
import { packProject, ProjectError, unpackProject, type PackInput, type UnpackedProject } from "@/lib/project/format";

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("../../workers/project.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
        const w = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (!w) return;
        if (e.data.ok) w.resolve(e.data.result);
        else w.reject(new ProjectError(e.data.error ?? "The project couldn't be processed."));
      };
      worker.onerror = () => {
        for (const w of waiting.values()) w.reject(new ProjectError("The project worker stopped."));
        waiting.clear();
        worker?.terminate();
        worker = null;
      };
    } catch {
      worker = null;
    }
  }
  return worker;
}
function run<T>(msg: Record<string, unknown>, transfer: Transferable[], fallback: () => T): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.resolve().then(fallback);
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ ...msg, id }, transfer);
  });
}

export const packInWorker = (input: PackInput) => run<Uint8Array>({ op: "pack", input }, [], () => packProject(input));
export const unpackInWorker = (bytes: Uint8Array) => run<UnpackedProject>({ op: "unpack", bytes }, [bytes.buffer], () => unpackProject(bytes));

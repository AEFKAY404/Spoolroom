import { Cancelled, type Job } from "./geometry-client";
import type { SolidIn, SolidInput, SolidOut, SolidResult } from "./solid-protocol";

type Op = SolidIn["op"];
type Msg<O extends Op> = Omit<Extract<SolidIn, { op: O }>, "jobId">;

const make = () => new Worker(new URL("../../workers/solid.worker.ts", import.meta.url), { type: "module", name: "spoolroom-solid" });

export class SolidJobError extends Error {
  constructor(message: string, readonly kind?: string) { super(message); }
}

/**
 * The solid-geometry worker (v2.11): created on the first solid operation (never at Studio
 * start), kept while the tools are in use so the geometry kernel and the object's solid stay
 * loaded. Cancelling terminates it; the next job starts a fresh one. Geometry is sent once per
 * object (key) and copied, never moved away from the asset.
 */
export class SolidClient {
  private worker: Worker | null = null;
  private seq = 0;
  private sent = new Set<string>();
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  constructor(private readonly makeWorker: () => Worker = make) {}

  /** An object for a job: geometry included only the first time this worker sees the key. */
  input(key: string, positions: () => Float32Array, lin: number[], t: [number, number, number]): SolidInput {
    return { key, lin, t, positions: this.sent.has(key) ? undefined : positions().slice() };
  }

  private ensure() {
    if (this.worker) return this.worker;
    const w = this.makeWorker();
    w.onmessage = (e: MessageEvent<SolidOut>) => {
      const m = e.data;
      const p = this.pending.get(m.jobId);
      if (!p) return;
      this.pending.delete(m.jobId);
      if (m.type === "done") p.resolve(m.result);
      else p.reject(new SolidJobError(m.message, m.kind));
    };
    w.onerror = (ev) => { this.reset(new Error(ev.message || "The geometry worker stopped.")); };
    this.worker = w;
    return w;
  }

  run<O extends Op>(msg: { op: O } & Msg<O>): Job<SolidResult[O]> {
    const w = this.ensure();
    const jobId = ++this.seq;
    const objs = (["obj", "primary", "target"] as const).map((k) => (msg as Record<string, unknown>)[k] as SolidInput | null | undefined)
      .concat(((msg as { tools?: SolidInput[] }).tools ?? []));
    const transfer: ArrayBuffer[] = [];
    for (const o of objs) if (o?.positions) { this.sent.add(o.key); transfer.push(o.positions.buffer as ArrayBuffer); }
    const promise = new Promise<SolidResult[O]>((resolve, reject) => {
      this.pending.set(jobId, { resolve: resolve as (v: unknown) => void, reject });
    });
    w.postMessage({ ...msg, jobId }, transfer);
    return { promise, cancel: () => this.reset(new Cancelled()) };
  }

  /** Ends the worker (cancel, or the tools closed): pending jobs reject; geometry is resent next time. */
  reset(reason: Error = new Cancelled()) {
    this.worker?.terminate();
    this.worker = null;
    this.sent.clear();
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }
  dispose() { this.reset(); }
}

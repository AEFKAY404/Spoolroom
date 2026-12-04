import type { GeometryIn, GeometryOut, GeometryResult } from "./geometry-protocol";

type Op = Exclude<GeometryIn["op"], "stats" | "forget">;
type Msg<O extends GeometryIn["op"]> = Omit<Extract<GeometryIn, { op: O }>, "jobId">;
export interface Job<T> { promise: Promise<T>; cancel: () => void }
export class Cancelled extends Error {
  constructor() { super("cancelled"); }
}

const make = () => new Worker(new URL("../../workers/geometry.worker.ts", import.meta.url), { type: "module", name: "spoolroom-geometry" });

/**
 * Runs geometry jobs in workers (v1.8). Long jobs (inspect, orient, repair) each get their own
 * worker, terminated on completion or cancel. Orientation metrics for the selected object use
 * one persistent worker that keeps each asset's geometry, so a rotation only sends a transform.
 * Callers pass copies of the geometry; assets themselves are never transferred away.
 */
export class GeometryClient {
  private seq = 0;
  private live = new Set<Worker>();
  private stats: Worker | null = null;
  private loaded = new Set<string>();
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private disposed = false;

  constructor(private readonly makeWorker: () => Worker = make) {}

  run<O extends Op>(msg: { op: O } & Msg<O>, onProgress?: (f: number) => void): Job<GeometryResult[O]> {
    const jobId = ++this.seq;
    const w = this.makeWorker();
    this.live.add(w);
    let settle: ((e?: Error) => void) | null = null;
    const promise = new Promise<GeometryResult[O]>((resolve, reject) => {
      const end = () => { w.terminate(); this.live.delete(w); };
      settle = (e) => { end(); reject(e ?? new Cancelled()); };
      w.onmessage = (e: MessageEvent<GeometryOut>) => {
        const m = e.data;
        if (m.type === "progress") onProgress?.(m.f);
        else if (m.type === "done") { end(); resolve(m.result as GeometryResult[O]); }
        else { end(); reject(new Error(m.message)); }
      };
      w.onerror = (ev) => { end(); reject(new Error(ev.message || "The geometry worker stopped.")); };
    });
    const transfer = [("positions" in msg ? msg.positions : null)?.buffer].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
    w.postMessage({ ...msg, jobId }, transfer);
    return { promise, cancel: () => settle?.() };
  }

  /** Orientation metrics of an asset under a transform (geometry copied to the worker once). */
  orientationStats(assetId: string, geometry: () => { positions: Float32Array; hull: Float32Array }, rotationDeg: [number, number, number], scale: [number, number, number], thresholdDeg: number): Promise<GeometryResult["stats"]> {
    if (this.disposed) return Promise.reject(new Cancelled());
    if (!this.stats) {
      this.stats = this.makeWorker();
      this.stats.onmessage = (e: MessageEvent<GeometryOut>) => {
        const m = e.data;
        const p = this.pending.get(m.jobId);
        if (!p || m.type === "progress") return;
        this.pending.delete(m.jobId);
        if (m.type === "done") p.resolve(m.result);
        else p.reject(new Error(m.message));
      };
    }
    const jobId = ++this.seq;
    const first = !this.loaded.has(assetId);
    const g = first ? geometry() : null;
    const positions = g ? g.positions.slice() : undefined, hull = g ? g.hull.slice() : undefined;
    this.loaded.add(assetId);
    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve: resolve as (v: unknown) => void, reject });
      this.stats!.postMessage({ op: "stats", jobId, assetId, positions, hull, rotationDeg, scale, thresholdDeg }, positions && hull ? [positions.buffer, hull.buffer] : []);
    });
  }

  forget(assetId: string) {
    if (!this.loaded.delete(assetId) || !this.stats) return;
    this.stats.postMessage({ op: "forget", jobId: ++this.seq, assetId });
  }

  dispose() {
    this.disposed = true;
    for (const w of this.live) w.terminate();
    this.live.clear();
    this.stats?.terminate();
    this.stats = null;
    for (const p of this.pending.values()) p.reject(new Cancelled());
    this.pending.clear();
    this.loaded.clear();
  }
}

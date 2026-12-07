import type { SlicerCapabilities, SliceProgress, SliceRequest, SliceResult } from "@/lib/slicing/contract";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { SLICER_PROTOCOL } from "./protocol";
import type { SlicerIn, SlicerOut } from "./protocol";

/**
 * Main-thread side of the slicing engine (docs/SLICER_ARCHITECTURE.md). The engine is loaded
 * only when the user asks to slice (or prepares the engine), never at Studio start-up.
 *
 *  - **Watchdogs:** initialisation fails if downloading stalls for `stallMs` or takes longer
 *    than `initMs` overall; a slice fails if the engine reports no progress for `sliceStallMs`.
 *    A stuck worker is terminated, never left hanging.
 *  - **Cancellation:** asks the engine to stop (cooperative, native cancellation); if it hasn't
 *    stopped within `cancelGraceMs` the worker is terminated and restarted on the next slice.
 *  - **Stale messages:** each worker generation and slice has an id; replies from an earlier
 *    generation or slice are ignored.
 */
export type EngineStatus = "idle" | "loading" | "ready" | "slicing" | "error";

export interface EngineState {
  status: EngineStatus;
  progress: SliceProgress | null;
  capabilities: SlicerCapabilities | null;
  error: { name: string; message: string } | null;
  initMs: number | null;
}

export interface ClientOptions {
  base?: string;
  makeWorker?: () => Worker;
  stallMs?: number;
  initMs?: number;
  sliceStallMs?: number;
  cancelGraceMs?: number;
}

export class SlicingClient {
  private worker: Worker | null = null;
  private gen = 0;
  private seq = 0;
  private state: EngineState = { status: "idle", progress: null, capabilities: null, error: null, initMs: null };
  private listeners = new Set<() => void>();
  private initWait: { resolve: (c: SlicerCapabilities) => void; reject: (e: Error) => void; promise: Promise<SlicerCapabilities> } | null = null;
  private job: { id: number; resolve: (r: SliceResult) => void; reject: (e: Error) => void } | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private initDeadline: ReturnType<typeof setTimeout> | null = null;
  private cancelTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly o: Required<ClientOptions>;

  constructor(opts: ClientOptions = {}) {
    this.o = {
      base: opts.base ?? ORCAWASM.basePath,
      makeWorker: opts.makeWorker ?? (() => new Worker(new URL("../../workers/slicer.worker.ts", import.meta.url), { type: "module", name: "spoolroom-slicer" })),
      stallMs: opts.stallMs ?? 30_000,
      initMs: opts.initMs ?? 240_000,
      sliceStallMs: opts.sliceStallMs ?? 180_000,
      cancelGraceMs: opts.cancelGraceMs ?? 5_000,
    };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.state;
  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Downloads and starts the engine (idempotent while loading or ready). */
  prepare(): Promise<SlicerCapabilities> {
    if (this.state.status === "ready" || this.state.status === "slicing") return Promise.resolve(this.state.capabilities!);
    if (this.initWait) return this.initWait.promise;
    this.spawn();
    let resolve!: (c: SlicerCapabilities) => void, reject!: (e: Error) => void;
    const promise = new Promise<SlicerCapabilities>((res, rej) => { resolve = res; reject = rej; });
    promise.catch(() => {});
    this.initWait = { resolve, reject, promise };
    this.set({ status: "loading", error: null, progress: { phase: "download", message: "Starting", fraction: null } });
    this.post({ type: "init", gen: this.gen, base: this.o.base, build: ORCAWASM.build, protocol: SLICER_PROTOCOL });
    this.armStall(this.o.stallMs, "The slicing engine stopped downloading.");
    this.initDeadline = setTimeout(() => this.fail("Timeout", "The slicing engine took too long to start."), this.o.initMs);
    return promise;
  }

  async slice(request: SliceRequest, onProgress?: (p: SliceProgress) => void): Promise<SliceResult> {
    if (this.job) throw new Error("A slice is already running.");
    await this.prepare();
    const id = ++this.seq;
    this.set({ status: "slicing", progress: { phase: "prepare", message: "Sending the plate to the engine", fraction: null } });
    this.progressCb = onProgress ?? null;
    return new Promise<SliceResult>((resolve, reject) => {
      this.job = { id, resolve, reject };
      this.post({ type: "slice", gen: this.gen, id, request });
      this.armStall(this.o.sliceStallMs, "The slicing engine stopped responding.");
    });
  }
  private progressCb: ((p: SliceProgress) => void) | null = null;

  /** Stops the running slice. Resolves once it has stopped (cooperatively or by restart). */
  cancel() {
    const job = this.job;
    if (!job) return;
    this.post({ type: "cancel", gen: this.gen, id: job.id });
    this.cancelTimer = setTimeout(() => {
      if (this.job?.id !== job.id) return;
      // The engine didn't stop in time: discard this worker; the next slice starts a fresh one.
      this.finishJob(null, Object.assign(new Error("Slicing was cancelled."), { name: "AbortError" }));
      this.terminate();
      this.set({ status: "idle", capabilities: null, progress: null });
    }, this.o.cancelGraceMs);
  }

  /** Tries again after an error (fresh worker). */
  retry() {
    this.terminate();
    this.set({ status: "idle", error: null, progress: null });
    return this.prepare();
  }

  dispose() {
    this.finishJob(null, Object.assign(new Error("Studio closed."), { name: "AbortError" }));
    this.initWait?.reject(Object.assign(new Error("Studio closed."), { name: "AbortError" }));
    this.initWait = null;
    this.terminate();
    this.listeners.clear();
  }

  // ---- internals ---------------------------------------------------------------------
  private spawn() {
    this.terminate();
    this.gen++;
    const w = this.o.makeWorker();
    const g = this.gen;
    w.onmessage = (e: MessageEvent<SlicerOut | { type?: string }>) => this.onMessage(e.data as SlicerOut, g);
    w.onerror = (e) => {
      e.preventDefault?.();
      if (g === this.gen) this.fail("WorkerError", e.message || "The slicing worker failed to start.");
    };
    this.worker = w;
  }

  private post(m: SlicerIn) {
    this.worker?.postMessage(m);
  }

  private onMessage(m: SlicerOut, workerGen: number) {
    if (!m || typeof m !== "object" || !("gen" in m) || m.gen !== this.gen || workerGen !== this.gen) return; // stale or engine-internal
    switch (m.type) {
      case "progress":
        if (m.id !== null && m.id !== this.job?.id) return;
        this.armStall(m.id === null ? this.o.stallMs : this.o.sliceStallMs, m.id === null ? "The slicing engine stopped downloading." : "The slicing engine stopped responding.");
        this.set({ progress: m.progress });
        if (m.id !== null) this.progressCb?.(m.progress);
        return;
      case "ready":
        this.clearTimers();
        this.set({ status: "ready", capabilities: m.capabilities, progress: null, initMs: m.initMs, error: null });
        this.initWait?.resolve(m.capabilities);
        this.initWait = null;
        return;
      case "result":
        if (m.id !== this.job?.id) return;
        this.finishJob(m.result, null);
        this.set({ status: "ready", progress: null });
        return;
      case "error":
        if (m.id === null) return this.fail(m.name, m.message);
        if (m.id !== this.job?.id) return;
        this.finishJob(null, Object.assign(new Error(m.message), { name: m.name }));
        this.set({ status: "ready", progress: null, error: m.name === "AbortError" ? null : { name: m.name, message: m.message } });
        return;
    }
  }

  private finishJob(result: SliceResult | null, error: Error | null) {
    const job = this.job;
    this.job = null;
    this.progressCb = null;
    if (this.watchdog) clearTimeout(this.watchdog);
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.watchdog = this.cancelTimer = null;
    if (!job) return;
    if (result) job.resolve(result);
    else if (error) job.reject(error);
  }

  private armStall(ms: number, message: string) {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.fail("Timeout", message), ms);
  }

  private clearTimers() {
    for (const t of [this.watchdog, this.initDeadline, this.cancelTimer]) if (t) clearTimeout(t);
    this.watchdog = this.initDeadline = this.cancelTimer = null;
  }

  /** Fatal: terminate the worker, reject everything waiting, and report. */
  private fail(name: string, message: string) {
    const err = Object.assign(new Error(message), { name });
    this.finishJob(null, err);
    this.initWait?.reject(err);
    this.initWait = null;
    this.terminate();
    this.set({ status: "error", error: { name, message }, progress: null, capabilities: null });
  }

  private terminate() {
    this.clearTimers();
    this.worker?.terminate();
    this.worker = null;
  }
}

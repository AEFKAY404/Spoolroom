import type { SlicerCapabilities, SliceProgress, SliceRequest, SliceResult } from "@/lib/slicing/contract";

/**
 * Messages between Studio and the slicing worker (src/workers/slicer.worker.ts). Every message
 * carries the worker generation (`gen`) and, for slices, the request id, so a late reply from a
 * restarted worker or an earlier slice is ignored (stale-message protection).
 */
/** v2.6: bumped when page and worker must agree on more than the message shapes. */
export const SLICER_PROTOCOL = 2;

export type SlicerIn =
  /** `build`/`protocol`: the engine build and protocol the page expects; a worker from another deployment refuses to start. */
  | { type: "init"; gen: number; base: string; build?: string; protocol?: number }
  | { type: "slice"; gen: number; id: number; request: SliceRequest }
  | { type: "cancel"; gen: number; id: number };

export type SlicerOut =
  | { type: "progress"; gen: number; id: number | null; progress: SliceProgress }
  | { type: "ready"; gen: number; capabilities: SlicerCapabilities; initMs: number }
  | { type: "result"; gen: number; id: number; result: SliceResult }
  | { type: "error"; gen: number; id: number | null; name: string; message: string };

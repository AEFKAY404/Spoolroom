import type { SlicerCapabilities, SliceProgress, SliceRequest, SliceResult } from "@/lib/slicing/contract";

/**
 * Messages between Studio and the slicing worker (src/workers/slicer.worker.ts). Every message
 * carries the worker generation (`gen`) and, for slices, the request id, so a late reply from a
 * restarted worker or an earlier slice is ignored (stale-message protection).
 */
export type SlicerIn =
  | { type: "init"; gen: number; base: string }
  | { type: "slice"; gen: number; id: number; request: SliceRequest }
  | { type: "cancel"; gen: number; id: number };

export type SlicerOut =
  | { type: "progress"; gen: number; id: number | null; progress: SliceProgress }
  | { type: "ready"; gen: number; capabilities: SlicerCapabilities; initMs: number }
  | { type: "result"; gen: number; id: number; result: SliceResult }
  | { type: "error"; gen: number; id: number | null; name: string; message: string };

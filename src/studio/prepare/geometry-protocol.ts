import type { MeshHealth } from "@/lib/mesh/health";
import type { OrientResult } from "@/lib/mesh/orient";
import type { OrientationStats } from "@/lib/mesh/overhang";
import type { RepairResult } from "@/lib/mesh/repair";
import type { MeshAnalysis, Vec3 } from "@/lib/mesh/types";

/** Messages to src/workers/geometry.worker.ts (v1.8 model preparation). */
export type GeometryIn =
  | { op: "inspect"; jobId: number; positions: Float32Array; analysis: MeshAnalysis }
  | { op: "orient"; jobId: number; positions: Float32Array; hull: Float32Array; rotationDeg: Vec3; scale: Vec3; volume: [number, number, number]; thresholdDeg: number }
  | { op: "repair"; jobId: number; positions: Float32Array; analysis: MeshAnalysis; displayTriangles?: number }
  /** The persistent worker: geometry is sent once per asset, then only transforms. */
  | { op: "stats"; jobId: number; assetId: string; positions?: Float32Array; hull?: Float32Array; rotationDeg: Vec3; scale: Vec3; thresholdDeg: number }
  | { op: "forget"; jobId: number; assetId: string };

export type GeometryResult = { inspect: MeshHealth; orient: OrientResult; repair: RepairResult; stats: OrientationStats; forget: null };

export type GeometryOut =
  | { type: "progress"; jobId: number; f: number }
  | { type: "done"; jobId: number; result: unknown }
  | { type: "error"; jobId: number; message: string };

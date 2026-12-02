import type { ImportResult, MeshBudget } from "@/lib/mesh/import";

export type MeshWorkerIn = { jobId: number; file: File; budget: MeshBudget };
export type MeshWorkerOut =
  | { type: "phase"; jobId: number; phase: string }
  | { type: "done"; jobId: number; result: ImportResult }
  | { type: "error"; jobId: number; message: string; category: import("@/lib/diagnostics/processing").ProcessingCategory; stage: string; detail?: string };

import type { MeshAnalysis } from "./types";

/**
 * FUTURE: mesh repair. Phase 2A only *reports* problems (src/lib/mesh/analysis.ts); nothing
 * rewrites a user's mesh. A repair provider — a WASM build of a mesh library, or a slicing
 * engine's own repair step — will implement this contract. Repairs must produce a new asset
 * (the original stays available for undo and comparison) and say what they changed.
 */
export type RepairCapability = "close_holes" | "fix_normals" | "remove_degenerate" | "merge_close_vertices" | "make_manifold";

export interface RepairReport {
  /** What changed, in plain language, for the user to review before accepting. */
  changes: string[];
  before: MeshAnalysis;
  after: MeshAnalysis;
}

export interface RepairProvider {
  readonly name: string;
  readonly capabilities: readonly RepairCapability[];
  /** Runs off the main thread; must honour `signal`. Returns a new triangle soup — never mutates the input. */
  repair(positions: Float32Array, requested: RepairCapability[], signal: AbortSignal): Promise<{ positions: Float32Array; report: RepairReport }>;
}

/** No provider is bundled yet; the UI checks this before offering a repair. */
export const repairProviders: RepairProvider[] = [];

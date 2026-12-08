/**
 * Data exchanged between the toolpath worker and the Studio renderer. Everything is plain
 * typed arrays so chunks can be transferred (zero-copy) instead of cloned. Nothing here is
 * ever persisted or sent over the network.
 */

/** Per-segment record, one entry per drawn segment (one GPU instance). */
export interface SegmentChunk {
  kind: "extrude" | "travel";
  /** Number of segments in this chunk. */
  count: number;
  /** start.xyz, end.xyz per segment (mm, printer coordinates). */
  pos: Float32Array;
  /** Feature id (see features.ts); 255 for travel. */
  feature: Uint8Array;
  /** v2.7.2: the tool / filament index extruding (0 for travel and single-tool files). */
  tool: Uint8Array;
  /** Commanded feed rate, 0.1 mm/s units (Uint16, so ≤ 6553.5 mm/s). */
  speed: Uint16Array;
  /** Filament per path length × 100 000 (mm/mm), clamped to Uint16. 0 for travel. */
  flow: Uint16Array;
  /** Layer index (see LayerInfo.index). */
  layer: Float32Array;
  /** Global print-order sequence number shared by extrusion and travel. */
  seq: Float32Array;
  /** Naive commanded start/end time in seconds (length ÷ feed rate; no acceleration). */
  t0: Float32Array;
  t1: Float32Array;
}

export interface LayerInfo {
  index: number;
  /** Shown to people: 1-based number of real layers; 0 for the start-up block. */
  number: number;
  kind: "startup" | "layer";
  /** Z of the first extrusion on this layer (mm). */
  z: number;
  /** Layer height: slicer `;HEIGHT:` when present, else Z difference to the previous layer. */
  height: number;
  /** Whether the boundary came from a slicer comment or was inferred from geometry. */
  source: "comment" | "inferred" | "height-band";
  /** Bitmask of feature ids present. */
  features: number;
  /** Filament extruded on this layer (mm). */
  extrudedMm: number;
  /** Sequence range covered (inclusive start, exclusive end). */
  seqStart: number;
  seqEnd: number;
  t0: number;
  t1: number;
  /** Segments drawn for this layer (0 when skipped by sampling or the budget). */
  drawn: number;
}

export interface Bounds3 {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface ToolpathWarning {
  code:
    | "arc_invalid"
    | "arc_plane"
    | "bezier_skipped"
    | "volumetric_unknown_diameter"
    | "no_feed_rate"
    | "inferred_layers"
    | "spiral"
    | "sampled"
    | "truncated"
    | "no_geometry"
    | "multi_tool"
    | "travel_limited";
  message: string;
}

export interface ToolpathSummary {
  /** Interpreted G0–G3 moves before merging. */
  moves: number;
  extrudeSegments: number;
  travelSegments: number;
  /** Segments saved by merging collinear moves (no visual change). */
  merged: number;
  layers: number;
  layerSource: "comment" | "inferred" | "mixed" | "none";
  spiral: boolean;
  /** Every extruding segment, including skipped ones. */
  bounds: { model: Bounds3 | null; startup: Bounds3 | null; travel: Bounds3 | null };
  /** Filament deposited on moving segments per feature id (mm). */
  featureMm: number[];
  /** Positive E without XY movement that wasn't undoing a retraction (prime blobs), mm. */
  stationaryMm: number;
  /** Net filament from the same engine the accounting uses (mm). */
  netMm: number;
  timeS: number;
  speed: { min: number; max: number; p05: number; p95: number };
  flow: { p05: number; p95: number };
  /** Final layer stride (1 = every layer drawn). */
  sampledEvery: number;
  /** First layer number drawn at that stride when sampling was raised mid-file. */
  sampledFromLayer: number | null;
  truncatedAfterLayer: number | null;
  warnings: ToolpathWarning[];
}

export type ToolpathWorkerIn =
  | { type: "start"; file: File; budget: GeometryBudget; nominalLayerHeight?: number; jobId: number }
  | { type: "cancel"; jobId: number };

export type ToolpathWorkerOut =
  | { type: "progress"; jobId: number; bytes: number; total: number }
  | { type: "chunk"; jobId: number; chunk: SegmentChunk }
  | { type: "layers"; jobId: number; from: number; layers: LayerInfo[] }
  | {
      type: "done";
      jobId: number;
      summary: ToolpathSummary;
      analysis: import("@/lib/gcode").GcodeAnalysis;
      sha256: string;
      bytes: number;
      ms: number;
      /** Worker-side timings (first chunk, finish), for the diagnostics panel. */
      timings: import("./job").JobTimings;
      thumbnail: { mime: string; base64: string } | null;
    }
  | { type: "cancelled"; jobId: number }
  | { type: "error"; jobId: number; message: string; category: import("@/lib/diagnostics/processing").ProcessingCategory; stage: string; detail?: string };

export interface GeometryBudget {
  /** Maximum drawn extrusion segments. */
  extrude: number;
  /** Maximum drawn travel segments. */
  travel: number;
  /** Segments per transferred chunk. */
  chunk: number;
}

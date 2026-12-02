import { GcodeAnalyzer } from "@/lib/gcode/analyzer";
import type { GcodeAnalysis } from "@/lib/gcode";
import { Sha256 } from "@/lib/hash/sha256";
import { ToolpathBuilder } from "./builder";
import type { GeometryBudget, LayerInfo, SegmentChunk, ToolpathSummary } from "./types";

/**
 * The toolpath job: one streaming pass over a G-code byte stream producing the SHA-256,
 * the accounting analysis and the toolpath geometry. Shared by the Studio worker and the
 * CPU benchmark (scripts/bench-parse.ts), so both measure exactly the same code.
 */
export interface ByteSource {
  size: number;
  read(): Promise<Uint8Array | null>;
  cancel(): Promise<void>;
}

export interface JobHooks {
  onChunk(c: SegmentChunk): void;
  onLayers(from: number, layers: LayerInfo[]): void;
  onProgress(bytes: number, total: number): void;
  cancelled(): boolean;
}

export interface JobTimings {
  /** From job start to the first geometry chunk handed over (ms). */
  firstChunkMs: number | null;
  /** Whole pass including finish (ms). */
  totalMs: number;
  /** Time inside the builder's comment handler: layer markers and ;TYPE: feature classification (ms). Only with `profile`. */
  commentMs: number | null;
  /** Layer table finalisation + summary (ms). */
  finishMs: number;
  /** SHA-256 time (ms). Only with `profile`. */
  hashMs: number | null;
}

export type JobResult =
  | { cancelled: true }
  | { cancelled: false; analysis: GcodeAnalysis; summary: ToolpathSummary; sha256: string; bytes: number; timings: JobTimings };

const PIECE = 64 * 1024;

export async function runToolpathJob(
  src: ByteSource,
  opts: { budget: GeometryBudget; nominalLayerHeight?: number; profile?: boolean },
  hooks: JobHooks,
): Promise<JobResult> {
  const now = () => performance.now();
  const t0 = now();
  let firstChunkMs: number | null = null;
  const builder = new ToolpathBuilder({
    budget: opts.budget,
    fileBytes: src.size,
    nominalLayerHeight: opts.nominalLayerHeight,
    onChunk: (c) => {
      if (firstChunkMs === null) firstChunkMs = now() - t0;
      hooks.onChunk(c);
    },
    onLayers: (from, layers) => hooks.onLayers(from, layers),
  });
  let commentMs: number | null = null;
  if (opts.profile) {
    commentMs = 0;
    const inner = builder.comment.bind(builder);
    builder.comment = (text: string) => {
      const s = now();
      inner(text);
      commentMs! += now() - s;
    };
  }
  const analyzer = new GcodeAnalyzer({ observer: builder });
  const hash = new Sha256();
  let hashMs: number | null = opts.profile ? 0 : null;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let read = 0;
  let lastProgress = 0;
  let lastFlush = now();
  // Partial flushes get the first geometry on screen early; after that each one only adds a
  // small extra draw call, so the interval backs off (250 ms → 2 s) and full chunks take over.
  let flushEvery = 250;
  for (;;) {
    if (hooks.cancelled()) {
      await src.cancel();
      return { cancelled: true };
    }
    const value = await src.read();
    if (!value) break;
    if (hashMs !== null) {
      const s = now();
      hash.update(value);
      hashMs += now() - s;
    } else hash.update(value);
    // Parse in ≤64 KiB pieces and tell the builder each piece's end *before* parsing it:
    // adaptive sampling then never sees segments from bytes it hasn't counted (which would
    // overstate the segment rate — browsers hand over large stream chunks).
    for (let o = 0; o < value.byteLength; o += PIECE) {
      const piece = value.subarray(o, Math.min(value.byteLength, o + PIECE));
      builder.progress(read + o + piece.byteLength);
      analyzer.push(decoder.decode(piece, { stream: true }));
    }
    read += value.byteLength;
    const t = now();
    if (t - lastProgress > 80) {
      lastProgress = t;
      hooks.onProgress(read, src.size);
    }
    // Hand over what's built so far even if chunks fill slowly, so the canvas fills early.
    if (t - lastFlush > flushEvery) {
      lastFlush = t;
      flushEvery = Math.min(2000, flushEvery * 2);
      builder.flushPartial();
    }
  }
  analyzer.push(decoder.decode());
  const analysis = analyzer.finish();
  const f0 = now();
  const summary = builder.finish(analysis.stats.extrusion.netLengthMm);
  const finishMs = now() - f0;
  if (hooks.cancelled()) return { cancelled: true };
  return {
    cancelled: false,
    analysis,
    summary,
    sha256: hash.digestHex(),
    bytes: read,
    timings: { firstChunkMs, totalMs: now() - t0, commentMs, finishMs, hashMs },
  };
}

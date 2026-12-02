import { GcodeAnalyzer } from "@/lib/gcode/analyzer";
import { ToolpathBuilder } from "./builder";
import type { GeometryBudget, LayerInfo, SegmentChunk } from "./types";

export { ToolpathBuilder } from "./builder";
export * from "./features";
export type * from "./types";

export const DEFAULT_BUDGET: GeometryBudget = { extrude: 4_000_000, travel: 2_000_000, chunk: 65_536 };

/**
 * One streaming pass producing both the accounting analysis and the toolpath geometry
 * (tests, benchmarks). The worker does the same thing over a File stream.
 */
export function analyzeWithToolpath(text: string, budget: GeometryBudget = DEFAULT_BUDGET, chunkSize = 64 * 1024) {
  const chunks: SegmentChunk[] = [];
  let layers: LayerInfo[] = [];
  const builder = new ToolpathBuilder({
    budget,
    fileBytes: text.length,
    onChunk: (c) => chunks.push(c),
    onLayers: (from, ls) => {
      layers = layers.slice(0, from).concat(ls);
    },
  });
  const analyzer = new GcodeAnalyzer({ observer: builder });
  for (let i = 0; i < text.length; i += chunkSize) {
    builder.progress(Math.min(text.length, i + chunkSize));
    analyzer.push(text.slice(i, i + chunkSize));
  }
  const analysis = analyzer.finish();
  const summary = builder.finish(analysis.stats.extrusion.netLengthMm);
  return { analysis, summary, chunks, layers };
}

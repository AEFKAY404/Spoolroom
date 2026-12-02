/**
 * Slicer proof of concept (docs/SLICER_ENGINE_EVALUATION.md): runs experimental G-code through
 * Spoolroom's own streaming job — the analyzer plus the Studio toolpath builder, exactly as the
 * Studio worker does. Not part of the app.
 *
 *   node --import tsx scripts/poc/slicer/analyze.ts <file.gcode>
 */
import { readFileSync } from "node:fs";
import { estimateMassMg, toStoredAnalysis } from "@/lib/gcode/estimate";
import { DEFAULT_BUDGET } from "@/lib/toolpath";
import { runToolpathJob } from "@/lib/toolpath/job";

async function main() {
  const file = process.argv[2];
  const bytes = new Uint8Array(readFileSync(file));
  let sent = false;
  let chunks = 0;
  const r = await runToolpathJob(
    { size: bytes.length, read: async () => (sent ? null : ((sent = true), bytes)), cancel: async () => {} },
    { budget: DEFAULT_BUDGET },
    { onChunk: () => void chunks++, onLayers: () => {}, onProgress: () => {}, cancelled: () => false },
  );
  if (r.cancelled) throw new Error("cancelled");
  const a = r.analysis;
  const s = r.summary;
  const stored = toStoredAnalysis(a);
  const mass = estimateMassMg(stored, 1.75, 1.24); // PLA, for the report only
  console.log(JSON.stringify({
    analyzer: {
      slicer: a.slicer, slicerName: a.slicerName, slicerVersion: a.slicerVersion, method: a.method, confidence: a.confidence,
      filamentLengthMm: a.filamentLengthMm, lengthSource: a.lengthSource, extrusionLengthMm: a.extrusionLengthMm, durationS: a.durationS,
      layerHeightMm: a.layerHeightMm, layerCount: a.layerCount, nozzleTempC: a.nozzleTempC, bedTempC: a.bedTempC, nozzleDiameterMm: a.nozzleDiameterMm,
      infillPercent: a.infillPercent, dimensionsMm: a.dimensionsMm, requiresReview: a.requiresReview, warnings: a.warnings,
      lines: a.stats.lines, malformedLines: a.stats.malformedLines, massEstimate: mass,
    },
    toolpath: { layers: s.layers, extrudeSegments: s.extrudeSegments, travelSegments: s.travelSegments, chunks, warnings: s.warnings, bounds: (s as unknown as { bounds?: unknown }).bounds ?? null },
    ms: Math.round(r.timings.totalMs),
  }, null, 2));
}
main();

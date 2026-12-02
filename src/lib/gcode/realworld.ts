import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { analyzeText } from "./analyzer";
import type { GcodeAnalysis } from "./types";
import { massFromLength } from "./units";

/** Sidecar JSON describing a real-world fixture (see tests/fixtures/gcode/real/README.md). */
export interface FixtureMeta {
  provenance: "user-export" | "real-slicer-ci";
  provenanceNote?: string;
  slicer: string;
  slicerVersion?: string;
  printer: string;
  material: string;
  diameterMm: number;
  densityGcm3: number;
  features?: string[];
  /** Values read off the slicer's own UI by the person exporting (optional). */
  observed?: { weightG?: number; lengthM?: number; durationS?: number };
  notes?: string;
}

export interface FixtureResult {
  file: string;
  meta: FixtureMeta;
  analysis: GcodeAnalysis;
  parseMs: number;
  slicerWeightG?: number;
  slicerLengthMm?: number;
  weightFromSlicerLengthG?: number;
  extrusionLengthMm?: number;
  weightFromExtrusionG?: number;
  extrusionVsSlicerLengthPct?: number;
  recalcVsSlicerWeightPct?: number;
  extrusionVsSlicerWeightPct?: number;
  observedWeightDeltaPct?: number;
}

const pct = (a: number | undefined, b: number | undefined) => (a === undefined || b === undefined || b === 0 ? undefined : ((a - b) / b) * 100);

export function findFixtures(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...findFixtures(p));
    else if (/\.(gcode|gco|gc)(\.gz)?$/i.test(name)) out.push(p);
  }
  return out.sort();
}

export function validateFixture(path: string): FixtureResult {
  const metaPath = path.replace(/\.(gcode|gco|gc)(\.gz)?$/i, ".json");
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as FixtureMeta;
  const raw = readFileSync(path);
  const text = (path.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8");
  const t0 = performance.now();
  const analysis = analyzeText(text, 1 << 20);
  const parseMs = performance.now() - t0;
  const slicerLength = analysis.lengthSource === "metadata" ? analysis.filamentLengthMm : undefined;
  const r: FixtureResult = {
    file: basename(path),
    meta,
    analysis,
    parseMs,
    slicerWeightG: analysis.reportedMassG,
    slicerLengthMm: slicerLength,
    extrusionLengthMm: analysis.extrusionLengthMm,
  };
  if (slicerLength) r.weightFromSlicerLengthG = massFromLength(slicerLength, meta.diameterMm, meta.densityGcm3);
  if (analysis.extrusionLengthMm) r.weightFromExtrusionG = massFromLength(analysis.extrusionLengthMm, meta.diameterMm, meta.densityGcm3);
  r.extrusionVsSlicerLengthPct = pct(r.extrusionLengthMm, r.slicerLengthMm);
  r.recalcVsSlicerWeightPct = pct(r.weightFromSlicerLengthG, r.slicerWeightG);
  r.extrusionVsSlicerWeightPct = pct(r.weightFromExtrusionG, r.slicerWeightG);
  r.observedWeightDeltaPct = pct(r.slicerWeightG ?? r.weightFromSlicerLengthG, meta.observed?.weightG);
  return r;
}

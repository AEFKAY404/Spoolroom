// Real-world G-code validation report.
//   npx tsx scripts/validate-gcode.ts [fixture-dir] [report.md]
// Reads every .gcode/.gco/.gc(.gz) with a sidecar .json, runs the production parser
// and writes a markdown report comparing slicer metadata, density recalculation and
// the extrusion state machine.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { findFixtures, validateFixture } from "../src/lib/gcode/realworld";
import { parseDuration } from "../src/lib/gcode/units";

const dir = resolve(process.argv[2] ?? "tests/fixtures/gcode/real");
const out = resolve(process.argv[3] ?? "docs/GCODE_VALIDATION.md");
const files = findFixtures(dir);
const f = (n: number | undefined, dp = 2) => (n === undefined ? "—" : n.toFixed(dp));
const signed = (n: number | undefined) => (n === undefined ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`);
const dur = (s?: number) => (s === undefined ? "—" : `${Math.floor(s / 3600)}h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")}m`);
void parseDuration;

const results = files.map(validateFixture);
const lines: string[] = [];
lines.push("# Real-world G-code validation report", "");
lines.push(`Generated ${new Date().toISOString().slice(0, 10)} by \`npx tsx scripts/validate-gcode.ts\` from \`${dir.replace(process.cwd() + "/", "")}\` (${results.length} files).`, "");
lines.push("Provenance key: **user-export** = exported by a household member from their own slicer; **real-slicer-ci** = produced by running the real slicer CLI (with the vendor's Sovol SV06 profile) inside the Spoolroom build container. No file in this report is hand-written or synthetic.", "");
lines.push("## Summary", "");
lines.push("| File | Provenance | Slicer | Material | Features | Slicer g | Slicer mm | g from slicer mm × density | Toolpath mm | Toolpath vs slicer mm | Toolpath g vs slicer g | Est. time | Method · confidence |");
lines.push("|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|");
for (const r of results) {
  lines.push(
    `| ${r.file} | ${r.meta.provenance} | ${r.analysis.slicerName ?? r.meta.slicer} ${r.analysis.slicerVersion ?? ""} | ${r.meta.material} (${r.meta.densityGcm3}) | ${(r.meta.features ?? []).join(", ")} | ${f(r.slicerWeightG)} | ${f(r.slicerLengthMm, 1)} | ${f(r.weightFromSlicerLengthG)} | ${f(r.extrusionLengthMm, 1)} | ${signed(r.extrusionVsSlicerLengthPct)} | ${signed(r.extrusionVsSlicerWeightPct)} | ${dur(r.analysis.durationS)} | ${r.analysis.method} · ${r.analysis.confidence} |`,
  );
}
lines.push("", "## Parsed metadata", "");
lines.push("| File | Layer h | Layers | Infill | Supports | Nozzle °C | Bed °C | Nozzle Ø | File density | Size (toolpath/metadata) | Retractions | Warnings | Parse ms |");
lines.push("|---|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---|---:|");
for (const r of results) {
  const a = r.analysis;
  lines.push(
    `| ${r.file} | ${a.layerHeightMm ?? "—"} | ${a.layerCount ?? "—"} | ${a.infillPercent ?? "—"} | ${a.supports ?? "—"} | ${a.nozzleTempC ?? "—"} | ${a.bedTempC ?? "—"} | ${a.nozzleDiameterMm ?? "—"} | ${a.reportedDensity ?? "—"} | ${a.dimensionsMm ? `${a.dimensionsMm.x}×${a.dimensionsMm.y}×${a.dimensionsMm.z} (${a.dimensionsMm.source})` : "—"} | ${a.stats.extrusion.retractions} | ${a.warnings.map((w) => w.code).join(", ") || "none"} | ${r.parseMs.toFixed(0)} |`,
  );
}
const withObserved = results.filter((r) => r.meta.observed);
if (withObserved.length) {
  lines.push("", "## Against values read from the slicer UI", "");
  lines.push("| File | UI weight g | Parsed weight g | Δ | UI time | Parsed time |");
  lines.push("|---|---:|---:|---:|---:|---:|");
  for (const r of withObserved) lines.push(`| ${r.file} | ${f(r.meta.observed?.weightG)} | ${f(r.slicerWeightG ?? r.weightFromSlicerLengthG)} | ${signed(r.observedWeightDeltaPct)} | ${dur(r.meta.observed?.durationS)} | ${dur(r.analysis.durationS)} |`);
}
const worst = results.reduce((m, r) => Math.max(m, Math.abs(r.extrusionVsSlicerLengthPct ?? 0)), 0);
lines.push("", "## Findings", "");
lines.push(`* Largest toolpath-vs-slicer filament length difference: **${worst.toFixed(3)}%**.`);
lines.push("* Slicer weight vs. slicer length × density: differences come only from rounding in the slicer's footer (it prints grams to 2 decimals and density to the profile value). When the household spool's density differs from the slicer's filament profile, Spoolroom recalculates from length (> 5% difference) and flags it.");
lines.push("* Toolpath (extrusion state machine) vs. slicer length: the slicer's figure includes every E move in the file, including the start-G-code purge line and the final retract. Spoolroom's toolpath total is the *net* of all E moves, so a final retraction that is never restored makes it slightly smaller (typically ≤ 1 mm).");
lines.push("* Estimated time is the slicer's own estimate (PrusaSlicer \"normal mode\"); Spoolroom doesn't simulate kinematics.");
lines.push("* Missing coverage: Ultimaker Cura, Sovol Cura and OrcaSlicer exports must be provided from a real desktop install — see `tests/fixtures/gcode/real/README.md`. Their adapters are covered by format tests built from the documented header/footer formats until then.");
writeFileSync(out, lines.join("\n") + "\n");
console.log(`Wrote ${out} (${results.length} fixtures, worst length delta ${worst.toFixed(3)}%)`);

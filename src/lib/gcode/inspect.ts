/**
 * Universal G-code Inspector (v2.4): what an imported G-code says about itself and what its
 * moves show, each value labelled by where it comes from — never a confidence percentage.
 *
 * - embedded: written in the file by the slicer (its own numbers and settings);
 * - derived: read from the commands themselves by Spoolroom's parser;
 * - estimate: calculated (e.g. print time from moves and accelerations);
 * - missing: not in the file and not derivable.
 *
 * Imported files are inspected only. Their checks are split into generic structure checks and
 * the checks that need a printer profile (only run when the person picks the printer).
 */
import { MetadataCollector, readMetadata } from "./metadata";
import type { GcodeAnalysis, SlicerMetadata } from "./types";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import { FEATURES } from "@/lib/toolpath/features";
import type { GcodeCheck } from "@/lib/slicing/gcode-validate";

export type Evidence = "embedded" | "derived" | "estimate" | "missing";
export const EVIDENCE_LABEL: Record<Evidence, string> = { embedded: "In the file", derived: "Read from the moves", estimate: "Estimate", missing: "Not in the file" };

export interface InspectFact { key: string; label: string; value: string; evidence: Evidence; note?: string }

export interface FileInspection {
  slicer: { name: string; version?: string } | null;
  facts: InspectFact[];
  /** Number of settings embedded by the slicer (its configuration block). */
  embeddedSettings: number;
  /** Notable embedded settings (printer, process and filament profile names, flavour…). */
  profile: { printer?: string; process?: string; filament?: string; flavor?: string };
}

/** Collects the file's comments as the analyzer does, to tell embedded values from derived ones. */
export function readEmbedded(text: string): { meta: SlicerMetadata; kv: MetadataCollector } {
  const c = new MetadataCollector();
  let i = 0;
  while (i < text.length) {
    let j = text.indexOf("\n", i);
    if (j < 0) j = text.length;
    const semi = text.indexOf(";", i);
    if (semi >= 0 && semi < j) c.add(text.slice(semi + 1, j).replace(/\r$/, ""));
    i = j + 1;
  }
  return { meta: readMetadata(c), kv: c };
}

const time = (s: number) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
const mm = (v: number, dp = 2) => `${v.toFixed(dp)} mm`;

/** First temperature commands (what the file actually asks for). */
function commandedTemps(text: string): { nozzle?: number; bed?: number } {
  const n = /^M10[49] [^\n;]*S(\d+(?:\.\d+)?)/m.exec(text), b = /^M1(?:40|90) [^\n;]*S(\d+(?:\.\d+)?)/m.exec(text);
  const nv = n ? Number(n[1]) : undefined, bv = b ? Number(b[1]) : undefined;
  return { nozzle: nv && nv > 0 ? nv : undefined, bed: bv && bv > 0 ? bv : undefined };
}

export function inspectFile(text: string, analysis: GcodeAnalysis, summary: ToolpathSummary | null): FileInspection {
  const { meta, kv } = readEmbedded(text);
  const facts: InspectFact[] = [];
  const add = (key: string, label: string, value: string | null | undefined, evidence: Evidence, note?: string) =>
    facts.push({ key, label, value: value ?? "—", evidence: value === null || value === undefined ? "missing" : evidence, ...(note ? { note } : {}) });
  const slicer = meta.slicer !== "unknown" || meta.slicerName ? { name: meta.slicerName ?? meta.slicer, version: meta.slicerVersion } : null;
  add("slicer", "Made with", slicer ? `${slicer.name}${slicer.version ? ` ${slicer.version}` : ""}` : null, "embedded");
  const profile = {
    printer: kv.get("printer_settings_id", "printer_model", "target_machine.name", "machine_name") ?? kv.curaSetting("machine_name") ?? undefined,
    process: kv.get("print_settings_id", "process_settings_id") ?? undefined,
    filament: kv.get("filament_settings_id") ?? undefined,
    flavor: meta.flavor ?? kv.get("flavor", "gcode_flavor") ?? undefined,
  };
  add("printer", "Printer profile", profile.printer?.replace(/^"|"$/g, ""), "embedded", "Says what the file was made for; it isn't proof that it suits your printer.");
  add("material", "Material", meta.material ?? (profile.filament ? profile.filament.replace(/^"|"$/g, "") : undefined), "embedded");

  // Layers.
  if (meta.layerHeightMm) add("layer-height", "Layer height", mm(meta.layerHeightMm), "embedded");
  else add("layer-height", "Layer height", analysis.layerHeightMm ? mm(analysis.layerHeightMm) : null, "derived");
  if (meta.layerCount) add("layers", "Layers", String(meta.layerCount), "embedded");
  else add("layers", "Layers", summary?.layers ? String(summary.layers) : analysis.layerCount ? String(analysis.layerCount) : null, "derived");

  // Time and filament: the slicer's own numbers when present, else Spoolroom's from the moves.
  if (meta.durationS) add("time", "Print time", time(meta.durationS), "embedded", "The slicer's estimate.");
  else add("time", "Print time", summary?.timeS ? time(summary.timeS) : null, "estimate", "Spoolroom's estimate from the moves; firmware and acceleration change the real time.");
  if (meta.filamentMassG) add("filament", "Filament", `${meta.filamentMassG.toFixed(1)} g${meta.filamentLengthMm ? ` · ${(meta.filamentLengthMm / 1000).toFixed(2)} m` : ""}`, "embedded", "The slicer's figure.");
  else if (meta.filamentLengthMm) add("filament", "Filament", `${(meta.filamentLengthMm / 1000).toFixed(2)} m`, "embedded", "The slicer's figure.");
  else add("filament", "Filament", analysis.extrusionLengthMm ? `${(analysis.extrusionLengthMm / 1000).toFixed(2)} m` : null, "derived", "Summed from the extrusion commands.");

  // Temperatures: the settings embedded, and what the commands actually ask for.
  const cmd = commandedTemps(text);
  if (meta.nozzleTempC) add("nozzle", "Nozzle temperature", `${meta.nozzleTempC} °C`, "embedded");
  else add("nozzle", "Nozzle temperature", cmd.nozzle ? `${cmd.nozzle} °C` : null, "derived", cmd.nozzle ? "First temperature command in the file." : "No temperature command: the printer's start macro may set it.");
  if (meta.bedTempC) add("bed", "Bed temperature", `${meta.bedTempC} °C`, "embedded");
  else add("bed", "Bed temperature", cmd.bed ? `${cmd.bed} °C` : null, "derived");
  add("nozzle-d", "Nozzle", meta.nozzleDiameterMm ? mm(meta.nozzleDiameterMm, 2) : null, "embedded");

  // From the moves.
  if (summary) {
    add("speeds", "Commanded speeds", `${Math.round(summary.speed.p05)}–${Math.round(summary.speed.p95)} mm/s`, "derived", "Feed rates in the file (5th–95th percentile); acceleration limits the real speed.");
    const b = summary.bounds.model;
    add("size", "Printed size", b ? `${(b.maxX - b.minX).toFixed(1)} × ${(b.maxY - b.minY).toFixed(1)} × ${(b.maxZ - Math.max(0, b.minZ)).toFixed(1)} mm` : null, "derived");
    add("position", "Position on the bed", b ? `X ${b.minX.toFixed(0)}–${b.maxX.toFixed(0)}, Y ${b.minY.toFixed(0)}–${b.maxY.toFixed(0)}` : null, "derived");
    const feats = FEATURES.filter((f) => f.id > 0 && summary.featureMm[f.id] > 0).map((f) => f.label);
    add("features", "Feature labels", feats.length ? feats.join(", ") : null, "embedded", feats.length ? "From the slicer's ;TYPE: comments." : "The file doesn't label features; Preview can't colour them.");
  }
  add("extrusion", "Extrusion mode", meta.relativeE === undefined ? null : meta.relativeE ? "Relative (M83)" : "Absolute (M82)", "embedded");
  if (analysis.toolCount > 1) add("tools", "Tools", `${analysis.toolCount} extruders/filaments`, "derived");
  return { slicer, facts, embeddedSettings: kv.kv.size, profile };
}

/** Checks that only look at the file's structure (any printer). */
export const GENERIC_CHECKS = new Set(["integrity", "numbers", "layers", "layer-gaps", "filament", "end", "homing", "heating", "bed"]);

/**
 * Splits validator checks for an imported file. Without a chosen printer, only the generic ones
 * apply, and "missing" start-up steps are unknown rather than failures (a printer macro may do them).
 */
export function splitChecks(checks: GcodeCheck[], printerChosen: boolean): { generic: GcodeCheck[]; printer: GcodeCheck[] } {
  const generic = checks.filter((c) => GENERIC_CHECKS.has(c.id) && c.id !== "temps-settings").map((c) => (
    !printerChosen && (c.id === "homing" || c.id === "heating" || c.id === "bed") && c.status !== "pass"
      ? { ...c, status: "warn" as const, detail: `${c.detail} The printer's start macro may do this; Spoolroom can't see it.` }
      : c
  ));
  const printer = printerChosen ? checks.filter((c) => !GENERIC_CHECKS.has(c.id) && c.id !== "temps-settings" && c.id !== "calibration") : [];
  return { generic, printer };
}

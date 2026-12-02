import { ExtrusionEngine, type MoveObserver } from "./extrusion";

/** Receives every interpreted move plus every full-line comment (layer/feature markers). */
export interface AnalyzerObserver extends MoveObserver {
  comment(text: string): void;
}
import { MetadataCollector, readMetadata } from "./metadata";
import {
  type AnalysisMethod,
  type AnalysisWarning,
  type Confidence,
  type GcodeAnalysis,
  PARSER_VERSION,
  type Thumbnail,
} from "./types";
import { massFromLength } from "./units";

const MAX_LINE = 16 * 1024;
const MAX_THUMB_B64 = 768 * 1024;

const lower = (c: Confidence): Confidence => (c === "high" ? "medium" : c === "medium" ? "low" : c);

/**
 * Streaming G-code analyzer. Feed text chunks with `push()` (any chunk size; lines
 * may span chunks) and call `finish()` once. Never executes anything: G-code is
 * treated as untrusted text and only interpreted for bookkeeping.
 */
export class GcodeAnalyzer {
  private carry = "";
  private lines = 0;
  private bytes = 0;
  private comments = 0;
  private longLines = 0;
  private commands = 0;
  private binary = false;
  private first = true;
  private readonly meta = new MetadataCollector();
  private engine: ExtrusionEngine;
  private flavorLocked = false;
  private thumb: { w: number; h: number; format: Thumbnail["format"]; data: string[]; size: number } | null = null;
  private bestThumb: Thumbnail | undefined;
  private layersStarted = false;
  private excludedFeature = false;

  private readonly observer: AnalyzerObserver | null;

  /** `observer` is only used by Studio's geometry pass; accounting-only analysis omits it. */
  constructor(opts: { observer?: AnalyzerObserver } = {}) {
    this.observer = opts.observer ?? null;
    this.engine = new ExtrusionEngine();
    this.engine.observer = this.observer;
  }

  push(chunk: string) {
    if (this.binary) return;
    if (this.first) {
      this.first = false;
      if (chunk.startsWith("GCDE") || /\u0000/.test(chunk.slice(0, 4096))) {
        this.binary = true;
        return;
      }
    }
    this.bytes += chunk.length;
    let text = this.carry + chunk;
    let start = 0;
    let nl: number;
    while ((nl = text.indexOf("\n", start)) !== -1) {
      this.handle(text.slice(start, nl));
      start = nl + 1;
    }
    text = text.slice(start);
    if (text.length > MAX_LINE) {
      this.longLines++;
      this.carry = "";
    } else {
      this.carry = text;
    }
  }

  private handle(raw: string) {
    this.lines++;
    if (raw.length > MAX_LINE) {
      this.longLines++;
      return;
    }
    const line = raw.trim();
    if (line === "") return;

    if (line.charCodeAt(0) === 59 /* ; */) {
      this.comments++;
      this.comment(line.slice(1));
      return;
    }
    let code = line;
    const semi = code.indexOf(";");
    if (semi >= 0) code = code.slice(0, semi);
    if (code.indexOf("(") >= 0) code = code.replace(/\([^)]*\)/g, "");
    if (!code.trim()) return;

    if (!this.flavorLocked) {
      // Cura emits ";FLAVOR:" before any command; lock the firmware semantics at the first command.
      this.flavorLocked = true;
      const flavor = this.meta.get("flavor", "gcode_flavor");
      if (flavor && /klipper/i.test(flavor)) {
        this.engine = new ExtrusionEngine({ flavor });
        this.engine.observer = this.observer;
      }
    }
    if (this.engine.line(code)) this.commands++;
  }

  private comment(text: string) {
    const t = text.trim();
    if (this.observer && !this.thumb) this.observer.comment(t);
    if (this.thumb) {
      if (/^thumbnail(_\w+)? end/i.test(t)) {
        const data = this.thumb.data.join("");
        if (this.thumb.format !== "qoi" && (!this.bestThumb || this.thumb.w * this.thumb.h > this.bestThumb.width * this.bestThumb.height)) {
          if (/^[A-Za-z0-9+/=]+$/.test(data)) {
            this.bestThumb = { width: this.thumb.w, height: this.thumb.h, format: this.thumb.format, base64: data };
          }
        }
        this.thumb = null;
      } else if (this.thumb.size < MAX_THUMB_B64) {
        this.thumb.data.push(t);
        this.thumb.size += t.length;
      }
      return;
    }
    const tb = /^thumbnail(?:_(PNG|JPG|QOI))? begin\s+(\d+)\s*x\s*(\d+)/i.exec(t);
    if (tb) {
      const fmt = (tb[1] ?? "PNG").toLowerCase() as Thumbnail["format"];
      this.thumb = { w: Number(tb[2]), h: Number(tb[3]), format: fmt, data: [], size: 0 };
      return;
    }
    if (/^(LAYER_CHANGE|LAYER:\s*-?\d+|layer num\/total_layer_count)/i.test(t)) {
      this.engine.stats.layerMarkers++;
      this.layersStarted = true;
      this.engine.setPartTracking(!this.excludedFeature);
    }
    // Feature types (Prusa/Orca ";TYPE:Skirt/Brim", Cura ";TYPE:SKIRT") — exclude non-part extrusion from the size.
    const type = /^TYPE:\s*(.+)$/i.exec(t);
    if (type) {
      this.excludedFeature = /skirt|brim|support|purge|wipe|prime|raft/i.test(type[1]);
      this.engine.setPartTracking(this.layersStarted && !this.excludedFeature);
    }
    this.meta.add(text);
  }

  finish(): GcodeAnalysis {
    if (this.carry) {
      this.handle(this.carry);
      this.carry = "";
    }
    const warnings: AnalysisWarning[] = [];
    const warn = (code: AnalysisWarning["code"], severity: AnalysisWarning["severity"], message: string) =>
      warnings.push({ code, severity, message });

    const stats = this.engine.finish();
    const meta = readMetadata(this.meta);
    const malformed = this.engine.malformed;

    const base = {
      parserVersion: PARSER_VERSION,
      slicer: meta.slicer,
      slicerName: meta.slicerName,
      slicerVersion: meta.slicerVersion,
      stats: { lines: this.lines, bytes: this.bytes, commentLines: this.comments, malformedLines: malformed, extrusion: stats },
    };

    if (this.binary) {
      warn("binary_file", "error", "This looks like a binary file (for example Prusa .bgcode). Export plain-text G-code instead.");
      return { ...base, method: "none", confidence: "none", toolCount: 0, requiresReview: true, warnings };
    }
    if (this.commands === 0 && this.meta.kv.size === 0) {
      warn("not_gcode", "error", "No G-code commands were found in this file.");
      return { ...base, method: "none", confidence: "none", toolCount: 0, requiresReview: true, warnings };
    }

    // --- extrusion-derived values ------------------------------------------------
    const extrusionLength = this.engine.equivalentLengthMm();
    const volumetricNoDiameter = stats.netVolumeMm3 !== 0 && !stats.volumetricDiameterMm;
    const extrusionVolume = volumetricNoDiameter ? stats.netVolumeMm3 : undefined;

    // --- multi-material detection ------------------------------------------------
    const perToolLen = (meta.perToolLengthMm ?? []).filter((v) => v > 0).length;
    const perToolMass = (meta.perToolMassG ?? []).filter((v) => v > 0).length;
    const toolCount = Math.max(stats.toolsUsed.length, perToolLen, perToolMass, 1);
    const multiTool = toolCount > 1;
    if (multiTool) {
      warn("multi_tool", "error", `Filament is extruded from ${toolCount} tools/filaments. Multi-material prints need a manual weight per spool.`);
    }
    if (stats.filamentChanges > 0) {
      warn("filament_change", "error", `M600 filament change used ${stats.filamentChanges}×; filament may come from more than one spool.`);
    }
    if (meta.wipeTower && multiTool) warn("wipe_tower", "info", "A wipe/prime tower adds purge filament.");

    // --- method & confidence ------------------------------------------------------
    let method: AnalysisMethod = "none";
    let confidence: Confidence = "none";
    if (meta.filamentMassG && meta.filamentMassG > 0) {
      method = "metadata_mass";
      confidence = "high";
    } else if (meta.filamentLengthMm && meta.filamentLengthMm > 0) {
      method = "metadata_length";
      confidence = "high";
    } else if (meta.filamentVolumeMm3 && meta.filamentVolumeMm3 > 0) {
      method = "metadata_volume";
      confidence = "high";
    } else if (extrusionLength > 0 || (extrusionVolume ?? 0) > 0) {
      method = "extrusion";
      confidence = "medium";
    }

    if (extrusionLength < 0 || (extrusionVolume ?? 0) < 0) {
      warn("negative_net_extrusion", "error", "Net extrusion is negative — the extrusion mode could not be interpreted reliably.");
      if (method === "extrusion") {
        method = "none";
        confidence = "none";
      }
    } else if (extrusionLength === 0 && !extrusionVolume && method !== "none") {
      warn("no_extrusion", "warning", "No extrusion moves were found; relying on slicer metadata only.");
    } else if (method === "none") {
      warn("no_extrusion", "error", "No filament usage could be determined from metadata or extrusion moves.");
    }

    if (stats.netVolumeMm3 !== 0) {
      warn(
        "volumetric_extrusion",
        volumetricNoDiameter ? "warning" : "info",
        volumetricNoDiameter
          ? "Volumetric extrusion without a declared diameter; usage is reported as volume."
          : `Volumetric extrusion (M200 D${stats.volumetricDiameterMm}) converted to filament length.`,
      );
      if (method === "extrusion") confidence = lower(confidence);
    }
    if (stats.firmwareRetracts !== stats.firmwareUnretracts) {
      warn("firmware_retraction_unbalanced", "warning",
        `Firmware retraction is unbalanced (${stats.firmwareRetracts} G10 vs ${stats.firmwareUnretracts} G11); retraction length is not in the file.`);
      if (method === "extrusion") confidence = "low";
    } else if (stats.firmwareRetracts > 0) {
      warn("firmware_retraction", "info", "Firmware retraction (G10/G11) is balanced and does not change net usage.");
    }
    if (stats.flowOverride) {
      warn("flow_override", "info", "M221 flow overrides were applied to the extrusion total.");
    }
    if (stats.ambiguousG90) {
      warn("ambiguous_g90_after_m83", "warning",
        "G90 after M83 switches extrusion to absolute on Marlin but not on Klipper; Marlin semantics were used.");
      if (method === "extrusion") confidence = "low";
    }
    const commandLines = Math.max(1, this.commands + malformed);
    if (malformed > 5 && malformed / commandLines > 0.005) {
      warn("malformed_lines", "warning", `${malformed} lines could not be parsed and were ignored.`);
      confidence = lower(confidence);
    } else if (malformed > 0) {
      warn("malformed_lines", "info", `${malformed} unrecognised line(s) ignored.`);
    }
    if (this.longLines > 0) warn("long_lines", "info", `${this.longLines} oversized line(s) skipped.`);

    // Cross-check metadata against the toolpath when both exist.
    const metaLen = meta.filamentLengthMm;
    if (metaLen && metaLen > 0 && extrusionLength > 0) {
      const diff = Math.abs(metaLen - extrusionLength) / metaLen;
      if (diff > 0.1) {
        warn("metadata_extrusion_mismatch", "warning",
          `Slicer reports ${metaLen.toFixed(0)} mm but the toolpath extrudes ${extrusionLength.toFixed(0)} mm.`);
        confidence = lower(confidence);
      }
    }
    if (meta.filamentMassG && metaLen && meta.filamentDensity && meta.filamentDiameterMm) {
      const implied = massFromLength(metaLen, meta.filamentDiameterMm, meta.filamentDensity);
      if (Math.abs(implied - meta.filamentMassG) / meta.filamentMassG > 0.05) {
        warn("metadata_mass_density_mismatch", "info",
          `Reported ${meta.filamentMassG} g does not match ${implied.toFixed(1)} g implied by the slicer's own length and density.`);
      }
    }

    const requiresReview =
      multiTool || stats.filamentChanges > 0 || method === "none" || warnings.some((w) => w.code === "negative_net_extrusion");
    if (requiresReview && confidence !== "none") confidence = "low";

    const bestLength = metaLen && metaLen > 0 ? metaLen : extrusionLength > 0 ? extrusionLength : undefined;
    const part = this.engine.partBounds;
    const dims = meta.dimensionsMm
      ? { ...meta.dimensionsMm, source: "metadata" as const }
      : part
        ? { x: round(part.maxX - part.minX, 2), y: round(part.maxY - part.minY, 2), z: round(part.maxZ, 2), source: "toolpath" as const }
        : stats.bounds && stats.maxZ !== undefined
        ? {
            x: round(stats.bounds.maxX - stats.bounds.minX, 2),
            y: round(stats.bounds.maxY - stats.bounds.minY, 2),
            z: round(stats.maxZ, 2),
            source: "toolpath" as const,
          }
        : undefined;

    return {
      ...base,
      method,
      confidence,
      filamentLengthMm: bestLength !== undefined ? round(bestLength, 3) : undefined,
      lengthSource: bestLength === undefined ? undefined : metaLen && metaLen > 0 ? "metadata" : "extrusion",
      filamentVolumeMm3: meta.filamentVolumeMm3 ?? (extrusionVolume && extrusionVolume > 0 ? round(extrusionVolume, 3) : undefined),
      extrusionLengthMm: extrusionLength > 0 ? round(extrusionLength, 3) : undefined,
      reportedMassG: meta.filamentMassG,
      reportedDiameterMm: meta.filamentDiameterMm,
      reportedDensity: meta.filamentDensity,
      durationS: meta.durationS,
      material: meta.material,
      layerHeightMm: meta.layerHeightMm,
      layerCount: meta.layerCount ?? (stats.layerMarkers > 0 ? stats.layerMarkers : undefined),
      nozzleTempC: meta.nozzleTempC ?? stats.firstNozzleTempC,
      bedTempC: meta.bedTempC ?? stats.firstBedTempC,
      nozzleDiameterMm: meta.nozzleDiameterMm,
      infillPercent: meta.infillPercent,
      supports: meta.supports,
      dimensionsMm: dims,
      toolCount,
      requiresReview,
      warnings,
      thumbnail: this.bestThumb,
    };
  }
}

function round(n: number, dp: number) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** Convenience for whole strings (tests, server). */
export function analyzeText(text: string, chunkSize = 64 * 1024): GcodeAnalysis {
  const a = new GcodeAnalyzer();
  for (let i = 0; i < text.length; i += chunkSize) a.push(text.slice(i, i + chunkSize));
  return a.finish();
}

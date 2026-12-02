import type { ExtrusionStats } from "./types";
import { filamentArea } from "./units";

/**
 * Optional listener for every interpreted move, used by the Studio geometry pipeline so
 * that visualisation and accounting share one interpretation of the file. Positional
 * arguments (no per-move allocation): start, end, filament delta, feed rate, arc data.
 *
 * - `e`: filament delta for this move in mm of filament (after flow overrides). When the
 *   file is volumetric without a known diameter it's mm³ and `eVolume` is true.
 * - `f`: last commanded feed rate in mm/min (0 if none was ever given).
 * - `arc`: 0 straight, 2 clockwise (G2), 3 counter-clockwise (G3), 5 Bézier (G5, not
 *   interpolated — reported so it isn't drawn as a straight line); `i`/`j` centre offsets,
 *   `r` radius form (NaN if absent); `plane` 17/18/19 (only 17 = XY is interpolated).
 */
export interface MoveObserver {
  move(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    e: number, eVolume: boolean, f: number, rapid: boolean,
    arc: 0 | 2 | 3 | 5, i: number, j: number, r: number, plane: number, tool: number,
  ): void;
}

/**
 * Firmware-semantics extrusion engine. Consumes one G-code line at a time
 * (comment already stripped) and tracks net filament pushed through the nozzle.
 *
 * - Absolute (M82) and relative (M83) E, plus G90/G91 interactions.
 *   Marlin: G90/G91 switch E too. Klipper: G91 makes E relative, G90 leaves E alone.
 *   We follow `flavor` and flag the ambiguous "M83 then G90" sequence.
 * - G92 E resets the coordinate without counting filament.
 * - Retractions are negative deltas; the following unretract cancels them, so
 *   retracted-and-restored filament is never double counted (net sum).
 * - G0/G1/G2/G3/G5 moves may carry E.
 * - M200 D>0 switches E to volumetric (mm³); M200 D0 / S0 switches back.
 * - G10/G11 firmware retraction is assumed balanced; imbalance is flagged.
 * - M221 flow overrides scale extrusion and are flagged.
 * - T<n> tool changes and M600 filament changes are tracked for multi-material detection.
 */
export class ExtrusionEngine {
  private absXYZ = true;
  private eRelative = false;
  private sawM83 = false;
  private pendingAmbiguous = false;
  private volumetric = false;
  private volumetricDiameter: number | undefined;
  private flow = 1;
  private e = 0;
  private x = 0;
  private y = 0;
  private z = 0;
  private tool = 0;
  private f = 0;
  private plane = 17;
  /** Set by the Studio worker; null for accounting-only analysis (no overhead). */
  observer: MoveObserver | null = null;
  private toolsWithExtrusion = new Set<number>();
  private readonly klipper: boolean;

  readonly stats: ExtrusionStats = {
    netLengthMm: 0,
    netVolumeMm3: 0,
    retractions: 0,
    extrudingMoves: 0,
    toolsUsed: [],
    toolChanges: 0,
    filamentChanges: 0,
    firmwareRetracts: 0,
    firmwareUnretracts: 0,
    arcMoves: 0,
    g92Resets: 0,
    layerMarkers: 0,
    flowOverride: false,
    ambiguousG90: false,
  };

  malformed = 0;
  /** Bounds of the printed part only (after the first layer marker, excluding skirt/brim/support/purge). */
  partBounds: { minX: number; maxX: number; minY: number; maxY: number; maxZ: number } | undefined;
  private partTracking = false;

  /** The analyzer switches this on/off from layer and feature-type comments. */
  setPartTracking(on: boolean) {
    this.partTracking = on;
  }

  constructor(opts: { flavor?: string } = {}) {
    this.klipper = /klipper/i.test(opts.flavor ?? "");
  }

  /** Processes one line with comments removed. Returns false if the line was malformed. */
  line(code: string): boolean {
    const words = tokenize(code);
    if (words === null) {
      this.malformed++;
      return false;
    }
    if (words.length === 0) return true;
    const [letter, value] = words[0];

    if (letter === "G") {
      switch (value) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 5:
          this.move(words, value === 2 || value === 3, value);
          return true;
        case 17:
        case 18:
        case 19:
          this.plane = value;
          return true;
        case 10:
          this.stats.firmwareRetracts++;
          return true;
        case 11:
          this.stats.firmwareUnretracts++;
          return true;
        case 28:
          // Homing zeroes the homed axes; E is not affected.
          return true;
        case 90:
          this.absXYZ = true;
          if (!this.klipper) {
            // Only ambiguous if E moves follow before the mode is set explicitly again.
            if (this.eRelative && this.sawM83) this.pendingAmbiguous = true;
            this.eRelative = false;
          }
          return true;
        case 91:
          this.absXYZ = false;
          this.eRelative = true;
          this.pendingAmbiguous = false;
          return true;
        case 92:
          for (const [l, v] of words.slice(1)) {
            if (l === "E") {
              this.e = v;
              this.stats.g92Resets++;
            } else if (l === "X") this.x = v;
            else if (l === "Y") this.y = v;
            else if (l === "Z") this.z = v;
          }
          if (words.length === 1) {
            this.e = 0;
            this.stats.g92Resets++;
          }
          return true;
        default:
          return true;
      }
    }
    if (letter === "M") {
      switch (value) {
        case 82:
          this.eRelative = false;
          this.pendingAmbiguous = false;
          return true;
        case 83:
          this.eRelative = true;
          this.sawM83 = true;
          this.pendingAmbiguous = false;
          return true;
        case 200: {
          const d = get(words, "D");
          const s = get(words, "S");
          if (d !== undefined) {
            this.volumetricDiameter = d > 0 ? d : this.volumetricDiameter;
            this.volumetric = d > 0;
          }
          if (s !== undefined) this.volumetric = s > 0 && (this.volumetricDiameter ?? 0) > 0;
          if (this.volumetric) this.stats.volumetricDiameterMm = this.volumetricDiameter;
          return true;
        }
        case 221: {
          const s = get(words, "S");
          if (s !== undefined && s > 0) {
            this.flow = s / 100;
            if (s !== 100) this.stats.flowOverride = true;
          }
          return true;
        }
        case 600:
          this.stats.filamentChanges++;
          return true;
        case 104:
        case 109:
          if (this.stats.firstNozzleTempC === undefined) {
            const t = get(words, "S") ?? get(words, "R");
            if (t !== undefined && t > 0) this.stats.firstNozzleTempC = t;
          }
          return true;
        case 140:
        case 190:
          if (this.stats.firstBedTempC === undefined) {
            const t = get(words, "S") ?? get(words, "R");
            if (t !== undefined && t > 0) this.stats.firstBedTempC = t;
          }
          return true;
        default:
          return true;
      }
    }
    if (letter === "T") {
      if (Number.isInteger(value) && value >= 0 && value < 64 && value !== this.tool) {
        this.tool = value;
        this.stats.toolChanges++;
      }
      return true;
    }
    return true;
  }

  private move(words: [string, number][], arc: boolean, g: number) {
    let nx = this.x;
    let ny = this.y;
    let nz = this.z;
    let eWord: number | undefined;
    let ai = 0;
    let aj = 0;
    let ar = Number.NaN;
    for (let i = 1; i < words.length; i++) {
      const [l, v] = words[i];
      if (l === "X") nx = this.absXYZ ? v : this.x + v;
      else if (l === "Y") ny = this.absXYZ ? v : this.y + v;
      else if (l === "Z") nz = this.absXYZ ? v : this.z + v;
      else if (l === "E") eWord = v;
      else if (l === "F") {
        if (v > 0) this.f = v;
      } else if (l === "I") ai = v;
      else if (l === "J") aj = v;
      else if (l === "R") ar = v;
    }
    if (arc) this.stats.arcMoves++;
    let observedDelta = 0;

    if (eWord !== undefined) {
      if (this.pendingAmbiguous && eWord !== 0) this.stats.ambiguousG90 = true;
      const delta = (this.eRelative ? eWord : eWord - this.e) * this.flow;
      observedDelta = delta;
      this.e = this.eRelative ? this.e + eWord : eWord;
      if (delta !== 0) {
        if (this.volumetric) this.stats.netVolumeMm3 += delta;
        else this.stats.netLengthMm += delta;
        if (delta < 0) this.stats.retractions++;
        else {
          this.toolsWithExtrusion.add(this.tool);
          if (nx !== this.x || ny !== this.y || arc) {
            this.stats.extrudingMoves++;
            const b = this.stats.bounds;
            if (!b) this.stats.bounds = { minX: Math.min(this.x, nx), maxX: Math.max(this.x, nx), minY: Math.min(this.y, ny), maxY: Math.max(this.y, ny) };
            else {
              b.minX = Math.min(b.minX, nx, this.x);
              b.maxX = Math.max(b.maxX, nx, this.x);
              b.minY = Math.min(b.minY, ny, this.y);
              b.maxY = Math.max(b.maxY, ny, this.y);
            }
            if (this.stats.maxZ === undefined || nz > this.stats.maxZ) this.stats.maxZ = nz;
            if (this.partTracking) {
              const pb = this.partBounds;
              if (!pb) this.partBounds = { minX: Math.min(this.x, nx), maxX: Math.max(this.x, nx), minY: Math.min(this.y, ny), maxY: Math.max(this.y, ny), maxZ: nz };
              else {
                pb.minX = Math.min(pb.minX, nx, this.x);
                pb.maxX = Math.max(pb.maxX, nx, this.x);
                pb.minY = Math.min(pb.minY, ny, this.y);
                pb.maxY = Math.max(pb.maxY, ny, this.y);
                pb.maxZ = Math.max(pb.maxZ, nz);
              }
            }
          }
        }
      }
    }
    if (this.observer) {
      let e = observedDelta;
      let vol = false;
      if (this.volumetric && e !== 0) {
        if (this.volumetricDiameter) e /= filamentArea(this.volumetricDiameter);
        else vol = true;
      }
      this.observer.move(this.x, this.y, this.z, nx, ny, nz, e, vol, this.f, g === 0,
        arc ? (g as 2 | 3) : g === 5 ? 5 : 0, ai, aj, ar, this.plane, this.tool);
    }
    this.x = nx;
    this.y = ny;
    this.z = nz;
  }

  finish(): ExtrusionStats {
    this.stats.toolsUsed = [...this.toolsWithExtrusion].sort((a, b) => a - b);
    return this.stats;
  }

  /** Net filament length, converting any volumetric extrusion using the M200 diameter. */
  equivalentLengthMm(): number {
    const { netLengthMm, netVolumeMm3, volumetricDiameterMm } = this.stats;
    if (netVolumeMm3 === 0) return netLengthMm;
    if (!volumetricDiameterMm) return netLengthMm;
    return netLengthMm + netVolumeMm3 / filamentArea(volumetricDiameterMm);
  }
}

function get(words: [string, number][], letter: string): number | undefined {
  for (let i = 1; i < words.length; i++) if (words[i][0] === letter) return words[i][1];
  return undefined;
}

/**
 * Splits "G1 X10.5 Y-2 E.123" into [["G",1],["X",10.5],["Y",-2],["E",0.123]].
 * Tolerates missing spaces ("G1X10E1"), lowercase letters and a trailing checksum.
 * Returns null for lines that are not valid G-code words.
 */
export function tokenize(code: string): [string, number][] | null {
  const out: [string, number][] = [];
  let i = 0;
  const n = code.length;
  // Klipper/RepRapFirmware macros and host commands ("PRINT_START BED=60", "EXCLUDE_OBJECT_START NAME=a").
  if (/^\s*[A-Za-z][A-Za-z_]/.test(code)) return [];
  // Strip "N123" line numbers and "*71" checksums.
  const star = code.indexOf("*");
  const end = star >= 0 ? star : n;
  while (i < end) {
    const ch = code.charCodeAt(i);
    if (ch === 32 || ch === 9 || ch === 13) {
      i++;
      continue;
    }
    let letter = code[i];
    const upper = letter.toUpperCase();
    if (upper < "A" || upper > "Z") {
      // M117/M118/M23… take free text; nothing after the M word matters for extrusion.
      return out.length && out[0][0] === "M" ? out.slice(0, 1) : null;
    }
    letter = upper;
    i++;
    const start = i;
    while (i < end) {
      const c = code.charCodeAt(i);
      // digits, '.', '-', '+', 'e' exponents are rare but legal in some generators
      if ((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43) i++;
      else break;
    }
    const raw = code.slice(start, i);
    if (raw === "") {
      // Bare letters are legal parameters (e.g. "G28 X Y", "M84 E").
      if (out.length === 0) return null;
      out.push([letter, 0]);
      continue;
    }
    const v = Number(raw);
    if (!Number.isFinite(v)) return out.length && out[0][0] === "M" ? out.slice(0, 1) : null;
    if (letter === "N" && out.length === 0) continue;
    out.push([letter, v]);
  }
  if (out.length && out[0][0] !== "G" && out[0][0] !== "M" && out[0][0] !== "T") {
    // Klipper macros / host commands (e.g. "PRINT_START", "EXCLUDE_OBJECT_DEFINE") are not G-code words.
    return [];
  }
  return out;
}

/**
 * Spoolroom Preflight (v2.4): one list of what may go wrong with a plate, built from the checks
 * Spoolroom already runs — Prepare's printability observations (mesh analysis, health,
 * orientation metrics, plate placement) and the G-code checks after slicing. Nothing here
 * re-analyses geometry; it classifies, explains and locates.
 *
 * Classes (always shown, never merged into a score):
 * - safety: a mandatory check failed — slicing or downloading is refused until it's fixed;
 * - defect: a confirmed fact about the geometry (holes, inside-out faces…);
 * - risk: a printability risk inferred from geometry or the G-code; the real print may differ;
 * - info: an observation worth knowing;
 * - unknown: something Spoolroom can't determine (e.g. what a printer macro does).
 * Passing every check doesn't mean a print will succeed.
 */
import type { GcodeCheck } from "@/lib/slicing/gcode-validate";
import type { MeshHealth } from "@/lib/mesh/health";
import type { Observation } from "@/lib/mesh/printability";

export type PreflightClass = "safety" | "defect" | "risk" | "info" | "unknown";
export const CLASS_LABEL: Record<PreflightClass, string> = { safety: "Must fix", defect: "Geometry defect", risk: "Risk", info: "Note", unknown: "Can't tell" };
export const CLASS_ORDER: PreflightClass[] = ["safety", "defect", "risk", "unknown", "info"];

type V3 = [number, number, number];
/** Where an item is, in printer coordinates (mm). */
export type PreflightWhere =
  | { kind: "object" }
  | { kind: "segments"; segments: Float32Array; box: { min: V3; max: V3 } }
  | { kind: "points"; points: V3[]; box: { min: V3; max: V3 } }
  | { kind: "box"; box: { min: V3; max: V3 } }
  /** A height in the G-code (and a point when known). */
  | { kind: "gcode"; z: number | null; point: V3 | null };

export interface PreflightItem {
  key: string;
  cls: PreflightClass;
  title: string;
  /** In plain words: what it means. */
  explain: string;
  /** What to do about it, when there's something to do. */
  suggest?: string;
  objectId?: string;
  objectName?: string;
  where: PreflightWhere | null;
}

export function classOfObservation(o: Observation): PreflightClass {
  if (o.kind === "geometry") {
    // Placement errors and an empty model stop slicing: they must be fixed.
    if (o.id === "zero" || (o.id.startsWith("plate-") && o.severity === "error")) return "safety";
    if (o.id.startsWith("plate-")) return o.severity === "info" ? "info" : "risk";
    if (o.id === "components" || o.id === "degenerate") return "info";
    return "defect";
  }
  return o.severity === "info" ? "info" : "risk";
}

/** What each G-code check means and what to do when it doesn't pass. */
const CHECK_HELP: Record<string, { explain: string; suggest?: string }> = {
  homing: { explain: "The printer must home before it moves, or it doesn't know where the nozzle is.", suggest: "Check the printer's start G-code or macro homes all axes." },
  heating: { explain: "Extruding before the nozzle is hot can grind or jam the filament.", suggest: "Check the start G-code waits for the nozzle temperature (M109)." },
  bed: { explain: "A cold bed holds the first layer poorly.", suggest: "Check the start G-code waits for the bed (M190)." },
  "extrusion-mode": { explain: "Relative and absolute extrusion read the same numbers very differently: the wrong one over- or under-extrudes badly.", suggest: "Use the printer profile's extrusion mode." },
  "temps-limit": { explain: "A temperature beyond the printer's limit can damage the hot end or bed.", suggest: "Lower the temperatures in the settings." },
  "temps-settings": { explain: "The G-code heats to different temperatures than the settings show.", suggest: "Slice again, or check the printer's start G-code." },
  "print-bounds": { explain: "Something would be printed outside the build volume.", suggest: "Move the model inside the plate, or make it smaller." },
  "move-bounds": { explain: "A move would drive the toolhead beyond its reach.", suggest: "Check the printer's start and end G-code and its bed size." },
  "excluded-area": { explain: "Printing in an excluded area of the bed can hit clips or sensors.", suggest: "Move the model away from the marked area." },
  layers: { explain: "Layers must only go up; a layer below the previous one would crash into the print." },
  "layer-gaps": { explain: "A layer starts well above the last printed one with nothing below it, so it would be printed in mid-air.", suggest: "Repair the model (holes and overlaps cause empty slices) or turn on supports, then slice again." },
  "tool-changes": { explain: "The file switches tools or pauses for a filament change on a single-extruder setup." },
  forbidden: { explain: "The file contains commands that change firmware settings permanently.", suggest: "Remove them from the printer's custom G-code." },
  unknown: { explain: "Commands nobody reviewed for this printer: they may be harmless, or not.", suggest: "Check what they do before printing." },
  end: { explain: "Heaters left on after the print waste energy and are a risk if unattended.", suggest: "Add heater-off commands to the end G-code." },
  integrity: { explain: "The file looks cut off or damaged.", suggest: "Slice again." },
  numbers: { explain: "Some values aren't valid numbers; the printer could misread them.", suggest: "Slice again." },
  filament: { explain: "The file doesn't extrude any filament." },
  calibration: { explain: "A calibration change isn't where the test expects it, so the test wouldn't show what it should.", suggest: "Re-create the calibration test." },
};

/** Warnings that only mean Spoolroom can't see what happens (a printer macro does it). */
const isDelegated = (c: GcodeCheck) => c.status === "warn" && /macro|can't see/i.test(c.detail);

export function classOfCheck(c: GcodeCheck): PreflightClass | null {
  if (c.status === "pass") return null;
  if (c.status === "fail") return "safety";
  if (isDelegated(c)) return "unknown";
  return "risk";
}

export function itemsFromChecks(checks: GcodeCheck[]): PreflightItem[] {
  const out: PreflightItem[] = [];
  for (const c of checks) {
    const cls = classOfCheck(c);
    if (!cls) continue;
    const help = CHECK_HELP[c.id];
    out.push({
      key: `gcode-${c.id}`, cls, title: c.label, explain: `${c.detail} ${help?.explain ?? ""}`.trim(), suggest: cls === "unknown" ? undefined : help?.suggest,
      where: c.at ? { kind: "gcode", z: c.at.z ?? null, point: c.at.x !== undefined && c.at.y !== undefined && c.at.z !== undefined ? [c.at.x, c.at.y, c.at.z] : null } : null,
    });
  }
  return sortItems(out);
}

export function sortItems(items: PreflightItem[]): PreflightItem[] {
  return [...items].sort((a, b) => CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls));
}

// ---- locating (mesh → printer coordinates) ------------------------------------------------

/** Applies a column-major 4×4 (mesh → printer) to packed points. */
export function transformPoints(src: Float32Array, m: ArrayLike<number>): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

export function boxOf(p: Float32Array): { min: V3; max: V3 } | null {
  if (p.length < 3) return null;
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[i + k]); max[k] = Math.max(max[k], p[i + k]); }
  return { min, max };
}

const points = (p: Float32Array): V3[] => {
  const out: V3[] = [];
  for (let i = 0; i < p.length && out.length < 200; i += 3) out.push([p[i], p[i + 1], p[i + 2]]);
  return out;
};

/**
 * Where an observation is, from the health results and the object's matrix. Null when the
 * geometry doesn't say (the explanation is shown without pointing anywhere).
 */
export function locateObservation(id: string, health: MeshHealth | null, matrix: ArrayLike<number>, opts: { thinLimitMm?: number; scale?: number; positions?: Float32Array; thresholdDeg?: number } = {}): PreflightWhere | null {
  if (id.startsWith("plate-") || id === "contact" || id === "adhesion" || id === "zero" || id === "components") return { kind: "object" };
  if (id === "open" && health?.openEdgeSegments.length) {
    const seg = transformPoints(health.openEdgeSegments, matrix);
    return { kind: "segments", segments: seg, box: boxOf(seg)! };
  }
  if (id === "self" && health?.intersectionPoints.length) {
    const pts = transformPoints(health.intersectionPoints, matrix);
    return { kind: "points", points: points(pts), box: boxOf(pts)! };
  }
  if (id === "thin" && health?.thickness && opts.thinLimitMm) {
    const { t, p } = health.thickness;
    const sel: number[] = [];
    for (let i = 0; i < t.length; i++) if (t[i] * (opts.scale ?? 1) < opts.thinLimitMm) sel.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    if (!sel.length) return null;
    const pts = transformPoints(new Float32Array(sel), matrix);
    return { kind: "points", points: points(pts), box: boxOf(pts)! };
  }
  if (id === "overhang" && opts.positions) {
    const box = overhangBox(opts.positions, matrix, opts.thresholdDeg ?? 45);
    return box ? { kind: "box", box } : { kind: "object" };
  }
  return null;
}

/** Bounds of the faces that overhang more than the threshold (printer coordinates), above the first layer. */
export function overhangBox(pos: Float32Array, m: ArrayLike<number>, thresholdDeg: number): { min: V3; max: V3 } | null {
  const w = transformPoints(pos, m);
  let zmin = Infinity;
  for (let i = 2; i < w.length; i += 3) zmin = Math.min(zmin, w[i]);
  const sin = Math.sin((thresholdDeg * Math.PI) / 180);
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (let t = 0; t < w.length; t += 9) {
    const ux = w[t + 3] - w[t], uy = w[t + 4] - w[t + 1], uz = w[t + 5] - w[t + 2];
    const vx = w[t + 6] - w[t], vy = w[t + 7] - w[t + 1], vz = w[t + 8] - w[t + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) continue;
    // A downward face leaning more than the threshold from vertical: −nz/|n| > sin(threshold).
    if (-nz / len <= sin) continue;
    const cz = (w[t + 2] + w[t + 5] + w[t + 8]) / 3;
    if (cz < zmin + 0.3) continue;
    any = true;
    for (let k = 0; k < 9; k += 3) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], w[t + k + a]); max[a] = Math.max(max[a], w[t + k + a]); }
  }
  return any ? { min, max } : null;
}

/** Plain-language suggestion for Prepare's observations (their actions do the fixing). */
export const OBSERVATION_SUGGEST: Record<string, string> = {
  open: "Repair the model, or fix it in the program that made it.",
  normals: "Repair the model: it turns the faces the right way.",
  self: "Fix the model in a modelling program; slicers usually cope, but check the Preview.",
  nonmanifold: "Fix the model in a modelling program.",
  overhang: "Turn on supports, or reorient the model so less of it leans out.",
  contact: "Reorient the model onto a flat face, or add a brim.",
  adhesion: "Add a brim, or lay the model down.",
  thin: "Scale the model up, or use a smaller nozzle; Preview shows what will actually print.",
  zero: "Check the file: it has nothing to print.",
};

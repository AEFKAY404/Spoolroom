/**
 * Static facts and eligibility of a resolved machine preset (docs/PRINTER_REGISTRY.md).
 * Eligibility here only decides what the compatibility harness tries; a printer is offered for
 * slicing only after the harness has sliced it with the real engine and every check passed.
 */
import type { FirmwareFamily, Rect } from "./types";

export type Json = Record<string, unknown>;

export const num = (v: unknown): number => {
  const x = Array.isArray(v) ? v[0] : v;
  const n = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x.trim().replace(/%$/, "")) : NaN;
  return Number.isFinite(n) ? n : NaN;
};
export const text = (v: unknown): string => (Array.isArray(v) ? v.map(String).join("\n") : typeof v === "string" ? v : "");

/** Point lists come as ["0x0", …] or as one "0x0,220x0,…" string. Null when any point is malformed. */
export function points(v: unknown): [number, number][] | null {
  // Some profiles (Qidi) put the whole comma-separated list inside a one-element array.
  const items = Array.isArray(v) ? v.flatMap((x) => String(x).split(",")).filter((x) => x.trim() !== "") : typeof v === "string" ? v.split(",") : null;
  if (!items) return null;
  const out: [number, number][] = [];
  for (const s of items) {
    const m = /^\s*(-?\d+(?:\.\d+)?)x(-?\d+(?:\.\d+)?)\s*$/.exec(s);
    if (!m) return null;
    out.push([Number(m[1]), Number(m[2])]);
  }
  return out;
}

/**
 * A point list written as several closed rings one after another (a ring ends where it returns
 * to its first point), without zero-area rings (repeated padding points).
 */
export function rings(p: [number, number][]): [number, number][][] {
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (const q of p) {
    if (cur.length >= 3 && q[0] === cur[0][0] && q[1] === cur[0][1]) {
      out.push(cur);
      cur = [];
      continue;
    }
    if (cur.length && q[0] === cur[cur.length - 1][0] && q[1] === cur[cur.length - 1][1]) continue;
    cur.push(q);
  }
  if (cur.length >= 3) out.push(cur);
  const area = (r: [number, number][]) => Math.abs(r.reduce((s, [x, y], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
  return out.filter((r) => area(r) > 1e-6);
}

export function rectOf(p: [number, number][]): Rect | null {
  const xs = [...new Set(p.map((q) => q[0]))], ys = [...new Set(p.map((q) => q[1]))];
  if (p.length !== 4 || xs.length !== 2 || ys.length !== 2) return null;
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export const BED_TYPES: Record<string, string> = { "1": "Cool Plate", "2": "Engineering Plate", "3": "High Temp Plate", "4": "Textured PEI Plate", "5": "Textured Cool Plate", "6": "Supertack Plate" };
export const BED_TEMP_KEY: Record<string, string> = {
  "Cool Plate": "cool_plate_temp", "Engineering Plate": "eng_plate_temp", "High Temp Plate": "hot_plate_temp",
  "Textured PEI Plate": "textured_plate_temp", "Textured Cool Plate": "textured_cool_plate_temp", "Supertack Plate": "supertack_plate_temp",
};

/** The bed surface the desktop app picks for a machine (Preset::get_default_bed_type). */
export function bedTypeOf(m: Json): string {
  const d = text(m.default_bed_type).trim();
  if (BED_TYPES[d]) return BED_TYPES[d];
  if (d && BED_TEMP_KEY[d]) return d;
  return "High Temp Plate";
}

/** Commands that change persistent printer state or bypass safety (as src/lib/slicing/gcode-validate.ts). */
export const FORBIDDEN: Record<string, string> = {
  M500: "saves settings to EEPROM", M501: "reloads EEPROM", M502: "resets firmware settings", M303: "runs PID autotune",
  M112: "emergency stop", M997: "firmware update", M999: "restarts after a halt", M302: "allows cold extrusion",
  M211: "changes software endstops", M206: "changes home offsets", M851: "changes the probe offset", M92: "changes steps/mm",
};
/** M302 S<n> with n ≥ 150 and no P1 only lowers the cold-extrusion floor (Prusa start G-code); P1 disables the protection. */
export const m302Ok = (line: string) => /^M302\b/i.test(line) && !/\bP1\b/i.test(line) && Number(/\bS(\d+(?:\.\d+)?)/i.exec(line)?.[1] ?? NaN) >= 150;

export const TEMPLATE_KEYS = [
  "machine_start_gcode", "machine_end_gcode", "before_layer_change_gcode", "layer_change_gcode", "change_filament_gcode", "machine_pause_gcode",
  "template_custom_gcode", "time_lapse_gcode", "printing_by_object_gcode", "wrapping_detection_gcode",
] as const;

/** One template line without comments and `{…}` template code; null when nothing executable is left. */
export function codeOf(line: string): string | null {
  let s = line.split(";")[0];
  for (let i = 0; i < 4 && /\{[^{}]*\}/.test(s); i++) s = s.replace(/\{[^{}]*\}/g, " ");
  s = s.trim();
  if (!s || /[{}]/.test(s)) return null;
  return s;
}

export interface TemplateFacts {
  commands: string[];
  moves: Rect | null;
  forbidden: string[];
  /** Template lines that aren't a command (text the firmware would try to run), e.g. "[layer_num] @ [layer_z]mm". */
  textLines: string[];
  startMacro: string | null;
  /** Highest literal temperatures the templates set (M104/M109 nozzle, M140/M190 bed), 0 if none. */
  nozzleC: number;
  bedC: number;
}

export function templateFacts(cfg: Json, keys: readonly string[]): TemplateFacts {
  const commands = new Set<string>();
  const forbidden = new Set<string>();
  const textLines = new Set<string>();
  let box: Rect | null = null;
  let startMacro: string | null = null;
  let nozzleC = 0, bedC = 0;
  for (const k of keys) {
    let abs = true;
    let homed = false;
    for (const raw of text(cfg[k]).replace(/\\n/g, "\n").split("\n")) {
      // A [placeholder] becomes a number in the output: T[next_extruder] is a tool command.
      const code = codeOf(raw.replace(/\[[a-z_0-9]+(\[\d+\])?\]/gi, "0"));
      if (!code) continue;
      const parts = code.split(/\s+/);
      const cmd = parts[0].toUpperCase();
      if (!/^([GMT]\d+(\.\d+)?|[A-Z_][A-Z0-9_]*)$/.test(cmd)) {
        textLines.add(raw.trim().slice(0, 40));
        continue;
      }
      commands.add(cmd);
      // A literal temperature (not a [placeholder], which reads 0 here) the manufacturer wrote for this machine.
      // Or the guaranteed floor of a template expression, e.g. Snapmaker's flush step
      // S{max(250, min(290, nozzle_temperature_initial_layer + 15))} heats to at least 250 °C.
      const floor = /\bS\{\s*max\(\s*(\d+(?:\.\d+)?)\s*,/i.exec(raw)?.[1];
      const sv = Number(/\bS(\d+(?:\.\d+)?)\b/i.exec(code)?.[1] ?? floor ?? NaN);
      if (Number.isFinite(sv) && (cmd === "M104" || cmd === "M109")) nozzleC = Math.max(nozzleC, sv);
      if (Number.isFinite(sv) && (cmd === "M140" || cmd === "M190")) bedC = Math.max(bedC, sv);
      if (FORBIDDEN[cmd] && !(cmd === "M302" && m302Ok(code))) forbidden.add(`${cmd} (${FORBIDDEN[cmd]})`);
      if (cmd === "G90") abs = true;
      if (cmd === "G91") abs = false;
      if (cmd === "G28") homed = true;
      if (k === "machine_start_gcode" && !homed && !startMacro && !/^[GMT]\d/.test(cmd) && /PRINT_START|START_PRINT|PRINT_BEGIN/.test(cmd)) startMacro = cmd;
      if (abs && /^G[0-3]$/.test(cmd)) {
        for (const p of parts.slice(1)) {
          const axis = p[0]?.toUpperCase();
          const v = Number(p.slice(1));
          if ((axis !== "X" && axis !== "Y") || p.length < 2 || !Number.isFinite(v)) continue;
          box ??= { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
          if (axis === "X") { box.x0 = Math.min(box.x0, v); box.x1 = Math.max(box.x1, v); }
          else { box.y0 = Math.min(box.y0, v); box.y1 = Math.max(box.y1, v); }
        }
      }
    }
  }
  if (box) {
    // An axis never named literally has no template extent: keep it degenerate-safe.
    if (!Number.isFinite(box.x0)) { box.x0 = 0; box.x1 = 0; }
    if (!Number.isFinite(box.y0)) { box.y0 = 0; box.y1 = 0; }
  }
  return { commands: [...commands].sort(), moves: box, forbidden: [...forbidden].sort(), textLines: [...textLines].sort(), startMacro, nozzleC, bedC };
}

export function firmwareOf(m: Json): FirmwareFamily | null {
  const f = text(m.gcode_flavor).trim();
  return f === "marlin" || f === "marlin2" || f === "klipper" ? f : null;
}

export const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w.+-]+/g, "-").replace(/\(|\)/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** A polygon whose edges don't cross (a closing repeat of the first point is allowed). */
export function simplePolygon(pts: [number, number][]): boolean {
  const p = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1] ? pts.slice(0, -1) : pts;
  if (p.length < 3 || new Set(p.map(([x, y]) => `${x},${y}`)).size !== p.length) return false;
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const [a, b, c, d] = [p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]];
    if (Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) < 0 && Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) < 0) return false;
  }
  return true;
}


export interface MachineFacts {
  /** Why it can't be offered (empty when it can). */
  reasons: string[];
  /** The printable rectangle as upstream writes it, and the one Spoolroom uses (a frame shrinks it). */
  rect: Rect | null;
  bed: Rect | null;
  maxZ: number;
  excluded: [number, number][][];
  extruders: number;
  /** v2.7.2: how material changes (single, physical multi-extruder, or a changer). */
  tools: ToolArchitecture;
  flavor: string;
  firmware: FirmwareFamily | null;
}

/**
 * The machine rules the catalog importer and the app's custom and imported profiles share:
 * one extruder, Marlin / Marlin 2 / Klipper, an FFF printer, a rectangular printable area (any
 * origin), a build height, and excluded areas Spoolroom can read.
 */
/**
 * v2.7.2: how a printer with several extruders (nozzle_diameter entries) changes material — kept
 * strictly apart:
 *  - multi-extruder: physical tool heads (IDEX, tool changers), selected with the firmware's own
 *    T<n>; no single_extruder_multi_material.
 *  - changer: one nozzle fed by several filaments, switched with T<n> by the firmware itself
 *    (single_extruder_multi_material).
 * Fails closed (a reason) on anything Spoolroom can't check: a filament-change or tool-change
 * template (vendor macros, moves, template code) or firmware duplication modes (copy/mirror).
 */
export type ToolArchitecture = { kind: "single" } | { kind: "multi-extruder"; count: number } | { kind: "changer"; count: number };

/**
 * OrcaSlicer 2.4.2's per-extruder options (PrintConfigDef::m_extruder_option_keys, less
 * default_filament_profile). Desktop OrcaSlicer resizes each to the number of nozzles when it
 * loads a printer preset (Preset::normalize → set_num_extruders: truncate, or extend with the
 * last value); the engine bridge doesn't, so Spoolroom sends them normalised (perToolValues).
 */
export const EXTRUDER_OPTION_KEYS = [
  "extruder_type", "nozzle_diameter", "default_nozzle_volume_type", "min_layer_height", "max_layer_height", "extruder_offset",
  "extruder_printable_height", "nozzle_volume", "nozzle_type", "nozzle_flush_dataset",
  "retraction_length", "z_hop", "z_hop_types", "travel_slope", "retract_lift_above", "retract_lift_below", "retract_lift_enforce", "retraction_speed", "deretraction_speed",
  "retract_before_wipe", "retract_restart_extra", "retraction_minimum_travel", "wipe", "wipe_distance",
  "retract_when_changing_layer", "retract_length_toolchange", "retract_restart_extra_toolchange", "extruder_colour",
  "retraction_distances_when_cut", "long_retractions_when_cut",
] as const;

/** The machine's per-extruder options with exactly `n` values each, as desktop OrcaSlicer normalises them. */
export function perToolValues(m: Json, n: number): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const k of EXTRUDER_OPTION_KEYS) {
    const v = m[k];
    if (v === undefined || v === null) continue;
    const list = (Array.isArray(v) ? v : [v]).map((x) => text(x));
    if (!list.length) continue;
    out[k] = Array.from({ length: n }, (_, i) => list[Math.min(i, list.length - 1)]);
  }
  return out;
}

export function toolArchitecture(m: Json, name: string): { arch: ToolArchitecture; reason: string | null } {
  const nozzles = Array.isArray(m.nozzle_diameter) ? m.nozzle_diameter : [m.nozzle_diameter];
  const n = nozzles.length;
  if (n <= 1) return { arch: { kind: "single" }, reason: null };
  const fail = (why: string) => ({ arch: { kind: "single" } as ToolArchitecture, reason: `${n} extruders or tool heads: ${why}` });
  if (/\b(copy|mirror|duplicat)/i.test(name)) return fail("copy and mirror modes are firmware duplication modes Spoolroom doesn't drive.");
  const change = filamentChangeOf(text(m.change_filament_gcode));
  if (change.kind !== "none") return fail(`the printer's filament-change G-code (${change.kind === "manual" ? change.command : change.commands.slice(0, 3).join(", ")}) isn't a plain tool change Spoolroom can check.`);
  const tc = text(m.toolchange_gcode ?? m.tool_change_gcode).trim();
  if (tc) return fail("the printer's tool-change G-code is a vendor sequence Spoolroom can't check.");
  // Per-extruder lists shorter or longer than the tool count are normalised as desktop OrcaSlicer
  // does (perToolValues), never left to the engine.
  const semm = ["1", "true"].includes(text(Array.isArray(m.single_extruder_multi_material) ? (m.single_extruder_multi_material as unknown[])[0] : m.single_extruder_multi_material).trim().toLowerCase());
  return { arch: semm ? { kind: "changer", count: n } : { kind: "multi-extruder", count: n }, reason: null };
}

export function machineFacts(m: Json, vendor: string | null, name = ""): MachineFacts {
  const reasons: string[] = [];
  const nozzles = Array.isArray(m.nozzle_diameter) ? m.nozzle_diameter : [m.nozzle_diameter];
  const extruders = nozzles.length;
  const flavor = text(m.gcode_flavor).trim() || "unknown";
  const area = points(m.printable_area);
  const rect = area ? rectOf(area) : null;
  const maxZ = num(m.printable_height);
  if (vendor === "BBL") reasons.push("Bambu Lab printers use Bambu's own print-job format, with printer-specific calibration, AMS and firmware commands. Spoolroom can't produce verified plain G-code for them.");
  const tools = toolArchitecture(m, name);
  if (tools.reason) reasons.push(tools.reason);
  if (!firmwareOf(m)) reasons.push(`G-code flavor “${flavor}” isn't supported yet (Marlin and Klipper only).`);
  if (text(m.printer_technology || "FFF") !== "FFF") reasons.push("Not an FFF printer.");
  if (!area) reasons.push("The printable area in the profile isn't a valid list of points.");
  else if (!rect) reasons.push("The printable area isn't a rectangle (round or irregular beds aren't supported yet).");
  // Offset and centre-origin beds are fine: objects, the engine (model contract 2 checks
  // footprints and the prime tower against the printable area's real bounds) and the G-code all
  // use the printer's own coordinates, through printableArea().
  if (!(maxZ > 0)) reasons.push("No valid build height in the profile.");
  const ex = (Array.isArray(m.bed_exclude_area) || typeof m.bed_exclude_area === "string" ? points(m.bed_exclude_area) : []) ?? null;
  if (ex === null) reasons.push("The excluded bed area in the profile isn't a valid list of points.");
  // Excluded areas may be several closed rings in one list (side strips, or a frame written as
  // the whole bed followed by the printable inside). Spoolroom's reading is never more
  // permissive than upstream's: the engine still gets upstream's own list unchanged.
  let excluded: [number, number][][] = [];
  let bed = rect;
  const parts = ex && ex.some(([x, y]) => x !== 0 || y !== 0) ? rings(ex) : [];
  const isBed = (r: [number, number][]) => { const q = rectOf(r); return !!q && !!rect && q.x0 <= rect.x0 && q.y0 <= rect.y0 && q.x1 >= rect.x1 && q.y1 >= rect.y1; };
  if (parts.length === 2 && rect && isBed(parts[0]) && rectOf(parts[1])) {
    // A frame: everything but the inner rectangle is excluded, so that rectangle is the printable area.
    bed = rectOf(parts[1]);
  } else if (parts.length && parts.every((r) => simplePolygon(r))) {
    excluded = parts;
  } else if (parts.length) {
    // Not readable as simple shapes: replaced by the box around them — never smaller than
    // upstream's area. If that box takes a large part of the bed, the printer isn't offered.
    const all = parts.flat();
    const xs = all.map((q) => q[0]), ys = all.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const bedArea = rect ? (rect.x1 - rect.x0) * (rect.y1 - rect.y0) : 0;
    if (!bedArea || (x1 - x0) * (y1 - y0) > 0.25 * bedArea) reasons.push("The excluded bed area in the profile isn't a simple shape Spoolroom can check against.");
    else excluded = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
  }
  return { reasons, rect, bed, maxZ, excluded, extruders, tools: tools.arch, flavor, firmware: firmwareOf(m) };
}

/**
 * v2.7.1: what a printer's own change_filament_gcode does when the filament changes.
 *
 *  - manual: the printer's own pause for a filament swap — M600 (Marlin's filament change; Klipper
 *    printers that ship an M600 macro) or Klipper's PAUSE — optionally followed by priming lines
 *    that only extrude (G1 E… F…). The user swaps the filament by hand.
 *  - none: no change template: the printer can't change filament mid-print from G-code.
 *  - unverified: anything else (moves, vendor macros for automatic changers, template logic):
 *    Spoolroom can't tell what it does, so it isn't used (fails closed).
 */
export type FilamentChangeSupport =
  | { kind: "manual"; command: "M600" | "PAUSE"; template: string }
  | { kind: "none" }
  | { kind: "unverified"; commands: string[] };

export function filamentChangeOf(template: string): FilamentChangeSupport {
  const lines = template.replace(/\\n/g, "\n").replace(/\r/g, "").split("\n");
  const cmds: string[] = [];
  let pause: "M600" | "PAUSE" | null = null;
  let pauses = 0;
  let other = false;
  for (const raw of lines) {
    if (/[{}[\]]/.test(raw.split(";")[0])) { other = true; cmds.push("(template code)"); continue; }
    const code = codeOf(raw);
    if (!code) continue;
    const parts = code.split(/\s+/);
    const cmd = parts[0].toUpperCase();
    cmds.push(cmd);
    if ((cmd === "M600" || cmd === "PAUSE") && parts.length === 1) { pause = cmd; pauses++; continue; }
    // Priming after the swap: extrusion and feed rate only.
    if ((cmd === "G1" || cmd === "G0") && parts.slice(1).every((p) => /^[EF]-?\d*\.?\d+$/i.test(p))) continue;
    other = true;
  }
  if (!cmds.length) return { kind: "none" };
  if (pause && pauses === 1 && !other) return { kind: "manual", command: pause, template: lines.join("\n").trim() };
  return { kind: "unverified", commands: [...new Set(cmds)] };
}

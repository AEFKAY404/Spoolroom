/**
 * Validation of engine-generated G-code before it is offered for download (docs/SLICER_ARCHITECTURE.md,
 * docs/PRINTER_VALIDATION.md). A single pass over the text checks it against the printer profile
 * and the settings that produced it.
 *
 * This is an automated plausibility check, NOT a guarantee that the file is safe to print: it
 * can't see the printer, its firmware settings or its mechanical state. Output stays labelled
 * experimental until the physical validation protocol has been completed.
 */
import type { SlicingPrinterProfile } from "./settings/presets";
import type { PrintSettings } from "./settings/schema";

export interface GcodeCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface GcodeValidation {
  checks: GcodeCheck[];
  /** Any failed check: the file must not be offered as printable. */
  blocking: boolean;
  stats: {
    lines: number;
    commands: Record<string, number>;
    printBounds: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number } | null;
    moveBounds: { minX: number; minY: number; maxX: number; maxY: number; maxZ: number } | null;
    layers: number;
    maxNozzleTemp: number;
    maxBedTemp: number;
    extrudedMm: number;
  };
}

/** Commands the reviewed SV06 profile and OrcaSlicer emit. Anything else is reported. */
const KNOWN = new Set([
  "G0", "G1", "G2", "G3", "G4", "G10", "G11", "G17", "G21", "G27", "G28", "G29", "G90", "G91", "G92",
  "M17", "M18", "M73", "M82", "M83", "M84", "M104", "M105", "M106", "M107", "M109", "M117", "M140", "M190",
  "M201", "M203", "M204", "M205", "M220", "M221", "M400", "M420", "M900", "M601", "T0",
]);
/** Commands that change persistent printer state or bypass safety; never expected from a slicer. */
const FORBIDDEN: Record<string, string> = {
  M500: "saves settings to EEPROM", M501: "reloads EEPROM", M502: "resets firmware settings", M303: "runs PID autotune",
  M112: "emergency stop", M997: "firmware update", M999: "restarts after a halt", M302: "allows cold extrusion",
  M211: "changes software endstops", M206: "changes home offsets", M851: "changes the probe offset", M92: "changes steps/mm",
};

const TOL = 0.5; // mm

/** Parameters that must be finite numbers, per command. */
const NUMERIC_PARAMS: Record<string, string[]> = {
  G0: ["X", "Y", "Z", "E", "F"], G1: ["X", "Y", "Z", "E", "F"], G2: ["X", "Y", "Z", "E", "F", "I", "J", "R"], G3: ["X", "Y", "Z", "E", "F", "I", "J", "R"],
  G92: ["X", "Y", "Z", "E"], M104: ["S"], M109: ["S", "R"], M140: ["S"], M190: ["S", "R"], M106: ["S"], M220: ["S"], M221: ["S"],
};
/** NUL and other C0 controls except tab/CR, and U+FFFD (bytes that weren't valid text). */
const CORRUPT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/;

export function validateGeneratedGcode(text: string, printer: SlicingPrinterProfile, settings: PrintSettings): GcodeValidation {
  const commands: Record<string, number> = {};
  let abs = true;
  let relE = false;
  let sawExtrusionMode = false;
  let x = 0, y = 0, z = 0;
  let homed = false, heatedNozzle = false, heatedBed = false;
  let firstExtrusionChecked = false;
  let extrudedBeforeHome = false, extrudedCold = false;
  let printing = false; // after the start G-code (first ;LAYER_CHANGE)
  const pb = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  const mb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  let layers = 0;
  let lastLayerZ = -Infinity;
  let nonMonotonic = 0;
  let maxNozzle = 0, maxBed = 0;
  let firstNozzleWait: number | null = null, firstBedWait: number | null = null;
  const toolChanges: string[] = [];
  const unknown = new Map<string, number>();
  const forbidden = new Map<string, number>();
  let extruded = 0;
  let lastExtrudeLine = -1;
  let heatersOffAt = -1, bedOffAt = -1;
  let m600 = 0;
  let lines = 0;
  // Integrity: control characters or decoding replacement characters mean corrupted output;
  // a non-numeric value where a coordinate, feed rate or temperature belongs is an invalid
  // coordinate or setting (and would slip past range checks, since NaN compares false).
  let corruptLines = 0;
  let invalidNumbers = 0;
  let firstInvalid = "";
  let execStart = false, execEnd = false;

  const src = text.split("\n");
  for (let li = 0; li < src.length; li++) {
    const raw = src[li];
    lines++;
    if (CORRUPT.test(raw)) corruptLines++;
    if (raw.startsWith("; EXECUTABLE_BLOCK_START")) execStart = true;
    else if (raw.startsWith("; EXECUTABLE_BLOCK_END")) execEnd = true;
    if (raw.startsWith(";LAYER_CHANGE")) {
      printing = true;
      continue;
    }
    if (raw.startsWith(";Z:")) {
      const lz = Number(raw.slice(3));
      if (Number.isFinite(lz)) {
        layers++;
        if (lz < lastLayerZ - 1e-6) nonMonotonic++;
        lastLayerZ = lz;
      }
      continue;
    }
    const semi = raw.indexOf(";");
    const line = (semi >= 0 ? raw.slice(0, semi) : raw).trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toUpperCase();
    commands[cmd] = (commands[cmd] ?? 0) + 1;
    if (FORBIDDEN[cmd]) forbidden.set(cmd, (forbidden.get(cmd) ?? 0) + 1);
    else if (/^T\d+$/.test(cmd)) {
      if (cmd !== "T0") toolChanges.push(cmd);
    } else if (!KNOWN.has(cmd)) unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1);
    const arg = (k: string) => {
      const p = parts.find((q) => q[0]?.toUpperCase() === k);
      return p ? Number(p.slice(1)) : undefined;
    };
    if (NUMERIC_PARAMS[cmd]) {
      for (const q of parts.slice(1)) {
        if (!NUMERIC_PARAMS[cmd].includes(q[0]?.toUpperCase())) continue;
        const v = q.slice(1);
        if (v === "" || !Number.isFinite(Number(v))) {
          invalidNumbers++;
          firstInvalid ||= `line ${li + 1}: ${line.slice(0, 60)}`;
        }
      }
    }
    switch (cmd) {
      case "G90": abs = true; break;
      case "G91": abs = false; break;
      case "M82": relE = false; sawExtrusionMode = true; break;
      case "M83": relE = true; sawExtrusionMode = true; break;
      case "G28": homed = true; x = 0; y = 0; z = 0; break;
      case "M600": m600++; break;
      case "M104": case "M109": {
        const s = arg("S");
        if (s !== undefined) {
          maxNozzle = Math.max(maxNozzle, s);
          if (s >= 150) heatedNozzle = heatedNozzle || cmd === "M109";
          if (cmd === "M109" && firstNozzleWait === null) firstNozzleWait = s;
          if (s === 0) heatersOffAt = li;
        }
        break;
      }
      case "M140": case "M190": {
        const s = arg("S");
        if (s !== undefined) {
          maxBed = Math.max(maxBed, s);
          if (cmd === "M190") heatedBed = true;
          if (cmd === "M190" && firstBedWait === null) firstBedWait = s;
          if (s === 0) bedOffAt = li;
        }
        break;
      }
      case "G0": case "G1": case "G2": case "G3": {
        const nx = arg("X"), ny = arg("Y"), nz = arg("Z"), e = arg("E");
        if (nx !== undefined) x = abs ? nx : x + nx;
        if (ny !== undefined) y = abs ? ny : y + ny;
        if (nz !== undefined) z = abs ? nz : z + nz;
        if (nx !== undefined || ny !== undefined || nz !== undefined) {
          mb.minX = Math.min(mb.minX, x); mb.maxX = Math.max(mb.maxX, x);
          mb.minY = Math.min(mb.minY, y); mb.maxY = Math.max(mb.maxY, y);
          mb.maxZ = Math.max(mb.maxZ, z);
        }
        if (e !== undefined && e > 0 && (nx !== undefined || ny !== undefined)) {
          if (relE) extruded += e;
          lastExtrudeLine = li;
          if (!firstExtrusionChecked) {
            firstExtrusionChecked = true;
            extrudedBeforeHome = !homed;
            extrudedCold = !heatedNozzle;
          }
          if (printing) {
            pb.minX = Math.min(pb.minX, x); pb.maxX = Math.max(pb.maxX, x);
            pb.minY = Math.min(pb.minY, y); pb.maxY = Math.max(pb.maxY, y);
            pb.minZ = Math.min(pb.minZ, z); pb.maxZ = Math.max(pb.maxZ, z);
          }
        }
        break;
      }
    }
  }

  const checks: GcodeCheck[] = [];
  const add = (id: string, label: string, status: GcodeCheck["status"], detail: string) => checks.push({ id, label, status, detail });
  const f1 = (v: number) => v.toFixed(1);
  const hasPrint = Number.isFinite(pb.minX);

  add("homing", "Homes before printing", homed && !extrudedBeforeHome ? "pass" : "fail", homed ? (extrudedBeforeHome ? "Extrudes before homing (G28)." : "G28 runs before the first extrusion.") : "No homing command (G28).");
  add("heating", "Heats the nozzle before extruding", !extrudedCold && firstNozzleWait !== null ? "pass" : "fail", firstNozzleWait !== null ? `Waits for ${firstNozzleWait} °C (M109) before the first extrusion.` : "Never waits for the nozzle to heat (M109).");
  add("bed", "Heats the bed", heatedBed ? "pass" : "warn", heatedBed ? `Waits for the bed at ${firstBedWait} °C (M190).` : "Doesn't wait for the bed temperature (M190).");
  add("extrusion-mode", "Extrusion mode set", sawExtrusionMode && relE ? "pass" : "fail", sawExtrusionMode ? (relE ? "Relative extrusion (M83), as the SV06 start G-code expects." : "Absolute extrusion (M82) — the SV06 profile expects relative.") : "No extrusion mode (M82/M83) set.");
  add("temps-limit", "Temperatures within the printer's limits", maxNozzle <= printer.maxNozzleTempC && maxBed <= printer.maxBedTempC ? "pass" : "fail",
    `Highest nozzle ${maxNozzle} °C (limit ${printer.maxNozzleTempC}), bed ${maxBed} °C (limit ${printer.maxBedTempC}).`);
  const tempsMatch = firstNozzleWait === settings.nozzleTempFirstLayer && (firstBedWait === null || firstBedWait === settings.bedTempFirstLayer);
  add("temps-settings", "Temperatures match the settings", tempsMatch ? "pass" : "warn", tempsMatch ? "First-layer temperatures are the ones you chose." : `First-layer temperatures differ from the settings (nozzle ${firstNozzleWait ?? "—"} vs ${settings.nozzleTempFirstLayer} °C, bed ${firstBedWait ?? "—"} vs ${settings.bedTempFirstLayer} °C).`);
  const inside = hasPrint && pb.minX >= -TOL && pb.minY >= -TOL && pb.maxX <= printer.bedX + TOL && pb.maxY <= printer.bedY + TOL && pb.maxZ <= printer.maxZ + TOL && pb.minZ >= 0;
  add("print-bounds", "Printed lines inside the build volume", hasPrint ? (inside ? "pass" : "fail") : "fail",
    hasPrint ? `X ${f1(pb.minX)}–${f1(pb.maxX)}, Y ${f1(pb.minY)}–${f1(pb.maxY)}, Z up to ${pb.maxZ.toFixed(2)} mm (bed ${printer.bedX} × ${printer.bedY} × ${printer.maxZ}).` : "No printed lines found.");
  const movesInside = Number.isFinite(mb.minX) && mb.minX >= -TOL && mb.minY >= -TOL && mb.maxX <= printer.bedX + TOL && mb.maxY <= printer.bedY + TOL && mb.maxZ <= printer.maxZ + 10;
  add("move-bounds", "All moves within reach", movesInside ? "pass" : "fail", Number.isFinite(mb.minX) ? `Every move, including start-up and parking, stays within X ${f1(mb.minX)}–${f1(mb.maxX)}, Y ${f1(mb.minY)}–${f1(mb.maxY)}.` : "No moves.");
  add("layers", "Layers go upwards", layers > 0 && nonMonotonic === 0 ? "pass" : "fail", layers > 0 ? (nonMonotonic ? `${nonMonotonic} layer(s) lower than the one before.` : `${layers} layers, each above the last.`) : "No layer markers found.");
  add("tool-changes", "Single extruder", toolChanges.length === 0 && m600 === 0 ? "pass" : toolChanges.length ? "fail" : "warn",
    toolChanges.length ? `Tool changes to ${[...new Set(toolChanges)].join(", ")} on a single-extruder printer.` : m600 ? `${m600} filament-change pause(s) (M600).` : "No tool changes.");
  add("forbidden", "No firmware-changing commands", forbidden.size === 0 ? "pass" : "fail",
    forbidden.size === 0 ? "No EEPROM, calibration or safety-override commands." : [...forbidden].map(([c, k]) => `${c} (${FORBIDDEN[c]}) ×${k}`).join(", "));
  add("unknown", "Only reviewed commands", unknown.size === 0 ? "pass" : "warn", unknown.size === 0 ? "Every command is one the SV06 profile is known to use." : `Not reviewed: ${[...unknown].map(([c, k]) => `${c} ×${k}`).join(", ")}.`);
  const off = heatersOffAt > lastExtrudeLine && bedOffAt > lastExtrudeLine;
  add("end", "Heaters off at the end", off ? "pass" : "warn", off ? "Nozzle and bed are turned off after the last extrusion." : "The end G-code doesn't turn both heaters off after printing.");
  add("integrity", "Output intact", corruptLines === 0 && (!execStart || execEnd) ? "pass" : "fail",
    corruptLines ? `${corruptLines} line(s) contain control or undecodable characters: the output is corrupted.` : execStart && !execEnd ? "The G-code ends before the slicer's end-of-file marker: the output is truncated." : "The file is complete text with the slicer's end-of-file marker.");
  add("numbers", "Valid coordinates and values", invalidNumbers === 0 ? "pass" : "fail",
    invalidNumbers ? `${invalidNumbers} value(s) aren't valid numbers (first: ${firstInvalid}).` : "Every coordinate, feed rate and temperature is a valid number.");
  add("filament", "Extrudes filament", extruded > 0 ? "pass" : "fail", `${(extruded / 1000).toFixed(2)} m of filament commanded (relative E).`);

  return {
    checks,
    blocking: checks.some((c) => c.status === "fail"),
    stats: {
      lines,
      commands,
      printBounds: hasPrint ? pb : null,
      moveBounds: Number.isFinite(mb.minX) ? mb : null,
      layers,
      maxNozzleTemp: maxNozzle,
      maxBedTemp: maxBed,
      extrudedMm: extruded,
    },
  };
}

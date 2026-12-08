/**
 * Validation of engine-generated G-code before it is offered for download (docs/SLICER_ARCHITECTURE.md,
 * docs/PRINTER_VALIDATION.md). A single pass over the text checks it against the printer profile
 * and the settings that produced it.
 *
 * This is an automated plausibility check, NOT a guarantee that the file is safe to print: it
 * can't see the printer, its firmware settings or its mechanical state. Output stays labelled
 * experimental until the physical validation protocol has been completed.
 */
import { printableArea } from "@/lib/printers/profile";
import type { SliceCalibration } from "@/lib/calibration/calibration";
import type { SlicingPrinterProfile } from "./settings/presets";
import type { PrintSettings } from "./settings/schema";

export interface GcodeCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  /** v2.4 Preflight: where the problem is, when the check knows (printer mm). */
  at?: { x?: number; y?: number; z?: number };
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

/**
 * Commands the engine itself writes for registry printers of each firmware family, beyond
 * KNOWN (from the compatibility harness's real slices, reviewed: object labels for cancelling a
 * single object, firmware acceleration/pressure-advance limits, progress). A registry printer may
 * also use whatever its own start/end templates contain, except FORBIDDEN commands.
 */
const ENGINE_KNOWN: Record<"marlin" | "marlin2" | "klipper", readonly string[]> = {
  marlin: ["M486", "M204", "M205", "M900", "M572", "M1"],
  marlin2: ["M486", "M204", "M205", "M900", "M572"],
  klipper: ["M204", "M205", "SET_VELOCITY_LIMIT", "SET_PRESSURE_ADVANCE", "EXCLUDE_OBJECT_DEFINE", "EXCLUDE_OBJECT_START", "EXCLUDE_OBJECT_END", "SET_PRINT_STATS_INFO"],
};
/** M302 S≥150 without P1 only lowers the cold-extrusion floor (Prusa start G-code). */
const m302Ok = (line: string) => !/\bP1\b/i.test(line) && Number(/\bS(\d+(?:\.\d+)?)/i.exec(line)?.[1] ?? NaN) >= 150;

/** Ray casting: is (x, y) strictly inside the polygon? */
function insidePolygon(poly: [number, number][], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const TOL = 0.5; // mm

/** Parameters that must be finite numbers, per command. */
const NUMERIC_PARAMS: Record<string, string[]> = {
  G0: ["X", "Y", "Z", "E", "F"], G1: ["X", "Y", "Z", "E", "F"], G2: ["X", "Y", "Z", "E", "F", "I", "J", "R"], G3: ["X", "Y", "Z", "E", "F", "I", "J", "R"],
  G92: ["X", "Y", "Z", "E"], M104: ["S"], M109: ["S", "R"], M140: ["S"], M190: ["S", "R"], M106: ["S"], M220: ["S"], M221: ["S"],
};
/** NUL and other C0 controls except tab/CR, and U+FFFD (bytes that weren't valid text). */
const CORRUPT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/;

/**
 * `colors` (v2.7.1): the plate's planned filament changes (layer heights). With a plan, the
 * printer's own pause command must appear exactly once at each planned layer and nowhere else,
 * and no tool command may appear.
 */
/**
 * `materials` (v2.7.2): the plate's material slots on a multi-material printer — every tool used
 * must heat to its own slot's temperature (catches a slot silently printed with another's values).
 */
export function validateGeneratedGcode(text: string, printer: SlicingPrinterProfile, settings: PrintSettings, calibration?: SliceCalibration, colors?: { zs: number[] }, materials?: { temps: { first: number; print: number }[] }): GcodeValidation {
  // Calibration steps found at their layer (the first layer above each step's height).
  const stepHit = calibration ? calibration.steps.map(() => 0) : [];
  const cat = printer.catalog ?? null;
  const known = cat ? new Set([...KNOWN, ...ENGINE_KNOWN[cat.firmware], ...cat.templateCommands.filter((c) => !FORBIDDEN[c])]) : KNOWN;
  const commands: Record<string, number> = {};
  // Registry printers whose start G-code hands homing and heating to a firmware macro.
  let macroCalled = false;
  let macroNozzle: number | null = null, macroBed: number | null = null;
  let absE = 0; // absolute-extrusion position
  let excludedHits = 0;
  let firstExcluded = "";
  let abs = true;
  let relE = false;
  let sawExtrusionMode = false;
  let x = 0, y = 0, z = 0;
  let homed = false, heatedNozzle = false, heatedBed = false;
  let firstExtrusionChecked = false;
  let extrudedBeforeHome = false, extrudedCold = false;
  let printing = false; // after the start G-code (first ;LAYER_CHANGE)
  const pb = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  // Preflight locations: the first printed point outside the volume or in an excluded area, the first bad layer.
  const area0 = printableArea(printer);
  let firstOut: { x: number; y: number; z: number } | null = null;
  let firstExcludedAt: { x: number; y: number; z: number } | null = null;
  let firstDownZ: number | null = null;
  const mb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  let layers = 0;
  let lastLayerZ = -Infinity;
  let nonMonotonic = 0;
  // Printed layers more than 1 mm above the previous printed layer: nothing below them (the engine skips empty layers).
  let gaps = 0;
  let firstGapZ: number | null = null;
  let maxNozzle = 0, maxBed = 0;
  let firstNozzleWait: number | null = null, firstBedWait: number | null = null;
  const toolChanges: string[] = [];
  const unknown = new Map<string, number>();
  const forbidden = new Map<string, number>();
  let extruded = 0;
  let lastExtrudeLine = -1;
  let heatersOffAt = -1, bedOffAt = -1;
  let m600 = 0;
  // v2.7.2: several tool heads — each tool must have waited for its own temperature before it
  // extrudes; T<n> must name a tool the printer has.
  const toolCount = printer.tools && printer.tools.kind !== "single" ? printer.tools.count : 1;
  const multiTool = toolCount > 1;
  let tool = 0;
  const toolHot = Array.from({ length: toolCount }, () => false);
  const toolsUsed = new Set<number>();
  const badTools = new Set<string>();
  const coldTools = new Set<number>();
  let toolSwitches = 0;
  /** Tools whose heating is left to the start macro (seen as parameters, not as a wait). */
  const macroTools = new Set<number>();
  const toolTargets = Array.from({ length: Math.max(toolCount, materials?.temps.length ?? 0) }, () => new Set<number>());
  const pauseCmd = printer.filamentChange?.kind === "manual" ? printer.filamentChange.command : null;
  const pauseAt: number[] = [];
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
        if (lz < lastLayerZ - 1e-6) { nonMonotonic++; firstDownZ ??= lz; }
        else if (layers > 1 && lz - lastLayerZ > 1 + 1e-6) { gaps++; firstGapZ ??= lz; }
        lastLayerZ = lz;
      }
      continue;
    }
    const semi = raw.indexOf(";");
    const line = (semi >= 0 ? raw.slice(0, semi) : raw).trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toUpperCase();
    if (calibration && (cmd === "M104" || cmd === "M221" || cmd === "M220")) {
      const sv = Number(parts.find((t) => /^S/i.test(t))?.slice(1));
      calibration.steps.forEach((st, k) => {
        if (st.command === cmd && Math.abs(st.value - sv) < 1e-6 && lastLayerZ > st.z && lastLayerZ <= st.z + settings.layerHeight + 1e-4) stepHit[k]++;
      });
    }
    commands[cmd] = (commands[cmd] ?? 0) + 1;
    if (pauseCmd && cmd === pauseCmd) pauseAt.push(lastLayerZ);
    if (FORBIDDEN[cmd] && !(cat && cmd === "M302" && m302Ok(line))) forbidden.set(cmd, (forbidden.get(cmd) ?? 0) + 1);
    else if (/^T\d+$/.test(cmd)) {
      if (multiTool) {
        const t = Number(cmd.slice(1));
        if (t >= toolCount) badTools.add(cmd);
        else { if (t !== tool) toolSwitches++; tool = t; }
      } else if (cmd !== "T0") toolChanges.push(cmd);
    } else if (!known.has(cmd) && !(cat && cmd === "M302") && !(colors?.zs.length && cmd === pauseCmd)) unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1);
    if (cat && !/^[GMT]\d/.test(cmd)) {
      // Firmware macro: temperatures passed as KEY=value parameters count like M104/M140.
      if (cmd === cat.startMacro && !firstExtrusionChecked) macroCalled = true;
      for (const q of parts.slice(1)) {
        // v2.7.2: per-tool temperatures passed to the start macro (EXTRUDER=…, EXTRUDER1=…): the
        // macro heats each tool; like single-tool macro heating, Spoolroom can't see it wait.
        const mt = /^EXTRUDER(\d*)=(\d+(?:\.\d+)?)$/i.exec(q);
        if (multiTool && mt && cmd === cat.startMacro && !firstExtrusionChecked) {
          const k = mt[1] ? Number(mt[1]) : 0, v = Number(mt[2]);
          if (k < toolCount && v >= 150) { toolTargets[k]?.add(v); toolHot[k] = true; macroTools.add(k); }
        }
        const m = /^([A-Z_]+)=(-?\d+(?:\.\d+)?)$/i.exec(q);
        if (!m || !/TEMP|^BED$|^EXTRUDER$|^HOTEND$|^TARGET$/i.test(m[1])) continue;
        const v = Number(m[2]);
        const bedish = /BED/i.test(m[1]) || (m[1].toUpperCase() === "TARGET" && /HEATER=heater_bed/i.test(line));
        if (bedish) {
          maxBed = Math.max(maxBed, v);
          if (cmd === cat.startMacro && macroBed === null) macroBed = v;
        } else {
          maxNozzle = Math.max(maxNozzle, v);
          if (cmd === cat.startMacro && macroNozzle === null) macroNozzle = v;
        }
      }
    }
    const arg = (k: string) => {
      const p = parts.find((q) => q[0]?.toUpperCase() === k);
      return p ? Number(p.slice(1)) : undefined;
    };
    if (NUMERIC_PARAMS[cmd]) {
      for (const q of parts.slice(1)) {
        if (!NUMERIC_PARAMS[cmd].includes(q[0]?.toUpperCase())) continue;
        const v = q.slice(1);
        // v2.7.2: an overflowed value is a finite number but no real move: no single relative
        // extrusion moves a metre of filament, and no absolute position reaches 10 km.
        const n = Number(v);
        const huge = q[0]?.toUpperCase() === "E" ? Math.abs(n) > (relE ? 1000 : 1e7) : Math.abs(n) > 1e6;
        if (v === "" || !Number.isFinite(n) || huge) {
          invalidNumbers++;
          firstInvalid ||= `line ${li + 1}: ${line.slice(0, 60)}`;
        }
      }
    }
    switch (cmd) {
      case "G90": abs = true; break;
      case "G91": abs = false; break;
      case "M82": relE = false; sawExtrusionMode = true; break;
      case "G92": {
        const e = arg("E");
        if (e !== undefined) absE = e;
        break;
      }
      case "M83": relE = true; sawExtrusionMode = true; break;
      case "G28": homed = true; x = 0; y = 0; z = 0; break;
      case "M600": m600++; break;
      case "M104": case "M109": {
        const s = arg("S");
        if (multiTool && s !== undefined) {
          const named = arg("T");
          const k = named !== undefined ? named : tool;
          if (k >= 0 && k < toolCount) {
            if (s >= 150) toolTargets[printer.tools?.kind === "changer" ? tool : k]?.add(s);
            if (cmd === "M109" && s >= 150) toolHot[k] = true;
            else if (s < 150) toolHot[k] = false;
          } else badTools.add(`${cmd} T${named}`);
        }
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
        let extrudes = e !== undefined && e > 0;
        if (cat && !relE && e !== undefined) {
          extrudes = e > absE + 1e-9;
          if (extrudes) extruded += e - absE;
          absE = e;
        }
        if (extrudes && (nx !== undefined || ny !== undefined)) {
          if (relE) extruded += e!;
          if (cat && printing) {
            for (const poly of cat.excluded) {
              if (insidePolygon(poly, x, y)) {
                excludedHits++;
                firstExcluded ||= `X ${x.toFixed(1)} Y ${y.toFixed(1)}`;
                firstExcludedAt ??= { x, y, z };
              }
            }
          }
          lastExtrudeLine = li;
          if (multiTool) {
            toolsUsed.add(tool);
            if (!toolHot[tool]) coldTools.add(tool);
          }
          if (!firstExtrusionChecked) {
            firstExtrusionChecked = true;
            extrudedBeforeHome = !homed;
            extrudedCold = !heatedNozzle;
          }
          if (printing) {
            if (!firstOut && (x < area0.minX - 0.5 || x > area0.maxX + 0.5 || y < area0.minY - 0.5 || y > area0.maxY + 0.5 || z > printer.maxZ + 0.5 || z < 0)) firstOut = { x, y, z };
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
  const add = (id: string, label: string, status: GcodeCheck["status"], detail: string, at?: GcodeCheck["at"]) => checks.push({ id, label, status, detail, ...(at && status !== "pass" ? { at } : {}) });
  const f1 = (v: number) => v.toFixed(1);
  const hasPrint = Number.isFinite(pb.minX);

  const delegated = !!cat?.startMacro && macroCalled;
  if (delegated && !(homed && !extrudedBeforeHome))
    add("homing", "Homes before printing", "warn", `Homing is left to the printer's ${cat!.startMacro} macro, which runs before the first extrusion. Spoolroom can't see what the macro does.`);
  else add("homing", "Homes before printing", homed && !extrudedBeforeHome ? "pass" : "fail", homed ? (extrudedBeforeHome ? "Extrudes before homing (G28)." : "G28 runs before the first extrusion.") : "No homing command (G28).");
  if (delegated && (extrudedCold || firstNozzleWait === null) && macroNozzle !== null && macroNozzle >= 150)
    add("heating", "Heats the nozzle before extruding", "warn", `Heating to ${macroNozzle} °C is left to the printer's ${cat!.startMacro} macro (it's passed the temperature). Spoolroom can't see the macro wait for it.`);
  else if (multiTool && coldTools.size === 0 && [...toolsUsed].some((t) => macroTools.has(t)))
    add("heating", "Each tool heats before it extrudes", "warn", `Heating ${[...toolsUsed].filter((t) => macroTools.has(t)).sort().map((t) => `T${t}`).join(", ")} is left to the printer's ${cat!.startMacro} macro (it's passed each temperature). Spoolroom can't see the macro wait for it.`);
  else if (multiTool)
    add("heating", "Each tool heats before it extrudes", coldTools.size === 0 && toolsUsed.size > 0 ? "pass" : "fail",
      coldTools.size ? `Extrudes with ${[...coldTools].map((t) => `T${t}`).join(", ")} without first waiting for it to reach at least 150 °C (M109).` : `Every tool used (${[...toolsUsed].sort().map((t) => `T${t}`).join(", ")}) waits for its temperature (M109) before extruding.`);
  else add("heating", "Heats the nozzle before extruding", !extrudedCold && firstNozzleWait !== null ? "pass" : "fail", firstNozzleWait !== null ? `Waits for ${firstNozzleWait} °C (M109) before the first extrusion.` : "Never waits for the nozzle to heat (M109).");
  if (!heatedBed && delegated && macroBed !== null) add("bed", "Heats the bed", "warn", `Bed heating to ${macroBed} °C is left to the printer's ${cat!.startMacro} macro.`);
  else add("bed", "Heats the bed", heatedBed ? "pass" : "warn", heatedBed ? `Waits for the bed at ${firstBedWait} °C (M190).` : "Doesn't wait for the bed temperature (M190).");
  if (cat) {
    const want = cat.relativeE;
    add("extrusion-mode", "Extrusion mode set", sawExtrusionMode && relE === want ? "pass" : "fail", sawExtrusionMode ? (relE === want ? `${relE ? "Relative (M83)" : "Absolute (M82)"} extrusion, as the profile expects.` : `${relE ? "Relative" : "Absolute"} extrusion, but the profile expects ${want ? "relative" : "absolute"}.`) : "No extrusion mode (M82/M83) set.");
  } else add("extrusion-mode", "Extrusion mode set", sawExtrusionMode && relE ? "pass" : "fail", sawExtrusionMode ? (relE ? "Relative extrusion (M83), as the SV06 start G-code expects." : "Absolute extrusion (M82) — the SV06 profile expects relative.") : "No extrusion mode (M82/M83) set.");
  add("temps-limit", "Temperatures within the printer's limits", maxNozzle <= printer.maxNozzleTempC && maxBed <= printer.maxBedTempC ? "pass" : "fail",
    `Highest nozzle ${maxNozzle} °C (limit ${printer.maxNozzleTempC}), bed ${maxBed} °C (limit ${printer.maxBedTempC}).`);
  const nozzleSeen = firstNozzleWait ?? (delegated ? macroNozzle : null);
  const bedSeen = firstBedWait ?? (delegated ? macroBed : null);
  const tempsMatch = cat ? nozzleSeen === settings.nozzleTempFirstLayer && (bedSeen === null || bedSeen === settings.bedTempFirstLayer) : firstNozzleWait === settings.nozzleTempFirstLayer && (firstBedWait === null || firstBedWait === settings.bedTempFirstLayer);
  add("temps-settings", "Temperatures match the settings", tempsMatch ? "pass" : "warn", tempsMatch ? "First-layer temperatures are the ones you chose." : `First-layer temperatures differ from the settings (nozzle ${nozzleSeen ?? "—"} vs ${settings.nozzleTempFirstLayer} °C, bed ${bedSeen ?? "—"} vs ${settings.bedTempFirstLayer} °C).`);
  const area = printableArea(printer);
  const inside = hasPrint && pb.minX >= area.minX - TOL && pb.minY >= area.minY - TOL && pb.maxX <= area.maxX + TOL && pb.maxY <= area.maxY + TOL && pb.maxZ <= printer.maxZ + TOL && pb.minZ >= 0;
  add("print-bounds", "Printed lines inside the build volume", hasPrint ? (inside ? "pass" : "fail") : "fail",
    hasPrint ? `X ${f1(pb.minX)}–${f1(pb.maxX)}, Y ${f1(pb.minY)}–${f1(pb.maxY)}, Z up to ${pb.maxZ.toFixed(2)} mm (bed ${printer.bedX} × ${printer.bedY} × ${printer.maxZ}).` : "No printed lines found.", firstOut ?? undefined);
  // Registry printers: the printer's own templates may move outside the printable area (purge
  // lines, parking) — exactly as far as the coordinates written in them, and no further.
  const tm = cat?.templateMoves;
  // Travel may reach the printable area, the profile's own template moves (purge lines, parking)
  // and the axis origin 0, 0 the firmware homes to — on beds whose printable area is offset
  // (a CR-6's starts at 5, 5) the nozzle still parks at 0. Printed lines are held to the
  // printable area itself (print-bounds above).
  const reach = { x0: Math.min(0, area.minX, tm?.x0 ?? 0), y0: Math.min(0, area.minY, tm?.y0 ?? 0), x1: Math.max(area.maxX, tm?.x1 ?? area.maxX), y1: Math.max(area.maxY, tm?.y1 ?? area.maxY) };
  const movesInside = Number.isFinite(mb.minX) && mb.minX >= reach.x0 - TOL && mb.minY >= reach.y0 - TOL && mb.maxX <= reach.x1 + TOL && mb.maxY <= reach.y1 + TOL && mb.maxZ <= printer.maxZ + 10;
  add("move-bounds", "All moves within reach", movesInside ? "pass" : "fail", Number.isFinite(mb.minX) ? `${movesInside ? "Every move, including start-up and parking, stays" : "Moves reach"} X ${f1(mb.minX)}–${f1(mb.maxX)}, Y ${f1(mb.minY)}–${f1(mb.maxY)}${cat ? ` (allowed: X ${f1(reach.x0)}–${f1(reach.x1)}, Y ${f1(reach.y0)}–${f1(reach.y1)})` : ""}.` : "No moves.");
  if (cat && cat.excluded.length)
    add("excluded-area", "Nothing printed in excluded areas", excludedHits === 0 ? "pass" : "fail", excludedHits === 0 ? "No printed line enters the bed's excluded regions." : `${excludedHits} printed point(s) fall inside an excluded region of the bed (first at ${firstExcluded}). Move the model.`, firstExcludedAt ?? undefined);
  add("layers", "Layers go upwards", layers > 0 && nonMonotonic === 0 ? "pass" : "fail", layers > 0 ? (nonMonotonic ? `${nonMonotonic} layer(s) lower than the one before.` : `${layers} layers, each above the last.`) : "No layer markers found.", firstDownZ !== null ? { z: firstDownZ } : undefined);
  add("layer-gaps", "No layers printed in mid-air", gaps === 0 ? "pass" : "warn", gaps === 0 ? "Each printed layer starts within 1 mm of the one below." : `${gaps} layer(s) start more than 1 mm above the previous printed layer (first at Z ${f1(firstGapZ!)} mm) with nothing printed below, so it would start in mid-air.`, firstGapZ !== null ? { z: firstGapZ } : undefined);
  if (calibration) {
    const missing = calibration.steps.filter((_, k) => stepHit[k] !== 1);
    add("calibration", "Calibration changes at their heights", missing.length ? "warn" : "pass", missing.length
      ? `${missing.length} of ${calibration.steps.length} change(s) aren't where expected (first: ${missing[0].command} S${missing[0].value} above ${missing[0].z} mm). The test wouldn't show what it should: re-create it.`
      : `${calibration.steps.length} change(s), each once at its height: ${calibration.steps.map((st) => `${st.command} S${st.value} @ ${st.z} mm`).join(", ")}.`, missing.length ? { z: missing[0].z } : undefined);
  }
  if (multiTool && materials?.temps.length) {
    const wrong = [...toolsUsed].filter((t) => { const want = materials.temps[t]; return !want || ![...toolTargets[t]].some((s) => s === want.first || s === want.print); });
    add("material-temps", "Each material at its own temperature", wrong.length ? "fail" : "pass",
      wrong.length ? `${wrong.map((t) => `T${t} heats to ${[...toolTargets[t]].join("/") || "nothing"} °C, not material ${t + 1}'s ${materials.temps[t] ? `${materials.temps[t].first}/${materials.temps[t].print}` : "(not set)"} °C`).join("; ")}.`
        : `${[...toolsUsed].sort().map((t) => `T${t} ${materials.temps[t].print} °C`).join(", ")}.`);
  }
  if (multiTool && !colors?.zs.length)
    add("tool-changes", `Tools on a ${toolCount}-tool printer`, badTools.size ? "fail" : "pass",
      badTools.size ? `Commands for tools this printer doesn't have: ${[...badTools].join(", ")}.` : `${toolsUsed.size} tool${toolsUsed.size === 1 ? "" : "s"} used (${[...toolsUsed].sort().map((t) => `T${t}`).join(", ")}), ${toolSwitches} tool change${toolSwitches === 1 ? "" : "s"}.`);
  else if (colors?.zs.length) {
    const tol = Math.max(settings.layerHeight, settings.firstLayerHeight) + 1e-3;
    const unmatched = pauseAt.filter((z) => !colors.zs.some((p) => Math.abs(p - z) <= tol));
    const missing = colors.zs.filter((p) => pauseAt.filter((z) => Math.abs(p - z) <= tol).length !== 1);
    const ok = !!pauseCmd && toolChanges.length === 0 && !unmatched.length && !missing.length && pauseAt.length === colors.zs.length;
    add("tool-changes", "Filament changes as planned", ok ? "pass" : "fail",
      !pauseCmd ? "This printer has no manual filament-change command; the colour changes can't be printed."
        : toolChanges.length ? `Tool commands (${[...new Set(toolChanges)].join(", ")}) on a single-extruder printer.`
        : ok ? `${pauseAt.length} pause(s) for a filament swap (${pauseCmd}), each at its planned layer: ${pauseAt.map((z) => `${z.toFixed(2)} mm`).join(", ")}.`
        : `Expected one ${pauseCmd} at each of ${colors.zs.map((z) => `${z.toFixed(2)} mm`).join(", ")}; found ${pauseAt.length ? pauseAt.map((z) => `${z.toFixed(2)} mm`).join(", ") : "none"}.`,
      missing.length ? { z: missing[0] } : unmatched.length ? { z: unmatched[0] } : undefined);
  } else
    add("tool-changes", "Single extruder", toolChanges.length === 0 && m600 === 0 ? "pass" : toolChanges.length ? "fail" : "warn",
      toolChanges.length ? `Tool changes to ${[...new Set(toolChanges)].join(", ")} on a single-extruder printer.` : m600 ? `${m600} filament-change pause(s) (M600).` : "No tool changes.");
  add("forbidden", "No firmware-changing commands", forbidden.size === 0 ? "pass" : "fail",
    forbidden.size === 0 ? "No EEPROM, calibration or safety-override commands." : [...forbidden].map(([c, k]) => `${c} (${FORBIDDEN[c]}) ×${k}`).join(", "));
  if (cat)
    add("unknown", "Only reviewed commands", unknown.size === 0 ? "pass" : "fail", unknown.size === 0 ? "Every command is one the engine writes for this firmware or one in the printer's own profile." : `Commands nobody reviewed for this printer: ${[...unknown].map(([c, k]) => `${c} ×${k}`).join(", ")}.`);
  else add("unknown", "Only reviewed commands", unknown.size === 0 ? "pass" : "warn", unknown.size === 0 ? "Every command is one the SV06 profile is known to use." : `Not reviewed: ${[...unknown].map(([c, k]) => `${c} ×${k}`).join(", ")}.`);
  const off = heatersOffAt > lastExtrudeLine && bedOffAt > lastExtrudeLine;
  add("end", "Heaters off at the end", off ? "pass" : "warn", off ? "Nozzle and bed are turned off after the last extrusion." : "The end G-code doesn't turn both heaters off after printing.");
  add("integrity", "Output intact", corruptLines === 0 && (!execStart || execEnd) ? "pass" : "fail",
    corruptLines ? `${corruptLines} line(s) contain control or undecodable characters: the output is corrupted.` : execStart && !execEnd ? "The G-code ends before the slicer's end-of-file marker: the output is truncated." : "The file is complete text with the slicer's end-of-file marker.");
  add("numbers", "Valid coordinates and values", invalidNumbers === 0 ? "pass" : "fail",
    invalidNumbers ? `${invalidNumbers} value(s) aren't valid numbers (first: ${firstInvalid}).` : "Every coordinate, feed rate and temperature is a valid number.");
  add("filament", "Extrudes filament", extruded > 0 ? "pass" : "fail", `${(extruded / 1000).toFixed(2)} m of filament commanded (${relE ? "relative" : "absolute"} E).`);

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

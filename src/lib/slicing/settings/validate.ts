/**
 * Print-settings validation (docs/PRINT_CONFIGURATION.md). Errors block slicing; warnings are
 * advisory. Runs before any engine sees the settings — untrusted values (a tampered preset,
 * an old version) never reach the engine unchecked.
 */
import { MATERIAL_PRESETS, type SlicingPrinterProfile } from "./presets";
import { FIELDS, FIELD_BY_ID, SETTINGS_VERSION, type PrintSettings, type SettingId } from "./schema";

export interface SettingIssue {
  severity: "error" | "warning";
  field?: SettingId;
  code: string;
  message: string;
}

/** What an engine supports: the settings it maps, and the enum values it accepts for each. */
export interface SettingsSupport {
  supported: readonly SettingId[];
  options: Partial<Record<SettingId, readonly string[]>>;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Volumetric flow (mm³/s) of a line: width × layer height × speed (a rectangle — slightly high). */
export function volumetricFlow(widthMm: number, layerMm: number, speedMmS: number) {
  return widthMm * layerMm * speedMmS;
}

export function validateSettings(s: PrintSettings, printer: SlicingPrinterProfile, support?: SettingsSupport): SettingIssue[] {
  const out: SettingIssue[] = [];
  const err = (field: SettingId | undefined, code: string, message: string) => out.push({ severity: "error", field, code, message });
  const warn = (field: SettingId | undefined, code: string, message: string) => out.push({ severity: "warning", field, code, message });

  if (!s || typeof s !== "object" || s.version !== SETTINGS_VERSION) {
    err(undefined, "version", "These settings were saved by a different version of Spoolroom and can't be used as they are. Restore the preset defaults.");
    return out;
  }

  // Types and ranges, field by field.
  for (const f of FIELDS) {
    const v = s[f.id];
    if (f.kind === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) { err(f.id, "type", `${f.label} must be a number.`); continue; }
      if (v < f.min || v > f.max) err(f.id, "range", `${f.label} must be between ${f.min} and ${f.max}${f.unit ? ` ${f.unit}` : ""}.`);
      if (f.integer && !Number.isInteger(v)) err(f.id, "integer", `${f.label} must be a whole number.`);
    } else if (f.kind === "enum") {
      if (typeof v !== "string" || !f.options.some((o) => o.value === v)) err(f.id, "option", `${f.label} has an unknown value.`);
    } else if (typeof v !== "boolean") err(f.id, "type", `${f.label} must be on or off.`);
  }
  if (out.length) return out;

  // Engine capabilities: never pass a value the engine would ignore or reject.
  if (support) {
    for (const f of FIELDS) {
      if (!support.supported.includes(f.id)) continue;
      const opts = support.options[f.id];
      if (f.kind === "enum" && opts && !opts.includes(String(s[f.id]))) err(f.id, "unsupported_option", `${f.label} “${String(s[f.id])}” isn't supported by the selected slicing engine.`);
    }
  }

  const n = printer.nozzleMm;
  // Quality
  if (s.layerHeight > n * 0.8) err("layerHeight", "layer_vs_nozzle", `Layer height can't exceed 80 % of the ${n} mm nozzle (${r2(n * 0.8)} mm).`);
  else if (s.layerHeight > printer.layerHeight.max || s.layerHeight < printer.layerHeight.min)
    warn("layerHeight", "layer_profile_window", `${printer.name}'s profile recommends ${printer.layerHeight.min}–${printer.layerHeight.max} mm layers with this nozzle.`);
  if (s.firstLayerHeight > n * 0.8) err("firstLayerHeight", "layer_vs_nozzle", `First layer height can't exceed 80 % of the nozzle (${r2(n * 0.8)} mm).`);
  for (const id of ["lineWidth", "outerWallWidth", "innerWallWidth", "infillWidth", "topSurfaceWidth", "supportWidth"] as const) {
    const w = s[id];
    const label = FIELD_BY_ID.get(id)!.label;
    if (w < s.layerHeight * 1.2) err(id, "width_vs_layer", `${label} (${w} mm) is too narrow for ${s.layerHeight} mm layers.`);
    else if (w < n * 0.85 || w > n * 1.6) warn(id, "width_vs_nozzle", `${label} of ${w} mm is unusual for a ${n} mm nozzle (typically ${r2(n * 0.9)}–${r2(n * 1.25)} mm).`);
  }

  // Filament vs printer and material
  if (Math.abs(s.filamentDiameter - printer.filamentDiameterMm) > 0.1)
    err("filamentDiameter", "filament_diameter", `${printer.name} takes ${printer.filamentDiameterMm} mm filament; the selected spool is ${s.filamentDiameter} mm.`);
  for (const id of ["nozzleTemp", "nozzleTempFirstLayer"] as const) {
    if (s[id] > printer.maxNozzleTempC) err(id, "printer_limit", `${printer.name}'s hot end is limited to ${printer.maxNozzleTempC} °C.`);
  }
  for (const id of ["bedTemp", "bedTempFirstLayer"] as const) {
    if (s[id] > printer.maxBedTempC) err(id, "printer_limit", `${printer.name}'s bed is limited to ${printer.maxBedTempC} °C.`);
  }
  const m = MATERIAL_PRESETS[s.materialType];
  for (const id of ["nozzleTemp", "nozzleTempFirstLayer"] as const) {
    if (s[id] < m.nozzleRange[0] || s[id] > m.nozzleRange[1])
      warn(id, "material_range", `${s[id]} °C is outside the usual ${m.label} range of ${m.nozzleRange[0]}–${m.nozzleRange[1]} °C. Check your spool's label.`);
  }
  if (s.fanMin > s.fanMax) err("fanMin", "fan_order", "Minimum fan speed is above the maximum.");

  // Speed vs printer limits and flow
  if (s.acceleration > printer.maxAccelExtruding)
    err("acceleration", "printer_limit", `${printer.name}'s profile limits printing acceleration to ${printer.maxAccelExtruding} mm/s². Use 0 to leave it to the firmware.`);
  const speeds = [["outerWallSpeed", "outerWallWidth"], ["innerWallSpeed", "innerWallWidth"], ["infillSpeed", "infillWidth"], ["topSurfaceSpeed", "topSurfaceWidth"], ["supportSpeed", "supportWidth"]] as const;
  for (const [sp, w] of speeds) {
    if (sp === "supportSpeed" && !s.supportEnabled) continue;
    const label = FIELD_BY_ID.get(sp)!.label;
    if (s[sp] > printer.maxSpeedXY)
      warn(sp, "printer_speed_limit", `${label}: ${s[sp]} mm/s is commanded, but the start G-code limits ${printer.name} to ${printer.maxSpeedXY} mm/s, so the printer moves no faster than that.`);
    const flow = volumetricFlow(s[w], s.layerHeight, Math.min(s[sp], printer.maxSpeedXY));
    if (flow > s.maxVolumetricSpeed)
      warn(sp, "volumetric", `${label}: ${r2(flow)} mm³/s exceeds the ${s.maxVolumetricSpeed} mm³/s limit for this material — the engine will slow these lines to about ${Math.floor(s.maxVolumetricSpeed / (s[w] * s.layerHeight))} mm/s.`);
  }
  if (s.travelSpeed > printer.maxSpeedXY)
    warn("travelSpeed", "printer_speed_limit", `Travel: ${s.travelSpeed} mm/s is commanded; ${printer.name} is limited to ${printer.maxSpeedXY} mm/s by its start G-code.`);

  // Strength
  if (s.topLayers === 0 && s.topThickness === 0) warn("topLayers", "open_top", "No top layers: the top of the model will be open infill.");
  if (s.bottomLayers === 0 && s.bottomThickness === 0) warn("bottomLayers", "open_bottom", "No bottom layers: the bottom of the model will be open infill.");
  if (s.supportEnabled && s.supportZDistance < s.layerHeight * 0.5)
    warn("supportZDistance", "support_gap", "A top Z distance under half a layer can fuse supports to the model.");
  return out;
}

export const hasErrors = (issues: SettingIssue[]) => issues.some((i) => i.severity === "error");

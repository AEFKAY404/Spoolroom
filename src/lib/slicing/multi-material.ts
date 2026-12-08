/**
 * Multi-material (v2.7.1, docs/MULTI_MATERIAL.md): what a printer can do, filament changes by
 * height, the engine input for them, and filament use per colour measured from the G-code.
 *
 * Capability modes (never treated as equivalent):
 *  - "single":         one extruder, no filament-change template — one filament per print.
 *  - "manual":         one extruder whose own change_filament_gcode pauses for a hand swap
 *                      (M600, or Klipper PAUSE). Studio offers colour changes at chosen heights.
 *  - "automatic":      one nozzle with an automatic filament changer the catalog qualified.
 *  - "multi-extruder": several physical extruders the catalog qualified.
 *  - "unsupported":    a changer or tool system whose commands Spoolroom can't interpret.
 * The catalog qualifies single-extruder printers only (2.7.1), so "automatic" and
 * "multi-extruder" aren't offered yet; the engine supports them (model contract 2).
 */
import type { SlicingPrinterProfile } from "./settings/presets";

export type MaterialMode = "single" | "manual" | "automatic" | "multi-extruder" | "unsupported";

export interface PrinterMaterialCapability {
  mode: MaterialMode;
  /** The printer's own pause command for a manual swap. */
  command?: "M600" | "PAUSE";
  /** One sentence for the user. */
  summary: string;
}

export function materialCapability(p: SlicingPrinterProfile): PrinterMaterialCapability {
  const fc = p.filamentChange;
  if (fc?.kind === "manual")
    return { mode: "manual", command: fc.command, summary: `One extruder. A colour change pauses the print with the printer's own ${fc.command === "M600" ? "filament change (M600)" : "PAUSE"}; you swap the filament by hand.` };
  if (fc?.kind === "unverified")
    return { mode: "unsupported", summary: `The printer's filament-change G-code (${fc.commands.slice(0, 4).join(", ")}${fc.commands.length > 4 ? ", …" : ""}) isn't something Spoolroom can check, so colour and material changes aren't offered for it.` };
  return { mode: "single", summary: "One extruder and no filament-change command in the printer's profile: one filament per print." };
}

/** A filament change before the layer printed at `z` (mm, that layer's top), to `color`. */
export interface ColorChange {
  z: number;
  color: string;
  /** Optional name shown in Studio and Budget (e.g. the spool's name). */
  label?: string;
}

export const MAX_COLOR_CHANGES = 14;

/** Default colours offered for new filaments (the user picks any colour). */
export const COLOR_PALETTE = ["#E5484D", "#2F80ED", "#22A55E", "#F5A524", "#8E4EC6", "#1A1A1A", "#F2F2F2", "#E87D2E"];

/** Problems with a plate's colour changes; empty when they can be sliced. */
export function colorChangeIssues(changes: readonly ColorChange[], p: SlicingPrinterProfile, firstLayerHeight: number): string[] {
  if (!changes.length) return [];
  const out: string[] = [];
  const cap = materialCapability(p);
  if (cap.mode !== "manual") out.push(`${p.name} can't change filament during a print: ${cap.summary}`);
  if (changes.length > MAX_COLOR_CHANGES) out.push(`At most ${MAX_COLOR_CHANGES} colour changes per plate.`);
  let last = firstLayerHeight;
  for (const c of changes) {
    if (!Number.isFinite(c.z) || c.z <= last + 1e-6) { out.push("Colour changes must be above the first layer and in increasing height order."); break; }
    if (c.z > p.maxZ) { out.push(`A colour change at ${c.z} mm is above the printer's ${p.maxZ} mm build height.`); break; }
    if (!/^#[0-9a-f]{6}$/i.test(c.color)) { out.push(`“${c.color}” isn't a colour (#RRGGBB).`); break; }
    last = c.z;
  }
  return out;
}

/**
 * Engine input for colour changes (model contract 2): one filament per colour (the plate's
 * material for all of them — the same profile, only the colour differs), manual changes (the
 * printer's change_filament_gcode, never T commands) and no prime tower.
 */
export function colorChangeEngineInput(changes: readonly ColorChange[], firstColor: string, plateNative: Record<string, string>, filamentDiameter: number) {
  const n = changes.length + 1;
  const colours = [firstColor, ...changes.map((c) => c.color)].map((c) => c.toUpperCase());
  // Every per-filament value Spoolroom sends for the plate, once per filament (OrcaSlicer counts
  // filaments by filament_diameter; the same profile for each, so the values are identical).
  const perFilament = Object.fromEntries(Object.entries(plateNative).filter(([k]) => /^(filament_|nozzle_temperature)/.test(k)).map(([k, v]) => [k, Array.from({ length: n }, () => v)]));
  return {
    native: {
      ...perFilament,
      filament_diameter: Array.from({ length: n }, () => String(filamentDiameter)),
      filament_colour: colours,
      filament_self_index: Array.from({ length: n }, (_, i) => i + 1),
      filament_map: Array.from({ length: n }, () => 1),
      single_extruder_multi_material: "1",
      manual_filament_change: "1",
      enable_prime_tower: "0",
      // No tower and no purge into the print: the printer's own filament-change routine purges.
      flush_volumes_matrix: Array.from({ length: n * n }, () => 0),
      flush_into_infill: "0",
      flush_into_objects: "0",
      flush_into_support: "0",
    },
    plate: { colorChanges: changes.map((c, i) => ({ z: c.z, slot: i + 2, color: c.color.toUpperCase() })) },
  };
}

export interface FilamentSegment {
  /** 0 = the starting filament, then one per change. */
  index: number;
  /** Height of the first layer printed with it (mm): the change is made in that layer's layer-change block. */
  fromZ: number;
  /** Filament length extruded with it (mm), parsed from the G-code. */
  lengthMm: number;
}

/**
 * Filament per colour, from the G-code itself: the engine marks each manual change
 * (`; MANUAL_TOOL_CHANGE T<n>`) and the printer's pause follows. Extrusion is summed in either
 * extrusion mode (M82/M83, G92 E resets); retractions are subtracted as they happen.
 */
export function filamentSegments(gcode: string, pauseCommand: "M600" | "PAUSE" = "M600") {
  const segs: FilamentSegment[] = [{ index: 0, fromZ: 0, lengthMm: 0 }];
  let relative = false, e = 0, z = 0, pauses = 0, markers = 0, tLines = 0, tool = -1;
  const pauseRe = pauseCommand === "M600" ? /^M600\b/ : /^PAUSE\b/;
  for (const raw of gcode.split("\n")) {
    const line = raw.trim();
    if (line.startsWith(";")) {
      const m = /^; MANUAL_TOOL_CHANGE T(\d+)/.exec(line);
      // The first marker names the starting filament; each later one with another filament starts a segment.
      if (m) {
        const t = +m[1];
        // A first marker for T0 names the starting filament (the start G-code may already have
        // purged with it); a first marker for another filament is a change.
        if (tool === -1 && t === 0) tool = 0;
        else if (t !== tool) { tool = t; markers++; segs.push({ index: segs.length, fromZ: z, lengthMm: 0 }); }
      }
      const zm = /^;Z:([\d.]+)/.exec(line);
      if (zm) z = +zm[1];
      continue;
    }
    const code = line.split(";")[0].trim();
    if (!code) continue;
    if (pauseRe.test(code)) { pauses++; continue; }
    if (/^T\d+\b/.test(code)) { tLines++; continue; }
    if (code === "M82") { relative = false; continue; }
    if (code === "M83") { relative = true; continue; }
    if (/^G92\b/.test(code)) { const v = /\bE(-?[\d.]+)/.exec(code); if (v) e = +v[1]; continue; }
    if (!/^G[0-3]\b/.test(code)) continue;
    const v = /\bE(-?[\d.]+)/.exec(code);
    if (!v) continue;
    const d = relative ? +v[1] : +v[1] - e;
    if (!relative) e = +v[1];
    segs[segs.length - 1].lengthMm += d;
  }
  return { segments: segs.map((s) => ({ ...s, lengthMm: Math.max(0, s.lengthMm) })), pauses, markers, tLines };
}

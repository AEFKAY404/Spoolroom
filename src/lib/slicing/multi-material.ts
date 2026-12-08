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
  const t = p.tools;
  if (t && t.kind !== "single") {
    if (p.multiMaterial?.qualified)
      return t.kind === "multi-extruder"
        ? { mode: "multi-extruder", summary: `${t.count} tool heads: each material prints from its own tool (T0–T${t.count - 1}).` }
        : { mode: "automatic", summary: `One nozzle with an automatic changer for up to ${t.count} filaments.` };
    return { mode: "single", summary: `${t.count} ${t.kind === "multi-extruder" ? "tool heads" : "changer lanes"}, but not qualified for several materials: ${p.multiMaterial?.reason ?? "not tested yet"} Prints with the first tool.` };
  }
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

// ---- Automatic multi-material (v2.7.2): physical tool heads or a filament changer ----------------

/** One material slot: a filament loaded in a tool (multi-extruder) or a changer lane. */
export interface MaterialSlot {
  color: string;
  label?: string;
  /** Material type for the engine and compatibility checks (e.g. "PLA"). */
  material: string;
  nozzleTemp: number;
  nozzleTempFirstLayer: number;
  /** Optional per-slot overrides; otherwise the plate's values. */
  flowRatio?: number;
  maxVolumetricSpeed?: number;
  retractionLength?: number;
}

export interface PurgeSettings {
  /** Prime tower on (required on a single-nozzle changer). */
  primeTower: boolean;
  towerWidth: number;
  /** Scales every flush volume (OrcaSlicer's flush multiplier). */
  flushMultiplier: number;
  /** mm³ purged when changing from slot i to slot j (diagonal 0); default DEFAULT_FLUSH_MM3. */
  flush?: number[][];
  /** Purge into the infill or support of objects instead of only the tower. */
  flushIntoInfill: boolean;
  flushIntoSupport: boolean;
  /**
   * Multi-extruder printers: mm³ primed on the tower at each tool change (OrcaSlicer prime_volume);
   * absent = the printer profile's. Flush volumes, the multiplier and purging into infill or
   * support apply to single-nozzle changers only.
   */
  primeVolume?: number;
  /** Tower position: automatic (engine places it from its real footprint) or fixed. */
  tower: { placement: "auto" } | { placement: "fixed"; x: number; y: number };
}

export const DEFAULT_FLUSH_MM3 = 140;
export const DEFAULT_PURGE: PurgeSettings = { primeTower: true, towerWidth: 35, flushMultiplier: 1, flushIntoInfill: false, flushIntoSupport: false, tower: { placement: "auto" } };

/** OrcaSlicer's per-variant filament options without the filament_ prefix (PrintConfig.cpp filament_options_with_variant). */
const FILAMENT_VARIANT_KEYS = new Set(["long_retractions_when_ec", "retraction_distances_when_ec", "nozzle_temperature_initial_layer", "nozzle_temperature", "volumetric_speed_coefficients",
  "activate_air_filtration", "activate_air_filtration_during_print", "activate_air_filtration_on_completion", "during_print_exhaust_fan_speed", "complete_print_exhaust_fan_speed"]);

/** Flush volumes for n slots (row = from, column = to), the user's or the default. */
export function flushMatrix(n: number, p: Pick<PurgeSettings, "flush">): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push(i === j ? 0 : Math.max(0, p.flush?.[i]?.[j] ?? DEFAULT_FLUSH_MM3));
  return out;
}

/**
 * Engine input for automatic multi-material on a qualified printer (model contract 2):
 *  - multi-extruder: slot i is tool i (filament_map), each tool heats for its own slot;
 *  - changer: every slot feeds the one nozzle (single_extruder_multi_material), prime tower required.
 * Per-slot temperatures and flow need OrcaSlicer's variant index keys, built from the printer's own
 * per-tool extruder and nozzle-volume types.
 */
export function multiToolEngineInput(slots: readonly MaterialSlot[], p: SlicingPrinterProfile, plateNative: Record<string, string>, filamentDiameter: number, purge: PurgeSettings) {
  const tools = p.tools;
  if (!tools || tools.kind === "single") throw new Error(`${p.name} has one extruder.`);
  const n = slots.length;
  if (n < 1 || n > Math.min(15, tools.kind === "multi-extruder" ? tools.count : 15)) throw new Error(`${p.name} takes 1–${tools.kind === "multi-extruder" ? tools.count : 15} materials.`);
  const rep = <T,>(f: (s: MaterialSlot, i: number) => T) => slots.map(f);
  // Per-filament options (OrcaSlicer's filament_* keys and its per-variant filament options),
  // one value per material; nil stays nil.
  const perFilament = Object.fromEntries(Object.entries(plateNative).filter(([k, v]) => (/^filament_/.test(k) || FILAMENT_VARIANT_KEYS.has(k)) && v !== undefined && v !== null && typeof v !== "object").map(([k, v]) => [k, rep(() => String(v))]));
  const perTool = p.catalog?.perTool ?? {};
  const variant = (i: number) => {
    const t = tools.kind === "multi-extruder" ? i : 0;
    return `${perTool.extruder_type?.[t] ?? "Direct Drive"} ${perTool.default_nozzle_volume_type?.[t] ?? "Standard"}`;
  };
  return {
    native: {
      ...perFilament,
      filament_type: rep((s) => s.material),
      filament_colour: rep((s) => s.color.toUpperCase()),
      filament_diameter: rep(() => String(filamentDiameter)),
      nozzle_temperature: rep((s) => String(s.nozzleTemp)),
      nozzle_temperature_initial_layer: rep((s) => String(s.nozzleTempFirstLayer)),
      ...(slots.some((s) => s.flowRatio !== undefined) ? { filament_flow_ratio: rep((s) => String(s.flowRatio ?? plateNative.filament_flow_ratio ?? "1")) } : {}),
      ...(slots.some((s) => s.maxVolumetricSpeed !== undefined) ? { filament_max_volumetric_speed: rep((s) => String(s.maxVolumetricSpeed ?? plateNative.filament_max_volumetric_speed ?? "15")) } : {}),
      ...(slots.some((s) => s.retractionLength !== undefined) ? { filament_retraction_length: rep((s) => String(s.retractionLength ?? plateNative.filament_retraction_length ?? "nil")) } : {}),
      filament_self_index: rep((_, i) => i + 1),
      filament_map: rep((_, i) => (tools.kind === "multi-extruder" ? i + 1 : 1)),
      filament_extruder_variant: rep((_, i) => variant(i)),
      single_extruder_multi_material: tools.kind === "changer" ? "1" : "0",
      manual_filament_change: "0",
      enable_prime_tower: tools.kind === "changer" || purge.primeTower ? "1" : "0",
      prime_tower_width: String(purge.towerWidth),
      flush_volumes_matrix: flushMatrix(n, purge),
      flush_multiplier: String(purge.flushMultiplier),
      flush_into_infill: purge.flushIntoInfill ? "1" : "0",
      flush_into_support: purge.flushIntoSupport ? "1" : "0",
      flush_into_objects: "0",
      ...(purge.primeVolume !== undefined ? { prime_volume: String(purge.primeVolume) } : {}),
    },
    plate: { primeTower: purge.tower },
  };
}

/** Problems with a plate's automatic multi-material request; empty when it can be sliced. */
export function materialIssues(req: { printer: SlicingPrinterProfile; objects: { name: string; slot?: number; role?: string; paint?: { material?: Uint8Array } }[]; materials?: { slots: MaterialSlot[]; purge: PurgeSettings } }): string[] {
  const m = req.materials;
  if (!m) return [];
  const p = req.printer;
  const out: string[] = [];
  const tools = p.tools;
  if (!tools || tools.kind === "single") return [`${p.name} has one extruder: use colour changes by height instead, if its profile supports them.`];
  if (!p.multiMaterial?.qualified) return [`${p.name} isn't qualified for several materials: ${p.multiMaterial?.reason ?? "not tested yet."}`];
  const max = tools.kind === "multi-extruder" ? tools.count : 15;
  if (m.slots.length < 1 || m.slots.length > max) out.push(`${p.name} takes 1–${max} materials (${m.slots.length} set).`);
  for (const [i, s] of m.slots.entries()) {
    if (!/^#[0-9a-f]{6}$/i.test(s.color)) out.push(`Material ${i + 1}: “${s.color}” isn't a colour.`);
    if (!(s.nozzleTemp >= 150 && s.nozzleTemp <= p.maxNozzleTempC) || !(s.nozzleTempFirstLayer >= 150 && s.nozzleTempFirstLayer <= p.maxNozzleTempC)) out.push(`Material ${i + 1}: nozzle temperature must be 150–${p.maxNozzleTempC} °C.`);
  }
  for (const o of req.objects) {
    if (o.slot !== undefined && (!Number.isInteger(o.slot) || o.slot < 1 || o.slot > m.slots.length)) out.push(`${o.name}: material ${o.slot} isn't one of the ${m.slots.length} set.`);
    if (o.slot !== undefined && o.role && o.role !== "part") out.push(`${o.name}: only objects and printable parts take a material.`);
    if (o.paint?.material?.some((v) => v > m.slots.length)) out.push(`${o.name}: painted with a material that isn't set.`);
  }
  const pg = m.purge;
  if (tools.kind === "changer" && !pg.primeTower) out.push("A single-nozzle changer needs the prime tower to purge between materials.");
  if (!(pg.towerWidth >= 5 && pg.towerWidth <= 200)) out.push("Prime tower width must be 5–200 mm.");
  if (!(pg.flushMultiplier >= 0.1 && pg.flushMultiplier <= 3)) out.push("Flush multiplier must be 0.1–3.");
  if (pg.primeVolume !== undefined && !(pg.primeVolume >= 5 && pg.primeVolume <= 300)) out.push("Prime volume must be 5–300 mm³.");
  if (pg.flush?.some((row, i) => row.some((v, j) => i !== j && !(v >= 0 && v <= 2000)))) out.push("Flush volumes must be 0–2000 mm³.");
  return out;
}

/** Compatibility of the materials on one plate (deterministic, never a promise of adhesion). */
export function materialCompatibility(slots: readonly MaterialSlot[], tools: "multi-extruder" | "changer"): { level: "conflict" | "risk"; message: string }[] {
  const out: { level: "conflict" | "risk"; message: string }[] = [];
  const temps = slots.map((s) => s.nozzleTemp);
  const spread = Math.max(...temps) - Math.min(...temps);
  // One nozzle heats for every material in turn: a wide spread means waiting and oozing at each change.
  if (tools === "changer" && spread > 40) out.push({ level: "conflict", message: `The materials need ${Math.min(...temps)}–${Math.max(...temps)} °C; one nozzle can't switch over a ${spread} °C range reliably.` });
  else if (spread > 25) out.push({ level: "risk", message: `Nozzle temperatures differ by ${spread} °C: expect longer tool changes${tools === "changer" ? " and more purge" : ""}.` });
  const types = new Set(slots.map((s) => s.material.toUpperCase()));
  if (types.size > 1) {
    const list = [...types].join(" + ");
    const known = types.has("PLA") && types.has("PETG") ? "PLA and PETG stick to each other poorly (useful as a support interface, weak as one part)."
      : types.has("TPU") ? "Flexible and rigid materials bond differently on every printer." : "Different materials may not bond to each other.";
    out.push({ level: "risk", message: `${list}: ${known} Spoolroom can't predict adhesion between materials.` });
  }
  return out;
}

/** Filament per material slot in a multi-material slice, parsed from the G-code (mm). */
export interface MaterialUse {
  /** Per slot: model (incl. any purge into infill), support, prime tower / purge. */
  slots: { modelMm: number; supportMm: number; towerMm: number }[];
  /** Tool changes during the print (the start G-code's initial tool selection excluded). */
  toolChanges: number;
}

/**
 * v2.7.2: what each material prints, from the G-code itself: `T<n>` selects the slot, `;TYPE:`
 * names the feature (OrcaSlicer's "Prime tower" / "Wipe tower" for purge), extrusion is summed
 * in either mode (M82/M83, G92 resets). Purge the engine puts into infill or support counts as
 * that feature: the G-code doesn't separate it.
 */
export function materialUse(gcode: string, slots: number): MaterialUse {
  const out = Array.from({ length: Math.max(1, slots) }, () => ({ modelMm: 0, supportMm: 0, towerMm: 0 }));
  let relative = false, e = 0, tool = 0, printing = false, changes = 0, kind: "model" | "support" | "tower" = "model";
  for (const raw of gcode.split("\n")) {
    const line = raw.trim();
    if (line.startsWith(";")) {
      if (line.startsWith(";TYPE:")) {
        const t = line.slice(6).toLowerCase();
        kind = /tower/.test(t) ? "tower" : /support/.test(t) ? "support" : "model";
      } else if (!printing && (line.startsWith(";LAYER_CHANGE") || line.startsWith(";Z:"))) printing = true;
      continue;
    }
    const code = line.split(";")[0].trim();
    if (!code) continue;
    const t = /^T(\d+)\b/.exec(code);
    if (t) {
      const n = +t[1];
      if (n !== tool && printing) changes++;
      tool = n;
      continue;
    }
    if (code === "M82") { relative = false; continue; }
    if (code === "M83") { relative = true; continue; }
    if (/^G92\b/.test(code)) { const v = /\bE(-?[\d.]+)/.exec(code); if (v) e = +v[1]; continue; }
    if (!/^G[0-3]\b/.test(code)) continue;
    const v = /\bE(-?[\d.]+)/.exec(code);
    if (!v) continue;
    const d = relative ? +v[1] : +v[1] - e;
    if (!relative) e = +v[1];
    if (!printing || !out[tool]) continue;
    const s = out[tool];
    if (kind === "tower") s.towerMm += d; else if (kind === "support") s.supportMm += d; else s.modelMm += d;
  }
  return { slots: out.map((s) => ({ modelMm: Math.max(0, s.modelMm), supportMm: Math.max(0, s.supportMm), towerMm: Math.max(0, s.towerMm) })), toolChanges: changes };
}

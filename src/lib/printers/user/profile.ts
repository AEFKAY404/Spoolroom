/**
 * Custom and imported printer profiles (v1.7, docs/PRINTER_REGISTRY.md): a printer that isn't in
 * the catalog, or a user's own OrcaSlicer presets. A profile holds resolved OrcaSlicer configs
 * (machine, one process, a filament per material) — the same kind of data the catalog pins — and
 * goes through the catalog's own rules: machineFacts() and templateFacts() before it may slice,
 * and the printer-specific G-code checks on every slice. Profiles are always experimental.
 *
 * Profiles live on this device only (store.ts); nothing here is sent anywhere.
 */
import { BED_CEILING_C, NOZZLE_CEILING_C } from "@/lib/printers/registry/printer";
import { bedTypeOf, machineFacts, num, TEMPLATE_KEYS, templateFacts, text, type Json } from "@/lib/printers/registry/classify";
import { CATALOG_MATERIALS, type CatalogEntry, type CatalogMaterial, type CatalogVariantDetail, type FirmwareFamily, type Rect, type VariantSafety } from "@/lib/printers/registry/types";

export const USER_PREFIX = "user:";
export const PROFILE_SCHEMA = 1;

export interface ProfileFilament {
  material: CatalogMaterial;
  name: string;
  config: Json;
}

export interface UserProfile {
  v: 1;
  id: string;
  /** Increases on every edit: part of the slicing identity, so an edit makes old G-code outdated. */
  rev: number;
  name: string;
  manufacturer: string;
  /** Where it came from (shown in the selector). */
  source: { kind: "custom" | "imported" | "copy"; from: string; vendor?: string };
  createdAt: string;
  updatedAt: string;
  /** Resolved presets: no `inherits`, every value present. */
  machine: Json;
  process: { name: string; config: Json };
  filaments: ProfileFilament[];
  /** Optional limits the user states for their hot end and bed (they can only lower the ceilings). */
  limits?: { nozzleC?: number; bedC?: number };
}

export interface ProfileCheck {
  /** Blocking: the profile can't slice while any remain. */
  errors: string[];
  /** Shown, not blocking. */
  warnings: string[];
  facts: {
    bed: Rect;
    maxZ: number;
    excluded: [number, number][][];
    firmware: "marlin" | "marlin2" | "klipper";
    nozzle: number;
    filamentDiameter: number;
    safety: VariantSafety;
  } | null;
}

const FILAMENT_KEYS = ["filament_start_gcode", "filament_end_gcode"] as const;
const between = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;

/** Material of a filament preset, when it's one Spoolroom slices. */
export function materialOf(cfg: Json): CatalogMaterial | null {
  const t = text(cfg.filament_type).trim().toUpperCase();
  return (CATALOG_MATERIALS as readonly string[]).includes(t) ? (t as CatalogMaterial) : null;
}

/**
 * The checks a profile must pass before it may slice: the catalog's machine rules, sane dimensions,
 * templates without commands that change persistent printer state, a process that fits the nozzle,
 * and temperatures within the absolute ceilings (and the user's own limits).
 */
export function checkProfile(p: Pick<UserProfile, "machine" | "process" | "filaments" | "limits" | "source">): ProfileCheck {
  const m = p.machine;
  const errors: string[] = [];
  const warnings: string[] = [];
  const f = machineFacts(m, p.source.vendor ?? null);
  errors.push(...f.reasons);
  // Several tool heads or a filament changer are qualified per printer in the catalog only (v2.7.2).
  if (f.tools.kind !== "single") errors.push(`${f.extruders} extruders or tool heads: custom and imported profiles slice with one extruder only.`);
  const nozzle = num(m.nozzle_diameter);
  if (!between(nozzle, 0.1, 1.5)) errors.push(`Nozzle diameter ${Number.isFinite(nozzle) ? `${nozzle} mm` : "is missing"}: Spoolroom slices for 0.1–1.5 mm nozzles.`);
  if (f.bed) {
    const w = f.bed.x1 - f.bed.x0, d = f.bed.y1 - f.bed.y0;
    if (!between(w, 20, 2000) || !between(d, 20, 2000)) errors.push(`The bed is ${w} × ${d} mm: Spoolroom accepts 20–2000 mm per side.`);
  }
  if (f.maxZ > 0 && !between(f.maxZ, 10, 2000)) errors.push(`The build height is ${f.maxZ} mm: Spoolroom accepts 10–2000 mm.`);
  const t = templateFacts(m, TEMPLATE_KEYS);
  if (t.forbidden.length) errors.push(`The printer's start or end G-code contains ${t.forbidden.join(", ")}. Spoolroom doesn't send commands that change saved printer settings.`);
  if (t.textLines.length) errors.push(`The printer's G-code templates contain lines that aren't commands (${t.textLines.slice(0, 2).map((l) => `“${l}”`).join(", ")}).`);
  if (!/\bG28\b/.test(text(m.machine_start_gcode)) && !t.startMacro) warnings.push("The start G-code doesn't home (G28) or call a start macro: slicing will be refused until it does.");

  // Process: fits the nozzle, as every catalog process must.
  const pc = p.process.config;
  const lh = num(pc.layer_height), first = num(pc.initial_layer_print_height) || lh;
  if (!(lh > 0)) errors.push(`The print profile “${p.process.name}” has no layer height.`);
  else if (Number.isFinite(nozzle) && (lh > 0.8 * nozzle + 1e-9 || first > 0.8 * nozzle + 1e-9))
    errors.push(`The print profile “${p.process.name}” prints ${lh} mm layers (first layer ${first} mm), more than 80 % of the ${nozzle} mm nozzle. Choose a print profile for this nozzle.`);

  // Filaments: Spoolroom's materials, temperatures within the ceilings and the user's limits.
  const nozzleCap = Math.min(NOZZLE_CEILING_C, p.limits?.nozzleC ?? NOZZLE_CEILING_C);
  const bedCap = Math.min(BED_CEILING_C, p.limits?.bedC ?? BED_CEILING_C);
  if (!p.filaments.length) errors.push("No filament profile for a material Spoolroom slices (PLA, PETG, ABS, ASA, TPU, PA or PC).");
  let diameter = NaN;
  for (const fl of p.filaments) {
    const c = fl.config;
    const nt = Math.max(num(c.nozzle_temperature) || 0, num(c.nozzle_temperature_initial_layer) || 0);
    if (nt > nozzleCap) errors.push(`${fl.material} (“${fl.name}”) prints at ${nt} °C, above the ${nozzleCap} °C limit.`);
    const bedKeys = Object.keys(c).filter((k) => /_plate_temp(_initial_layer)?$/.test(k));
    const bt = Math.max(0, ...bedKeys.map((k) => num(c[k]) || 0));
    if (bt > bedCap) errors.push(`${fl.material} (“${fl.name}”) heats the bed to ${bt} °C, above the ${bedCap} °C limit.`);
    const ft = templateFacts(c, FILAMENT_KEYS);
    if (ft.forbidden.length) errors.push(`The ${fl.material} filament profile's G-code contains ${ft.forbidden.join(", ")}.`);
    const dia = num(c.filament_diameter);
    if (!Number.isFinite(diameter) && Number.isFinite(dia)) diameter = dia;
    if (Number.isFinite(dia) && !between(dia, 1.6, 3.0)) errors.push(`Filament diameter ${dia} mm: Spoolroom accepts 1.75 and 2.85 mm filament.`);
  }
  if (errors.length || !f.bed || !f.firmware) return { errors, warnings, facts: null };
  return {
    errors, warnings,
    facts: {
      bed: f.bed, maxZ: f.maxZ, excluded: f.excluded, firmware: f.firmware as "marlin" | "marlin2" | "klipper", nozzle,
      filamentDiameter: Number.isFinite(diameter) ? diameter : 1.75,
      safety: {
        templateCommands: t.commands, templateMoves: t.moves,
        maxSpeedXY: Math.min(num(m.machine_max_speed_x) || 0, num(m.machine_max_speed_y) || 0) || 0,
        maxAccel: num(m.machine_max_acceleration_extruding) || 0,
        layerHeight: { min: num(m.min_layer_height) || 0.07, max: num(m.max_layer_height) || nozzle * 0.75 },
        bedType: bedTypeOf(m),
        relativeE: m.use_relative_e_distances === undefined ? true : ["1", "true"].includes(text(m.use_relative_e_distances).trim().toLowerCase()),
        startMacro: t.startMacro,
        ...(t.nozzleC ? { templateNozzleC: t.nozzleC } : {}),
        ...(t.bedC ? { templateBedC: t.bedC } : {}),
      },
    },
  };
}

const labelOf = (name: string, cfg: Json) => {
  const lh = num(cfg.layer_height);
  const base = name.split(" @")[0].trim();
  const m = /^(\d+(?:\.\d+)?)mm\s*(.*)$/.exec(base);
  return m ? `${m[1]} mm ${m[2]}`.trim() : Number.isFinite(lh) ? `${lh} mm ${base}` : base;
};

/** The variant id the slicing identity uses: changes with every edit. */
export const variantIdOf = (p: UserProfile) => `${USER_PREFIX}${p.id}@${p.rev}`;
export const entryIdOf = (p: UserProfile) => `${USER_PREFIX}${p.id}`;

/**
 * A usable profile as the selector and the slicing hook see catalog printers: an index entry and a
 * detail record whose chains are empty (the configs travel inline). Null when the check fails.
 */
export function profileAsCatalog(p: UserProfile, check: ProfileCheck = checkProfile(p)): { entry: CatalogEntry; detail: CatalogVariantDetail } | null {
  const f = check.facts;
  const materials = [...new Set(p.filaments.map((x) => x.material))].sort((a, b) => CATALOG_MATERIALS.indexOf(a) - CATALOG_MATERIALS.indexOf(b));
  const entry: CatalogEntry = {
    id: entryIdOf(p),
    name: p.name,
    displayName: p.name,
    vendor: p.manufacturer || "Custom",
    model: p.name,
    modelId: entryIdOf(p),
    nozzle: f?.nozzle ?? num(p.machine.nozzle_diameter),
    volume: f ? [f.bed.x1 - f.bed.x0, f.bed.y1 - f.bed.y0, f.maxZ] : [0, 0, 0],
    firmware: (f?.firmware ?? "other") as FirmwareFamily | "other",
    status: f ? "experimental" : "unsupported",
    reasons: check.errors,
    materials: f ? materials : [],
    popular: false,
  };
  if (!f) return { entry, detail: null as unknown as CatalogVariantDetail };
  const procId = `${entryIdOf(p)}/process`;
  const detail: CatalogVariantDetail = {
    kind: "spoolroom-printer-detail",
    catalogVersion: "user",
    id: variantIdOf(p),
    name: p.name,
    displayName: p.name,
    model: p.name,
    nozzle: f.nozzle,
    bed: f.bed,
    maxZ: f.maxZ,
    excluded: f.excluded,
    firmware: f.firmware,
    filamentDiameter: f.filamentDiameter,
    chain: [],
    safety: f.safety,
    defaultProcess: procId,
    processes: [{ id: procId, name: p.process.name, label: labelOf(p.process.name, p.process.config), layerHeight: num(p.process.config.layer_height), chain: [] }],
    materials: Object.fromEntries(p.filaments.map((x) => [x.material, {
      id: `${entryIdOf(p)}/${x.material}`, name: x.name, material: x.material, vendorTuned: false, chain: [],
      nozzleRange: [num(x.config.nozzle_temperature_range_low) || 0, num(x.config.nozzle_temperature_range_high) || NOZZLE_CEILING_C] as [number, number],
      density: num(x.config.filament_density) || 1.24,
      templateCommands: templateFacts(x.config, FILAMENT_KEYS).commands,
    }])),
    materialReasons: {},
  };
  return { entry, detail };
}

/** Configs for slicing one material of a profile. */
export function profileConfigs(p: UserProfile, material: CatalogMaterial) {
  const fil = p.filaments.find((x) => x.material === material) ?? p.filaments[0];
  return { machine: p.machine, process: p.process.config, filament: fil.config };
}

// ---- editing ------------------------------------------------------------------------------

/** The essential machine fields the custom-printer editor shows. */
export interface MachineFields {
  width: number;
  depth: number;
  height: number;
  /** Printable area's front-left corner in G-code coordinates (0, 0 on most printers). */
  originX: number;
  originY: number;
  nozzle: number;
  filamentDiameter: number;
  firmware: "marlin" | "marlin2" | "klipper";
  maxSpeed: number;
  maxAccel: number;
  retractLength: number;
  retractSpeed: number;
  startGcode: string;
  endGcode: string;
}

const arr = (v: unknown, n = 1): string[] => (Array.isArray(v) ? v.map(String) : Array(n).fill(String(v ?? "")));
const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

export function fieldsOf(p: Pick<UserProfile, "machine" | "filaments">): MachineFields {
  const m = p.machine;
  const f = machineFacts(m, null);
  const r = f.rect ?? { x0: 0, y0: 0, x1: 220, y1: 220 };
  const fw = (["marlin", "marlin2", "klipper"] as const).find((x) => x === text(m.gcode_flavor).trim()) ?? "marlin2";
  return {
    width: r.x1 - r.x0, depth: r.y1 - r.y0, height: num(m.printable_height) || 250, originX: r.x0, originY: r.y0,
    nozzle: num(m.nozzle_diameter) || 0.4,
    filamentDiameter: num(p.filaments[0]?.config.filament_diameter) || 1.75,
    firmware: fw,
    maxSpeed: Math.min(num(m.machine_max_speed_x) || 0, num(m.machine_max_speed_y) || 0) || 0,
    maxAccel: num(m.machine_max_acceleration_extruding) || 0,
    retractLength: num(m.retraction_length) || 0,
    retractSpeed: num(m.retraction_speed) || 0,
    startGcode: text(m.machine_start_gcode),
    endGcode: text(m.machine_end_gcode),
  };
}

/** Writes the editor's fields into the machine and filament configs (only what changed). */
export function applyFields(p: UserProfile, before: MachineFields, next: MachineFields): UserProfile {
  const m: Json = { ...p.machine };
  const geometryChanged = next.width !== before.width || next.depth !== before.depth || next.originX !== before.originX || next.originY !== before.originY;
  if (geometryChanged) {
    const x0 = next.originX, y0 = next.originY, x1 = x0 + next.width, y1 = y0 + next.depth;
    m.printable_area = [`${fmt(x0)}x${fmt(y0)}`, `${fmt(x1)}x${fmt(y0)}`, `${fmt(x1)}x${fmt(y1)}`, `${fmt(x0)}x${fmt(y1)}`];
    // The template's excluded areas belonged to its bed, not to this one.
    m.bed_exclude_area = [];
  }
  if (next.height !== before.height) m.printable_height = fmt(next.height);
  if (next.nozzle !== before.nozzle) m.nozzle_diameter = [fmt(next.nozzle)];
  if (next.firmware !== before.firmware) m.gcode_flavor = next.firmware;
  if (next.maxSpeed !== before.maxSpeed) { m.machine_max_speed_x = arr(m.machine_max_speed_x, 2).map(() => fmt(next.maxSpeed)); m.machine_max_speed_y = arr(m.machine_max_speed_y, 2).map(() => fmt(next.maxSpeed)); }
  if (next.maxAccel !== before.maxAccel) m.machine_max_acceleration_extruding = arr(m.machine_max_acceleration_extruding, 2).map(() => fmt(next.maxAccel));
  if (next.retractLength !== before.retractLength) m.retraction_length = [fmt(next.retractLength)];
  if (next.retractSpeed !== before.retractSpeed) m.retraction_speed = [fmt(next.retractSpeed)];
  if (next.startGcode !== before.startGcode) m.machine_start_gcode = next.startGcode;
  if (next.endGcode !== before.endGcode) m.machine_end_gcode = next.endGcode;
  const filaments = next.filamentDiameter !== before.filamentDiameter
    ? p.filaments.map((x) => ({ ...x, config: { ...x.config, filament_diameter: [fmt(next.filamentDiameter)] } }))
    : p.filaments;
  return { ...p, machine: m, filaments };
}

export function newId() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

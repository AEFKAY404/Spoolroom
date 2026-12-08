/** v2.7.1: a plate's colour changes as the slicing request and the validator take them. */
import { filamentSegments, type ColorChange } from "@/lib/slicing/multi-material";
import type { SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { Plate } from "../scene/workspace";

export function plateColors(plate: Plate | undefined): { start: string; changes: ColorChange[] } | undefined {
  if (!plate?.colors?.changes.length || plate.calibration) return undefined;
  return { start: plate.colors.start, changes: plate.colors.changes.map((c) => ({ z: c.z, color: c.color, ...(c.label ? { label: c.label } : {}) })) };
}

/** The validator's plan: one pause at each change's layer. */
export const colorPlan = (colors: { changes: ColorChange[] } | undefined) => (colors?.changes.length ? { zs: colors.changes.map((c) => c.z) } : undefined);

/** Filament per colour in a slice's G-code (parsed, not estimated). */
export function colorUseOf(gcode: string, colors: { start: string; changes: ColorChange[] } | undefined, printer: SlicingPrinterProfile) {
  if (!colors?.changes.length || printer.filamentChange?.kind !== "manual") return undefined;
  const command = printer.filamentChange.command;
  const seg = filamentSegments(gcode, command);
  const named = [{ color: colors.start, label: undefined as string | undefined }, ...colors.changes.map((c) => ({ color: c.color, label: c.label }))];
  return {
    segments: seg.segments.map((s, i) => ({ color: named[i]?.color ?? "#888888", ...(named[i]?.label ? { label: named[i].label } : {}), fromZ: s.fromZ, lengthMm: s.lengthMm })),
    swaps: seg.pauses,
    command,
  };
}

/**
 * v2.7.2: a plate's automatic materials as the slicing request takes them; only on a printer
 * qualified for several materials (otherwise the plate prints one material and any slot
 * assignments are reported by the request check).
 */
export function plateMaterials(plate: Plate | undefined, printer: SlicingPrinterProfile | null | undefined) {
  if (!plate?.materials || plate.calibration || !printer?.multiMaterial?.qualified || !printer.tools || printer.tools.kind === "single") return undefined;
  return { slots: plate.materials.slots.map((s) => ({ ...s })), purge: plate.materials.purge };
}

/** The validator's per-slot temperatures. */
export const materialPlan = (m: { slots: { nozzleTemp: number; nozzleTempFirstLayer: number }[] } | undefined) =>
  m ? { temps: m.slots.map((s) => ({ first: s.nozzleTempFirstLayer, print: s.nozzleTemp })) } : undefined;

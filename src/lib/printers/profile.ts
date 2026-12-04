/**
 * Printer profile used by Studio (and later by the slicer). Comes from the household's
 * `printers` row; nothing in the renderer hardcodes dimensions.
 */
export type BedOrigin = "front_left" | "center";

export interface PrinterProfile {
  id: string | null;
  name: string;
  model: string | null;
  /** Bed size in mm (X width, Y depth). */
  bedX: number;
  bedY: number;
  /** Maximum build height in mm. */
  maxZ: number;
  /** Where G-code X0 Y0 sits on the bed. */
  origin: BedOrigin;
  /**
   * The printable rectangle's front-left corner in G-code coordinates, when it isn't simply
   * 0, 0 or the centre (catalog beds such as Flashforge's −110, −110 or a CR-10 V3's 5, 5).
   * Wins over `origin`. Every consumer goes through printableArea().
   */
  bedMin?: [number, number];
  nozzleMm: number;
  /** Regions where the printer must not print (clips, sensors), as polygons in G-code mm. */
  excluded?: [number, number][][];
}

/** Original Sovol SV06: 220 × 220 × 250 mm, origin front-left, 0.4 mm nozzle (nominal). */
export const SOVOL_SV06: PrinterProfile = {
  id: null, name: "Sovol SV06", model: "Sovol SV06", bedX: 220, bedY: 220, maxZ: 250, origin: "front_left", nozzleMm: 0.4,
};

export const PRESETS: { key: string; label: string; profile: Omit<PrinterProfile, "id" | "name"> }[] = [
  { key: "sv06", label: "Sovol SV06 — 220 × 220 × 250", profile: { model: "Sovol SV06", bedX: 220, bedY: 220, maxZ: 250, origin: "front_left", nozzleMm: 0.4 } },
  { key: "sv06plus", label: "Sovol SV06 Plus — 300 × 300 × 340", profile: { model: "Sovol SV06 Plus", bedX: 300, bedY: 300, maxZ: 340, origin: "front_left", nozzleMm: 0.4 } },
  { key: "mk4", label: "Prusa MK4 — 250 × 210 × 220", profile: { model: "Prusa MK4", bedX: 250, bedY: 210, maxZ: 220, origin: "front_left", nozzleMm: 0.4 } },
  { key: "ender3", label: "Creality Ender-3 — 220 × 220 × 250", profile: { model: "Creality Ender-3", bedX: 220, bedY: 220, maxZ: 250, origin: "front_left", nozzleMm: 0.4 } },
  { key: "bambu", label: "Bambu Lab P1/X1 — 256 × 256 × 256", profile: { model: "Bambu Lab P1S", bedX: 256, bedY: 256, maxZ: 256, origin: "front_left", nozzleMm: 0.4 } },
];

export interface PrinterRow {
  id: string;
  name: string;
  model: string | null;
  build_volume_mm: number[] | null;
  nozzle_diameter_mm: number | string | null;
  bed_origin?: string | null;
}

export function profileFromRow(row: PrinterRow): PrinterProfile {
  const v = row.build_volume_mm;
  const ok = Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(Number(n)) && Number(n) > 0);
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    bedX: ok ? Number(v[0]) : SOVOL_SV06.bedX,
    bedY: ok ? Number(v[1]) : SOVOL_SV06.bedY,
    maxZ: ok ? Number(v[2]) : SOVOL_SV06.maxZ,
    origin: row.bed_origin === "center" ? "center" : "front_left",
    nozzleMm: Number(row.nozzle_diameter_mm) > 0 ? Number(row.nozzle_diameter_mm) : SOVOL_SV06.nozzleMm,
  };
}

/** Printable area in G-code coordinates. */
export function printableArea(p: Pick<PrinterProfile, "bedX" | "bedY" | "maxZ" | "origin" | "bedMin">) {
  if (p.bedMin) return { minX: p.bedMin[0], maxX: p.bedMin[0] + p.bedX, minY: p.bedMin[1], maxY: p.bedMin[1] + p.bedY, maxZ: p.maxZ };
  return p.origin === "center"
    ? { minX: -p.bedX / 2, maxX: p.bedX / 2, minY: -p.bedY / 2, maxY: p.bedY / 2, maxZ: p.maxZ }
    : { minX: 0, maxX: p.bedX, minY: 0, maxY: p.bedY, maxZ: p.maxZ };
}

export interface BoundsIssue {
  scope: "model" | "startup" | "travel";
  axis: "X" | "Y" | "Z";
  side: "min" | "max";
  /** How far outside, in mm (positive). */
  by: number;
  message: string;
}

/**
 * Compares toolpath bounds with the printable area. Start-up purge lines and travel are
 * reported separately from the model so a purge line near the bed edge isn't mistaken
 * for a model that doesn't fit. Tolerance absorbs float noise and extrusion width.
 */
export function checkBounds(
  p: PrinterProfile,
  bounds: Partial<Record<BoundsIssue["scope"], { minX: number; minY: number; minZ?: number; maxX: number; maxY: number; maxZ: number } | null>>,
  tolerance = 0.5,
): BoundsIssue[] {
  const a = printableArea(p);
  const out: BoundsIssue[] = [];
  const name = { model: "The model", startup: "The start-up purge", travel: "A travel move" } as const;
  const side = { X: ["left", "right"], Y: ["front", "back"], Z: ["bed", "top"] } as const;
  for (const scope of ["model", "startup", "travel"] as const) {
    const b = bounds[scope];
    if (!b) continue;
    const checks: [BoundsIssue["axis"], "min" | "max", number][] = [
      ["X", "min", a.minX - b.minX],
      ["X", "max", b.maxX - a.maxX],
      ["Y", "min", a.minY - b.minY],
      ["Y", "max", b.maxY - a.maxY],
      ["Z", "max", b.maxZ - a.maxZ],
    ];
    for (const [axis, s, by] of checks) {
      if (by > tolerance) {
        const where = side[axis][s === "min" ? 0 : 1];
        out.push({
          scope, axis, side: s, by: Math.round(by * 10) / 10,
          message: axis === "Z"
            ? `${name[scope]} is ${by.toFixed(1)} mm taller than ${p.name}'s ${p.maxZ} mm build height.`
            : `${name[scope]} goes ${by.toFixed(1)} mm past the ${where} edge of ${p.name}'s ${axis === "X" ? p.bedX : p.bedY} mm bed.`,
        });
      }
    }
  }
  return out;
}

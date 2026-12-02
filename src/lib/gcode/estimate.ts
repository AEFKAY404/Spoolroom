import { PI } from "./units";

/**
 * Mirror of private.estimate_mass() in supabase/migrations/*_prints.sql.
 * The database is authoritative; this copy powers instant previews in the browser.
 * Parity between the two is covered by tests.
 */
export interface StoredAnalysis {
  method: string;
  filament_length_mm: number | null;
  length_source: "metadata" | "extrusion" | null;
  filament_volume_mm3: number | null;
  reported_mass_mg: number | null;
}

export interface MassEstimate {
  massMg: number | null;
  method: "metadata_mass" | "metadata_length" | "metadata_volume" | "extrusion" | null;
  flags: "slicer_mass_mismatch"[];
}

export function estimateMassMg(a: StoredAnalysis, diameterMm: number, density: number): MassEstimate {
  const fromLength = a.filament_length_mm && a.filament_length_mm > 0 ? PI * (diameterMm / 2) ** 2 * a.filament_length_mm * density : null;
  const fromVolume = a.filament_volume_mm3 && a.filament_volume_mm3 > 0 ? a.filament_volume_mm3 * density : null;
  const alt = fromLength ?? fromVolume;
  const altMethod: MassEstimate["method"] =
    fromLength !== null
      ? a.length_source === "extrusion"
        ? "extrusion"
        : "metadata_length"
      : fromVolume !== null
        ? a.method === "extrusion"
          ? "extrusion"
          : "metadata_volume"
        : null;

  if (a.reported_mass_mg && a.reported_mass_mg > 0) {
    if (alt !== null && Math.abs(alt - a.reported_mass_mg) > 0.05 * a.reported_mass_mg) {
      return { massMg: Math.round(alt), method: altMethod, flags: ["slicer_mass_mismatch"] };
    }
    return { massMg: a.reported_mass_mg, method: "metadata_mass", flags: [] };
  }
  if (alt !== null) return { massMg: Math.round(alt), method: altMethod, flags: [] };
  return { massMg: null, method: null, flags: [] };
}

/** Converts an analyzer result to the shape stored in public.print_analysis (with DB rounding). */
export function toStoredAnalysis(a: {
  method: string;
  filamentLengthMm?: number;
  lengthSource?: "metadata" | "extrusion";
  filamentVolumeMm3?: number;
  reportedMassG?: number;
}): StoredAnalysis {
  const r3 = (n?: number) => (n === undefined ? null : Math.round(n * 1000) / 1000);
  return {
    method: a.method,
    filament_length_mm: r3(a.filamentLengthMm),
    length_source: a.lengthSource ?? null,
    filament_volume_mm3: r3(a.filamentVolumeMm3),
    reported_mass_mg: a.reportedMassG === undefined ? null : Math.round(a.reportedMassG * 1000),
  };
}

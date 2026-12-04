/**
 * Printability feedback (v1.8): short observations from the object's geometry, its placement
 * and the selected printer (build area, nozzle). Two kinds, always labelled:
 * - "geometry": facts about the mesh or its placement (outside the printable area, open edges…);
 * - "estimate": printing risks inferred from geometry (overhangs, small bed contact…), which the
 *   slicer and the real print may judge differently.
 * No score, no promise that a print will succeed.
 */
import type { MeshHealth } from "./health";
import { thinWalls } from "./health";
import type { OrientationStats } from "./overhang";
import type { MeshAnalysis } from "./types";
import type { PlateIssue } from "./validate";

export type FixAction = "auto-orient" | "repair" | "overhangs" | "supports" | "adhesion" | "drop" | "arrange" | "fit";

export interface Observation {
  id: string;
  kind: "geometry" | "estimate";
  severity: "error" | "warn" | "info";
  text: string;
  action?: { id: FixAction; label: string };
}

export interface PrintabilityInput {
  name: string;
  analysis: MeshAnalysis;
  health: MeshHealth | null;
  stats: OrientationStats | null;
  issues: PlateIssue[];
  nozzleMm: number;
  /** Uniform-equivalent scale (geometric mean) for wall thickness. */
  scale: number;
  thresholdDeg: number;
  /** What the print settings say, when known. */
  supports?: boolean;
  adhesion?: string;
  canRepair: boolean;
}

const cm2 = (mm2: number) => `${(mm2 / 100).toFixed(mm2 < 1000 ? 1 : 0)} cm²`;

export function printability(i: PrintabilityInput): Observation[] {
  const out: Observation[] = [];
  const a = i.analysis, h = i.health, s = i.stats;
  for (const p of i.issues) {
    if (p.code === "hidden" || p.code === "bbox_overlap") continue;
    const action = p.code === "below_plate" || p.code === "floating" ? { id: "drop" as const, label: "Drop to plate" }
      : p.code === "too_tall" ? { id: "auto-orient" as const, label: "Auto orient" }
        : p.code === "outside_xy" ? { id: "arrange" as const, label: "Arrange" } : undefined;
    out.push({ id: `plate-${p.code}`, kind: "geometry", severity: p.severity === "info" ? "info" : p.severity, text: p.message, ...(action ? { action } : {}) });
  }
  // Mesh defects (facts about this tessellation).
  if (a.openEdges > 0) out.push({ id: "open", kind: "geometry", severity: "warn", text: `The surface has holes (${a.openEdges.toLocaleString("en")} open edges). The slicer has to guess where the inside is, which can drop or add walls.`, ...(i.canRepair ? { action: { id: "repair", label: "Repair model" } } : {}) });
  if (a.nonManifoldEdges > 0) out.push({ id: "nonmanifold", kind: "geometry", severity: "warn", text: `${a.nonManifoldEdges.toLocaleString("en")} edges are shared by more than two faces. These can't be repaired here; if the slice looks wrong, fix the model in a modelling program.` });
  if (a.flippedEdges > 0 || a.inverted) out.push({ id: "normals", kind: "geometry", severity: "warn", text: a.inverted ? "The faces point inward, so the model is inside out." : "Some faces point the wrong way (inconsistent normals).", ...(i.canRepair ? { action: { id: "repair", label: "Repair model" } } : {}) });
  if (h?.selfIntersections) out.push({ id: "self", kind: "geometry", severity: "warn", text: `The surface intersects itself in ${h.selfIntersectionsCapped ? "at least " : ""}${h.selfIntersections} place${h.selfIntersections === 1 ? "" : "s"}. Slicers usually cope, but walls can be missing where it happens. This can't be repaired here.` });
  if (h?.zeroVolume) out.push({ id: "zero", kind: "geometry", severity: "error", text: "The model has no volume (it is flat or encloses nothing), so there is nothing to print." });
  if (a.invalidTriangles > 0) out.push({ id: "invalid", kind: "geometry", severity: "warn", text: `${a.invalidTriangles} triangles had invalid coordinates and were left out when the file was opened.` });
  if ((a.degenerateTriangles > 0 || (h?.duplicateFaces ?? 0) > 0) && i.canRepair) {
    out.push({ id: "degenerate", kind: "geometry", severity: "info", text: `${(a.degenerateTriangles + (h?.duplicateFaces ?? 0)).toLocaleString("en")} empty or duplicate triangles. Usually harmless; Repair removes them.`, action: { id: "repair", label: "Repair model" } });
  }
  if (a.components > 1) out.push({ id: "components", kind: "geometry", severity: "info", text: `${a.components} separate pieces. Each prints as its own part; any piece that doesn't touch the plate needs support.` });

  // Estimated risks for this orientation and printer.
  if (s) {
    const share = s.surfaceArea > 0 ? s.overhangArea / s.surfaceArea : 0;
    if (s.overhangArea > 50 && share > 0.02) {
      const sev = share > 0.1 && !i.supports ? "warn" : "info";
      out.push({
        id: "overhang", kind: "estimate", severity: sev,
        text: `About ${cm2(s.overhangArea)} of downward-facing surface leans more than ${i.thresholdDeg}° from vertical${i.supports === false ? " and supports are off" : ""}. It may sag or fail without support.`,
        action: i.supports === false ? { id: "supports", label: "Support settings" } : { id: "overhangs", label: "Show overhangs" },
      });
    }
    const footprint = Math.max(1, s.size[0] * s.size[1]);
    if (s.contactArea < Math.max(20, 0.03 * footprint)) {
      out.push({ id: "contact", kind: "estimate", severity: s.contactArea < 5 ? "warn" : "info", text: s.contactArea < 1 ? "Only a point or edge touches the plate: it may not stick, and everything above starts on supports." : `Only ${cm2(s.contactArea)} touches the plate. A smaller contact area holds less well.`, action: { id: "auto-orient", label: "Auto orient" } });
    }
    const slender = s.height / Math.max(1, Math.sqrt(Math.max(s.contactArea, 1)));
    if (s.contactArea >= 1 && (slender > 6 || !s.stable) && s.height > 20) {
      out.push({ id: "adhesion", kind: "estimate", severity: "warn", text: !s.stable ? "Its centre of mass is outside what touches the plate: it may tip or come loose as it gets taller." : "Tall for its base: it may wobble or come loose. A brim gives it more grip.", action: { id: "adhesion", label: i.adhesion === "brim" ? "Adhesion settings" : "Add a brim" } });
    }
  }
  if (h?.thickness && h.thickness.t.length > 20) {
    const tw = thinWalls(h.thickness, i.nozzleMm, i.scale);
    if (tw.fraction > 0.01 && tw.min !== null) out.push({ id: "thin", kind: "estimate", severity: tw.fraction > 0.05 ? "warn" : "info", text: `About ${Math.max(1, Math.round(tw.fraction * 100))}% of the surface sits on walls thinner than the ${i.nozzleMm} mm nozzle (thinnest about ${tw.min.toFixed(2)} mm). Those parts may print incompletely or not at all.` });
  }
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((x, y) => order[x.severity] - order[y.severity] || (x.kind === y.kind ? 0 : x.kind === "geometry" ? -1 : 1));
}

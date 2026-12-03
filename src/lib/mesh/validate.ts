import { printableArea, type PrinterProfile } from "@/lib/printers/profile";
import type { Bounds } from "./types";

/**
 * Build-plate checks for Prepare mode, on exact transformed bounds (from each mesh's distinct
 * vertices). Overlap is reported between **bounding boxes**: it means the objects *may*
 * touch, not that they do — confirming an intersection needs a triangle test, which isn't
 * done here, and the wording says so. Nothing is ever moved or changed to clear a warning.
 */
export type PlateIssueCode = "outside_xy" | "excluded_area" | "too_tall" | "below_plate" | "floating" | "bbox_overlap" | "hidden";

export interface PlateIssue {
  code: PlateIssueCode;
  ids: string[];
  message: string;
  severity: "error" | "warn" | "info";
}

const TOL = 0.05; // mm

export function validatePlate(objects: { id: string; name: string; bounds: Bounds; visible: boolean }[], printer: PrinterProfile): PlateIssue[] {
  const pa = printableArea(printer);
  const area = { x0: pa.minX, x1: pa.maxX, y0: pa.minY, y1: pa.maxY };
  const issues: PlateIssue[] = [];
  const vis = objects.filter((o) => o.visible);
  for (const o of vis) {
    const b = o.bounds;
    if (b.min[0] < area.x0 - TOL || b.max[0] > area.x1 + TOL || b.min[1] < area.y0 - TOL || b.max[1] > area.y1 + TOL) {
      issues.push({ code: "outside_xy", ids: [o.id], severity: "error", message: `${o.name} extends outside the ${printer.bedX} × ${printer.bedY} mm printable area.` });
    }
    // Regions the printer must not print in (clips, sensors): checked against the footprint's box,
    // which is conservative — an object whose box overlaps one has to move.
    for (const poly of printer.excluded ?? []) {
      const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
      const ex = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      if (b.min[0] < ex.x1 - TOL && b.max[0] > ex.x0 + TOL && b.min[1] < ex.y1 - TOL && b.max[1] > ex.y0 + TOL) {
        issues.push({ code: "excluded_area", ids: [o.id], severity: "error", message: `${o.name} overlaps an area of ${printer.name}'s bed that can't be printed on (X ${ex.x0}–${ex.x1}, Y ${ex.y0}–${ex.y1} mm).` });
        break;
      }
    }
    if (b.max[2] > printer.maxZ + TOL) issues.push({ code: "too_tall", ids: [o.id], severity: "error", message: `${o.name} is ${(b.max[2]).toFixed(1)} mm tall — over ${printer.name}'s ${printer.maxZ} mm build height.` });
    if (b.min[2] < -TOL) issues.push({ code: "below_plate", ids: [o.id], severity: "error", message: `${o.name} goes ${(-b.min[2]).toFixed(2)} mm below the build plate. Use “Drop to plate”.` });
    else if (b.min[2] > TOL) issues.push({ code: "floating", ids: [o.id], severity: "warn", message: `${o.name} floats ${b.min[2].toFixed(2)} mm above the plate. Drop it unless that's intended (it would print on supports).` });
  }
  for (let i = 0; i < vis.length; i++) {
    for (let j = i + 1; j < vis.length; j++) {
      const a = vis[i].bounds, c = vis[j].bounds;
      if (a.min[0] < c.max[0] - TOL && c.min[0] < a.max[0] - TOL && a.min[1] < c.max[1] - TOL && c.min[1] < a.max[1] - TOL && a.min[2] < c.max[2] - TOL && c.min[2] < a.max[2] - TOL) {
        issues.push({ code: "bbox_overlap", ids: [vis[i].id, vis[j].id], severity: "warn", message: `${vis[i].name} and ${vis[j].name} may overlap (their bounding boxes intersect; the meshes themselves may not touch).` });
      }
    }
  }
  const hidden = objects.filter((o) => !o.visible);
  if (hidden.length) issues.push({ code: "hidden", ids: hidden.map((o) => o.id), severity: "info", message: `${hidden.length} hidden object(s) aren't checked and won't be exported with "all".` });
  return issues;
}

import type { MeshBudget } from "@/lib/mesh/import";
import type { DeviceBudget } from "../budget";

/**
 * Mesh budgets for Prepare mode. Triangles aren't toolpath segments: a mesh costs ~36 bytes
 * per triangle for positions (no stored normals — flat shading derives them), held once on
 * the CPU (for export, measuring and later slicing) and once on the GPU (or its simplified
 * preview). Same device classification as the toolpath budget (src/studio/budget.ts).
 *  - display: triangles drawn before a labelled, simplified preview is used instead;
 *  - max: triangles kept at full detail at all — beyond it a model is refused, never
 *    silently reduced (export and slicing must use the real mesh).
 */
export function meshBudgetFor(b: Pick<DeviceBudget, "device" | "software" | "level" | "override">): MeshBudget {
  let display: number, max: number, file: number;
  if (b.device === "phone") [display, max, file] = [750_000, 3_000_000, 200];
  else if (b.device === "tablet") [display, max, file] = [1_500_000, 6_000_000, 300];
  else [display, max, file] = [3_000_000, 12_000_000, 600];
  if (b.software) display = Math.min(display, 600_000);
  if (b.level === "lower") display = Math.round(display / 2);
  if (b.level === "higher") display = Math.min(max, display * 2);
  if (b.override) display = Math.min(display, b.override);
  return { displayTriangles: display, maxTriangles: max, maxFileBytes: file * 1048576 };
}

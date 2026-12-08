/**
 * Boolean operations and simplification on solids (v2.11). Every result is checked before it is
 * offered: an empty or failed result is an error with the reason, never a silent replacement of
 * the original geometry.
 */
import { SolidError, countParts } from "./bridge";
import type { Kernel, Manifold } from "./kernel";

export type BooleanOp = "union" | "difference" | "intersection";
export const BOOLEAN_LABEL: Record<BooleanOp, string> = { union: "Union", difference: "Difference", intersection: "Intersection" };

export interface BooleanStats { volumeBefore: number; toolVolume: number; volumeAfter: number; triangles: number; parts: number }

/** primary ∘ tools (world frame). The caller owns the result. */
export function booleanOp(k: Kernel, op: BooleanOp, primary: Manifold, tools: Manifold[]): { result: Manifold; stats: BooleanStats } {
  if (!tools.length) throw new SolidError("failed", "Select at least one other object to combine with.");
  const tool = tools.length === 1 ? tools[0] : k.Manifold.union(tools);
  try {
    const before = primary.volume(), tv = tool.volume();
    const overlap = primary.intersect(tool);
    const shared = overlap.volume();
    overlap.delete();
    if (op !== "union" && shared <= 1e-6 * Math.max(before, 1)) {
      throw new SolidError("failed", op === "difference" ? "The objects don't overlap, so nothing would be removed: move the tool into the model first." : "The objects don't overlap, so the intersection would be empty.");
    }
    const result = op === "union" ? primary.add(tool) : op === "difference" ? primary.subtract(tool) : primary.intersect(tool);
    if (result.status() !== "NoError" || result.isEmpty()) {
      result.delete();
      throw new SolidError("failed", "The operation produced no valid solid. The originals are unchanged.");
    }
    return { result, stats: { volumeBefore: before, toolVolume: tv, volumeAfter: result.volume(), triangles: result.numTri(), parts: countParts(result) } };
  } finally {
    if (tool !== tools[0]) tool.delete();
  }
}

export interface SimplifyStats { before: number; after: number; volumeChange: number; sizeChange: number }

/**
 * Fewer triangles within `tolerance` mm of the original surface. Reports the volume and size
 * change, so lost detail is visible before applying.
 */
export function simplifySolid(m: Manifold, tolerance: number): { result: Manifold; stats: SimplifyStats } {
  const result = m.simplify(Math.max(0, tolerance));
  if (result.status() !== "NoError" || result.isEmpty()) { result.delete(); throw new SolidError("failed", "Simplification failed; the model is unchanged."); }
  const b0 = m.boundingBox(), b1 = result.boundingBox();
  const ext = (b: typeof b0) => Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  const v0 = m.volume();
  return {
    result,
    stats: {
      before: m.numTri(), after: result.numTri(),
      volumeChange: v0 > 0 ? (result.volume() - v0) / v0 : 0,
      sizeChange: Math.max(...[0, 1, 2].flatMap((i) => [Math.abs(b1.min[i] - b0.min[i]), Math.abs(b1.max[i] - b0.max[i])])) / Math.max(ext(b0), 1e-9),
    },
  };
}

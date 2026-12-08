import type { Piece } from "@/lib/mesh/edit";
import type { ConnectorReport, ConnectorSpec, SectionLayout, Vec3 } from "@/lib/solid/connectors";
import type { BooleanOp, BooleanStats, SimplifyStats } from "@/lib/solid/ops";
import type { TextCheck, TextDefinition } from "@/lib/solid/text";

/** An object as the solid worker needs it: mesh positions, rotation·scale (row-major), position. */
export interface SolidInput { key: string; positions?: Float32Array; lin: number[]; t: Vec3 }

/** Messages to src/workers/solid.worker.ts (v2.11 solid geometry). */
export type SolidIn =
  | { op: "layout"; jobId: number; obj: SolidInput; normal: Vec3; d: number; count: number; spec: Pick<ConnectorSpec, "kind" | "size" | "clearance"> }
  | { op: "connect"; jobId: number; obj: SolidInput; normal: Vec3; d: number; specs: ConnectorSpec[]; preview: boolean }
  | { op: "boolean"; jobId: number; op2: BooleanOp; primary: SolidInput; tools: SolidInput[] }
  | { op: "text"; jobId: number; def: TextDefinition; target: SolidInput | null; point: Vec3; normal: Vec3; tangent: Vec3; lineWidth: number; layerHeight: number }
  | { op: "simplify"; jobId: number; obj: SolidInput; tolerance: number }
  | { op: "check"; jobId: number; obj: SolidInput };

export interface ConnectResult {
  /** Mesh coordinates of the source object (its rotation and scale still apply). Null in a preview. */
  below: Piece | null;
  above: Piece | null;
  /** Separate dowels, in millimetres, upright at the origin. */
  dowels: Piece[];
  report: ConnectorReport;
}
/** World-frame result (booleans, placed text): a new object with no rotation or scale. */
export interface WorldResult { piece: Piece; stats: BooleanStats | null; check: TextCheck | null }

export interface SolidResult {
  layout: SectionLayout;
  connect: ConnectResult;
  boolean: WorldResult;
  text: WorldResult;
  simplify: { piece: Piece; stats: SimplifyStats };
  check: { solid: true } | { solid: false; message: string };
}

export type SolidOut =
  | { type: "done"; jobId: number; result: unknown }
  | { type: "error"; jobId: number; message: string; kind?: string };

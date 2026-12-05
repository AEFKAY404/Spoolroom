/**
 * Spoolroom's internal mesh representation (Prepare mode). Every importer normalises into
 * this; nothing here is ever uploaded or persisted.
 *
 * Geometry is a triangle soup: `positions` holds 9 floats per triangle (three xyz corners,
 * counter-clockwise seen from outside, millimetres, printer coordinates: X right, Y back,
 * Z up). Normals are not stored: renderers derive flat normals, analysis computes them on
 * demand. Object placement lives in the workspace as a transform — source vertices are
 * never rewritten when an object moves, rotates or scales.
 */
export type MeshFormat = "stl" | "obj" | "3mf" | "generated";

/** Units a file declares (3MF) or that the user chose; STL/OBJ carry none. */
export type SourceUnit = "mm" | "cm" | "m" | "inch" | "ft" | "micron" | "unknown";

export const UNIT_TO_MM: Record<Exclude<SourceUnit, "unknown">, number> = {
  micron: 0.001, mm: 1, cm: 10, m: 1000, inch: 25.4, ft: 304.8,
};

export interface ParsedPart {
  name: string;
  positions: Float32Array;
  /** Units the positions were in before conversion to mm (3MF declares them). */
  unit: SourceUnit;
}

export interface ParseResult {
  format: MeshFormat;
  parts: ParsedPart[];
  warnings: string[];
}

export type Vec3 = [number, number, number];

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** Result of mesh analysis. Checks that are approximations say so. */
export interface MeshAnalysis {
  triangles: number;
  /** Distinct vertex positions (exact float equality — the way STL shares corners). */
  vertices: number;
  bounds: Bounds;
  size: Vec3;
  surfaceAreaMm2: number;
  /** Enclosed volume (signed tetrahedra). Only meaningful when `closed`. */
  volumeMm3: number;
  /** Closed and consistently oriented: every edge shared by exactly two faces, in opposite directions. */
  closed: boolean;
  /** Faces point inwards overall (negative signed volume on a closed mesh). */
  inverted: boolean;
  degenerateTriangles: number;
  /** Triangles dropped at import because a coordinate was NaN/Infinity. */
  invalidTriangles: number;
  /** Edges used by one face only (holes). */
  openEdges: number;
  /** Edges used by more than two faces. */
  nonManifoldEdges: number;
  /** Edges whose two faces traverse it in the same direction (flipped normals). */
  flippedEdges: number;
  /** Connected pieces (by shared vertices). */
  components: number;
}

export interface MeshAsset {
  id: string;
  name: string;
  format: MeshFormat;
  fileName: string;
  sha256: string;
  unit: SourceUnit;
  /** Full-resolution geometry (mm, re-centred so the bounding-box centre is the origin). */
  positions: Float32Array;
  /** Display geometry when the full mesh exceeds the device's display budget; else null. */
  preview: Float32Array | null;
  /** Distinct vertices of `positions` (xyz) — exact transformed bounds without scanning every corner. */
  hull: Float32Array;
  /** What was subtracted to re-centre (the original bounding-box centre, mm). */
  sourceOffset: Vec3;
  analysis: MeshAnalysis;
  warnings: string[];
}

export function boundsOf(p: Float32Array): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  return { min, max };
}

import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { Bounds, Vec3 } from "./types";

/**
 * Object placement in **printer coordinates** (mm; X right, Y back, Z up; origin per the
 * printer profile). Applied scale → rotate (intrinsic XYZ Euler, degrees) → translate, about
 * the mesh's own origin, which import puts at its bounding-box centre. The renderer maps
 * printer space to the scene once (X, Z, −Y), so nothing here knows about Three's Y-up.
 */
export interface Transform {
  position: Vec3;
  rotationDeg: Vec3;
  scale: Vec3;
}

export const IDENTITY_TRANSFORM: Transform = { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };
const D2R = Math.PI / 180;

export function matrixOf(t: Transform, out = new Matrix4()): Matrix4 {
  const q = new Quaternion().setFromEuler(new Euler(t.rotationDeg[0] * D2R, t.rotationDeg[1] * D2R, t.rotationDeg[2] * D2R, "XYZ"));
  return out.compose(new Vector3(...t.position), q, new Vector3(...t.scale));
}

/** Exact axis-aligned bounds of a transformed mesh, from its distinct vertices. */
export function transformedBounds(hull: Float32Array, t: Transform): Bounds {
  const e = matrixOf(t).elements;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < hull.length; i += 3) {
    const x = hull[i], y = hull[i + 1], z = hull[i + 2];
    const X = e[0] * x + e[4] * y + e[8] * z + e[12];
    const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
    const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
    if (X < min[0]) min[0] = X;
    if (Y < min[1]) min[1] = Y;
    if (Z < min[2]) min[2] = Z;
    if (X > max[0]) max[0] = X;
    if (Y > max[1]) max[1] = Y;
    if (Z > max[2]) max[2] = Z;
  }
  return { min, max };
}

export const sizeOf = (b: Bounds): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

/** The same transform moved so its lowest point is on the plate (Z = 0). */
export function dropToPlate(hull: Float32Array, t: Transform): Transform {
  const b = transformedBounds(hull, t);
  return { ...t, position: [t.position[0], t.position[1], t.position[2] - b.min[2]] };
}

const toEulerDeg = (q: Quaternion): Vec3 => {
  const e = new Euler().setFromQuaternion(q, "XYZ");
  const r = (v: number) => {
    const d = Math.round((v / D2R) * 1e6) / 1e6;
    return Object.is(d, -0) ? 0 : d;
  };
  return [r(e.x), r(e.y), r(e.z)];
};

/**
 * Rotates the object so a face — given by its normal in the mesh's own (untransformed)
 * coordinates — points straight down onto the plate, keeping scale and XY position, then
 * drops it to Z = 0. Works for any orientation the object already has.
 */
export function placeOnFace(hull: Float32Array, t: Transform, localNormal: Vec3): Transform {
  const r0 = new Quaternion().setFromEuler(new Euler(t.rotationDeg[0] * D2R, t.rotationDeg[1] * D2R, t.rotationDeg[2] * D2R, "XYZ"));
  // Scale changes how a normal transforms (inverse-transpose); for the direction we need the
  // world-space normal of the scaled-then-rotated mesh.
  const n = new Vector3(localNormal[0] / t.scale[0], localNormal[1] / t.scale[1], localNormal[2] / t.scale[2]).normalize().applyQuaternion(r0);
  const align = new Quaternion().setFromUnitVectors(n, new Vector3(0, 0, -1));
  const rotated: Transform = { ...t, rotationDeg: toEulerDeg(align.multiply(r0)) };
  return dropToPlate(hull, rotated);
}

/** Applies a transform to a triangle soup (export); the source array is not modified. */
export function applyTransform(positions: Float32Array, t: Transform): Float32Array {
  const e = matrixOf(t).elements;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  // A mirrored transform (negative determinant) would flip faces inside-out; keep the winding outward.
  const det = matrixOf(t).determinant();
  if (det < 0) for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) {
    const a = out[i + 3 + k];
    out[i + 3 + k] = out[i + 6 + k];
    out[i + 6 + k] = a;
  }
  return out;
}

/** Validates a scale vector: positive, finite, within sane limits. */
export function validScale(s: Vec3): boolean {
  return s.every((v) => Number.isFinite(v) && v >= 0.001 && v <= 1000);
}

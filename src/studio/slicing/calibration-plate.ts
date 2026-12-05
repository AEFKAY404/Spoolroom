/**
 * A calibration plate's slice (v2.3): the test's settings on top of the user's, and its steps
 * at the model's height (scaled with it). Rebuilt from the plate's record, so it always matches
 * the model on the plate.
 */
import { buildCalibration, type CalibrationTest, type SliceCalibration } from "@/lib/calibration/calibration";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import type { MeshEntity, Plate } from "../scene/workspace";

export interface ResolvedCalibration {
  test: CalibrationTest | null;
  settings: PrintSettings;
  calibration: SliceCalibration | null;
  /** Why this plate can't be sliced as a calibration (shown as a blocker). */
  error: string | null;
  /** The model's height scale (segment heights scale with it). */
  scaleZ: number;
}

export function resolveCalibration(plate: Plate | undefined, meshes: MeshEntity[], settings: PrintSettings): ResolvedCalibration | null {
  const c = plate?.calibration;
  if (!c) return null;
  const obj = meshes.find((m) => m.id === c.objectId && m.visible);
  if (!obj) return null; // the test model was removed: an ordinary plate again
  let test: CalibrationTest;
  try {
    test = buildCalibration(c.kind, c.params, { ...settings, flowRatio: c.baseFlow }, c.printer);
  } catch (e) {
    return { test: null, settings, calibration: null, error: (e as Error).message, scaleZ: 1 };
  }
  const eff = { ...settings, ...test.overrides };
  const [rx, ry] = obj.transform.rotationDeg.map((d) => ((d % 360) + 360) % 360);
  if (Math.min(rx, 360 - rx) > 0.01 || Math.min(ry, 360 - ry) > 0.01)
    return { test, settings: eff, calibration: null, error: `${obj.name} is tilted: its heights no longer match the test. Reset its rotation (turning it around Z is fine).`, scaleZ: 1 };
  const sz = obj.transform.scale[2];
  return { test, settings: eff, calibration: { kind: c.kind, steps: test.steps.map((st) => ({ ...st, z: Math.round(st.z * sz * 1000) / 1000 })) }, error: null, scaleZ: sz };
}

import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { importModel } from "@/lib/mesh/import";
import { type Transform, matrixOf, transformedBounds } from "@/lib/mesh/transform";
import type { MeshAsset } from "@/lib/mesh/types";
import { ModelRenderer, PRINTER_TO_WORLD } from "./model-renderer";

const part = importModel(new Uint8Array(readFileSync("tests/fixtures/models/cube20-binary.stl")), "cube.stl", { displayTriangles: 1e6, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0];
const asset: MeshAsset = { id: "a", name: "cube", format: "stl", fileName: "cube.stl", sha256: "", unit: "unknown", positions: part.positions, preview: null, hull: part.hull, sourceOffset: part.sourceOffset, analysis: part.analysis, warnings: [] };

/** A ray straight down onto printer (x, y), expressed in world space. */
function downRay(x: number, y: number) {
  const from = new THREE.Vector3(x, y, 500).applyMatrix4(PRINTER_TO_WORLD);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(PRINTER_TO_WORLD);
  return new THREE.Raycaster(from, dir);
}

function scene(t: Transform) {
  const r = new ModelRenderer();
  r.addAsset(asset);
  r.sync([{ id: "e", assetId: "a", matrix: matrixOf(t), color: "#888888", visible: true, selected: false, issue: null, bounds: transformedBounds(asset.hull, t) }]);
  r.group.updateMatrixWorld(true);
  return r;
}

describe("model picking and measuring (real mesh intersections, printer coordinates)", () => {
  it("hits the top face of a placed cube at the right height and reports its normal", () => {
    const r = scene({ position: [100, 80, 10], rotationDeg: [0, 0, 0], scale: [1, 1, 1] });
    const hit = r.pick(downRay(103, 84))!;
    expect(hit.entityId).toBe("e");
    expect(hit.point[2]).toBeCloseTo(20, 4);
    expect(hit.point[0]).toBeCloseTo(103, 4);
    expect(hit.normal[2]).toBeCloseTo(1, 4);
    expect(hit.localPoint).toEqual(expect.arrayContaining([expect.closeTo(3, 4), expect.closeTo(4, 4), expect.closeTo(10, 4)]));
    expect(r.pick(downRay(10, 10))).toBeNull();
  });

  it("stays accurate after rotation and non-uniform scale: a stored local point maps to the surface", () => {
    const t: Transform = { position: [110, 110, 0], rotationDeg: [0, 0, 30], scale: [2, 1, 1.5] };
    const r = scene(t);
    const top = transformedBounds(asset.hull, t).max[2];
    const hit = r.pick(downRay(110, 110))!;
    expect(hit.point[2]).toBeCloseTo(top, 4); // 15 (=10 × 1.5) above the centre
    // Re-deriving the world point from the local point + current transform (what the measure tool does) is exact.
    const again = new THREE.Vector3(...hit.localPoint).applyMatrix4(matrixOf(t)).toArray();
    again.forEach((v, i) => expect(v).toBeCloseTo(hit.point[i], 4));
    // Two picks on the top face: their distance is the true distance on the plate.
    const a = r.pick(downRay(105, 110))!.point;
    const b = r.pick(downRay(115, 110))!.point;
    expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeCloseTo(10, 4);
  });

  it("shares one geometry between instances and frees it only when the asset goes", () => {
    const r = new ModelRenderer();
    r.addAsset(asset);
    const inst = (id: string, x: number) => ({ id, assetId: "a", matrix: matrixOf({ position: [x, 50, 10], rotationDeg: [0, 0, 0], scale: [1, 1, 1] }), color: "#888", visible: true, selected: false, issue: null, bounds: { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] } });
    r.sync([inst("e1", 40), inst("e2", 80), inst("e3", 120)]);
    expect(r.instanceCount).toBe(3);
    expect(r.geometryBytes).toBe(part.positions.byteLength); // one buffer, not three
    expect(r.object("e1")!.geometry).toBe(r.object("e3")!.geometry);
    r.sync([inst("e2", 80)]);
    expect(r.instanceCount).toBe(1);
    expect(r.geometryBytes).toBe(part.positions.byteLength); // still used
    r.removeAsset("a");
    expect(r.instanceCount).toBe(0);
    expect(r.geometryBytes).toBe(0);
    r.dispose();
  });
});

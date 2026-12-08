import * as THREE from "three";
import type { VolumeRole } from "../scene/workspace";
import type { MeshAsset, Vec3 } from "@/lib/mesh/types";

/**
 * Draws Prepare-mode models. One BufferGeometry per *asset* (shared by every instance —
 * duplicates never copy vertex buffers), one Mesh per entity carrying only its own matrix.
 * Everything lives in a group whose matrix maps printer coordinates (X right, Y back, Z up)
 * to the scene (X, Z, −Y) — the same mapping the toolpath shaders use — so entity transforms
 * are plain printer-space TRS.
 *
 * Geometry is position-only; flat shading derives face normals in the fragment shader (no
 * normal buffer: saves 36 bytes per triangle). Selection is shown with a tint and a bounds
 * box, never by modifying the mesh.
 */
export type Appearance = "solid" | "wireframe" | "xray" | "normals" | "overhangs";

/** Colour of estimated overhangs (distinct from the orange selection accent). */
export const OVERHANG_COLOR = "#d63384";

export interface ModelInstance {
  id: string;
  assetId: string;
  matrix: THREE.Matrix4;
  color: string;
  visible: boolean;
  selected: boolean;
  /** Plate issue on this object: draws its bounds box in red/amber. */
  issue: "error" | "warn" | null;
  /** Exact transformed bounds (printer coordinates) for the bounds box. */
  bounds: { min: Vec3; max: Vec3 };
  /**
   * A volume of an object: support enforcer/blocker (v2.1), negative volume or modifier (v2.6) —
   * drawn translucent in its role's colour; a part (v2.6) is drawn like the model.
   */
  role?: VolumeRole;
}

export const VOLUME_COLORS: Record<VolumeRole, string> = { "support-enforcer": "#22a55e", "support-blocker": "#e5484d", "negative-volume": "#8e4ec6", "modifier": "#2f80ed", "part": "#9ca3af" };

export interface ModelHit {
  entityId: string;
  /** Hit point in printer coordinates (mm). */
  point: Vec3;
  /** The hit point in the mesh's own (untransformed) coordinates — stays valid when the object moves. */
  localPoint: Vec3;
  /** Face normal in the mesh's own coordinates (unit). */
  localNormal: Vec3;
  /** Face normal in printer coordinates (unit). */
  normal: Vec3;
  /** The hit triangle's three corners in printer coordinates (for highlighting). */
  triangle: [Vec3, Vec3, Vec3];
}

export const PRINTER_TO_WORLD = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);

export class ModelRenderer {
  readonly group = new THREE.Group();
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly meshes = new Map<string, { mesh: THREE.Mesh; box: THREE.Box3Helper; instance: ModelInstance }>();
  private readonly materials = new Map<string, THREE.Material>();
  private appearance: Appearance = "solid";
  /**
   * Overhang view (v1.8): shared uniforms, so changing the threshold or rotating an object
   * recolours every model without rebuilding anything. Faces are tested in world space (printer
   * Z is world Y): a downward face leaning more than the threshold from vertical, above the first
   * layer, is tinted. An estimate from geometry — the slicer decides the real supports.
   */
  private readonly overhang = { uOhSin: { value: Math.sin(Math.PI / 4) }, uOhColor: { value: new THREE.Color(OVERHANG_COLOR) } };
  private readonly marker: THREE.Mesh;
  /** Cut tool (v2.0): the plane, and the clipped preview of the object being cut. */
  private readonly cutPlane: THREE.Mesh;
  private cutClip: { entityId: string; plane: THREE.Plane; material: THREE.Material | null } | null = null;
  private readonly measure: THREE.Group;
  /** v2.11: translucent previews (connectors, boolean and text results), printer coordinates. */
  private readonly ghosts = new THREE.Group();
  /** Triangles currently drawn (preview where used). */
  drawnTriangles = 0;

  constructor() {
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(PRINTER_TO_WORLD);
    this.group.name = "prepare-models";
    // Face highlight (place on face) — one triangle, updated in place.
    const hg = new THREE.BufferGeometry();
    hg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    this.marker = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: "#ff4f12", transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false }));
    this.marker.visible = false;
    this.marker.renderOrder = 10;
    this.marker.frustumCulled = false;
    this.measure = new THREE.Group();
    this.cutPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: "#ff4f12", transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    this.cutPlane.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), new THREE.LineBasicMaterial({ color: "#ff4f12" })));
    this.cutPlane.visible = false;
    this.cutPlane.renderOrder = 9;
    this.ghosts.name = "ghosts";
    this.group.add(this.marker, this.measure, this.cutPlane, this.ghosts);
  }

  addAsset(asset: MeshAsset) {
    if (this.geometries.has(asset.id)) return;
    const g = new THREE.BufferGeometry();
    // The display copy: the preview when the mesh exceeds the budget, else the mesh itself
    // (same typed array, no copy).
    g.setAttribute("position", new THREE.BufferAttribute(asset.preview ?? asset.positions, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    this.geometries.set(asset.id, g);
  }

  removeAsset(id: string) {
    const g = this.geometries.get(id);
    if (!g) return;
    for (const [eid, r] of this.meshes) if (r.instance.assetId === id) this.removeInstance(eid);
    g.dispose();
    this.geometries.delete(id);
  }

  private material(color: string, selected: boolean, role?: ModelInstance["role"]): THREE.Material {
    const key = `${this.appearance}|${color}|${selected}|${role ?? ""}`;
    let m = this.materials.get(key);
    if (!m && role && role !== "part") {
      // Negative volumes read as cut-outs (denser), modifiers as a light tint; both never print.
      const opacity = role === "negative-volume" ? (selected ? 0.55 : 0.4) : selected ? 0.42 : 0.28;
      m = new THREE.MeshBasicMaterial({ color: VOLUME_COLORS[role], transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
      this.materials.set(key, m);
    }
    if (!m) {
      const base = new THREE.Color(color);
      if (this.appearance === "normals") m = new THREE.MeshNormalMaterial({ flatShading: true });
      else if (this.appearance === "overhangs") {
        const sm = new THREE.MeshStandardMaterial({
          color: base, flatShading: true, roughness: 0.62, metalness: 0.04,
          emissive: selected ? new THREE.Color("#ff4f12") : new THREE.Color(0), emissiveIntensity: selected ? 0.12 : 0,
        });
        sm.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, this.overhang);
          sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vOhWorld;")
            .replace("#include <project_vertex>", "#include <project_vertex>\nvOhWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
          sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vOhWorld;\nuniform float uOhSin;\nuniform vec3 uOhColor;")
            .replace("#include <color_fragment>", `#include <color_fragment>
              vec3 ohN = normalize(cross(dFdx(vOhWorld), dFdy(vOhWorld)));
              float ohDown = -ohN.y;
              if (ohDown > uOhSin && vOhWorld.y > 0.2) {
                float k = 0.65 + 0.35 * clamp((ohDown - uOhSin) / max(1.0 - uOhSin, 1e-3), 0.0, 1.0);
                diffuseColor.rgb = mix(diffuseColor.rgb, uOhColor, k);
              }`);
        };
        sm.customProgramCacheKey = () => "spoolroom-overhangs";
        m = sm;
      } else
        m = new THREE.MeshStandardMaterial({
          color: base, flatShading: true, roughness: 0.62, metalness: 0.04,
          emissive: selected ? new THREE.Color("#ff4f12") : new THREE.Color(0), emissiveIntensity: selected ? 0.22 : 0,
          wireframe: this.appearance === "wireframe",
          transparent: this.appearance === "xray", opacity: this.appearance === "xray" ? 0.35 : 1, depthWrite: this.appearance !== "xray",
          side: this.appearance === "xray" ? THREE.DoubleSide : THREE.FrontSide,
        });
      this.materials.set(key, m);
    }
    return m;
  }

  setAppearance(a: Appearance) {
    if (a === this.appearance) return;
    this.appearance = a;
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
    for (const r of this.meshes.values()) r.mesh.material = this.material(r.instance.color, r.instance.selected, r.instance.role);
  }

  /**
   * Shows the cut plane (printer coordinates; the plane is the pose's local XY, normal +Z) and,
   * when only one side is kept, clips the other side of that object from view.
   */
  setCut(cut: { entityId: string; position: Vec3; quaternion: [number, number, number, number]; size: number; keep: "both" | "below" | "above" } | null) {
    if (this.cutClip) {
      const r = this.meshes.get(this.cutClip.entityId);
      if (r) r.mesh.material = this.material(r.instance.color, r.instance.selected);
      this.cutClip.material?.dispose();
    }
    this.cutClip = null;
    if (!cut) { this.cutPlane.visible = false; return; }
    this.cutPlane.position.set(...cut.position);
    this.cutPlane.quaternion.set(...cut.quaternion);
    this.cutPlane.scale.set(cut.size, cut.size, 1);
    this.cutPlane.visible = true;
    this.cutPlane.updateMatrixWorld(true);
    if (cut.keep !== "both") {
      // World-space plane (clipping works in world coordinates): keep the chosen side.
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.cutPlane.quaternion);
      if (cut.keep === "above") n.multiplyScalar(1); else n.multiplyScalar(-1);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...cut.position)).applyMatrix4(PRINTER_TO_WORLD);
      this.cutClip = { entityId: cut.entityId, plane, material: null };
      this.applyClip();
    }
  }
  private applyClip() {
    if (!this.cutClip) return;
    const r = this.meshes.get(this.cutClip.entityId);
    if (!r) return;
    // One private material copy: shared materials must not clip other objects.
    if (!this.cutClip.material) {
      const m = this.material(r.instance.color, r.instance.selected).clone();
      m.clippingPlanes = [this.cutClip.plane];
      if ("side" in m) (m as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      this.cutClip.material = m;
    }
    r.mesh.material = this.cutClip.material;
  }

  /** Overhang threshold in degrees from vertical (the print settings' convention). */
  setOverhangThreshold(deg: number) {
    this.overhang.uOhSin.value = Math.sin((Math.max(0, Math.min(89, deg)) * Math.PI) / 180);
  }

  /** Reconciles drawn objects with the given instances (adds, updates, removes). */
  sync(instances: ModelInstance[]) {
    const seen = new Set<string>();
    let tris = 0;
    for (const inst of instances) {
      const g = this.geometries.get(inst.assetId);
      if (!g) continue;
      seen.add(inst.id);
      let r = this.meshes.get(inst.id);
      if (!r) {
        const mesh = new THREE.Mesh(g, this.material(inst.color, inst.selected, inst.role));
        mesh.matrixAutoUpdate = false;
        mesh.userData.entityId = inst.id;
        mesh.castShadow = false;
        const box = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color("#ff4f12"));
        (box.material as THREE.LineBasicMaterial).depthTest = false;
        box.renderOrder = 6;
        this.group.add(mesh, box);
        r = { mesh, box, instance: inst };
        this.meshes.set(inst.id, r);
      }
      r.instance = inst;
      r.mesh.matrix.copy(inst.matrix);
      r.mesh.matrixWorldNeedsUpdate = true;
      r.mesh.visible = inst.visible;
      r.mesh.material = this.material(inst.color, inst.selected, inst.role);
      r.mesh.renderOrder = inst.role && inst.role !== "part" ? 5 : 0;
      r.box.box.set(new THREE.Vector3(...inst.bounds.min), new THREE.Vector3(...inst.bounds.max));
      r.box.visible = inst.visible && (inst.selected || inst.issue !== null);
      (r.box.material as THREE.LineBasicMaterial).color.set(inst.issue === "error" ? "#dc2626" : inst.issue === "warn" ? "#d97706" : "#ff4f12");
      if (inst.visible) tris += (g.getAttribute("position").count / 3) | 0;
    }
    for (const id of [...this.meshes.keys()]) if (!seen.has(id)) this.removeInstance(id);
    this.drawnTriangles = tris;
    this.applyClip();
  }

  private removeInstance(id: string) {
    const r = this.meshes.get(id);
    if (!r) return;
    r.mesh.removeFromParent();
    r.box.removeFromParent();
    r.box.geometry.dispose();
    (r.box.material as THREE.Material).dispose();
    this.meshes.delete(id);
  }

  /**
   * v2.11: material thickness at a surface point (printer coordinates): the distance along the
   * inward normal to the next surface of the same object. Approximate (one ray); null when the ray
   * finds no opposite surface (open mesh).
   */
  thicknessAt(entityId: string, point: Vec3, normal: Vec3): number | null {
    const r = this.meshes.get(entityId);
    if (!r) return null;
    const p = new THREE.Vector3(...point).applyMatrix4(PRINTER_TO_WORLD);
    const n = new THREE.Vector3(...normal).negate().transformDirection(PRINTER_TO_WORLD);
    const ray = new THREE.Raycaster(p.clone().addScaledVector(n, 1e-3), n, 0, 1e5);
    const side = (r.mesh.material as THREE.Material).side;
    (r.mesh.material as THREE.Material).side = THREE.DoubleSide;
    r.mesh.updateMatrixWorld(true);
    const hits = ray.intersectObject(r.mesh, false);
    (r.mesh.material as THREE.Material).side = side;
    const h = hits.find((x) => x.distance > 1e-3);
    return h ? h.distance : null;
  }

  /** Raycasts visible models (on demand — clicks and throttled hovers, never every frame). */
  pick(raycaster: THREE.Raycaster): ModelHit | null {
    const targets = [...this.meshes.values()].filter((r) => r.mesh.visible).map((r) => r.mesh);
    const hit = raycaster.intersectObjects(targets, false)[0];
    if (!hit || !hit.face) return null;
    const mesh = hit.object as THREE.Mesh;
    const toPrinter = new THREE.Matrix4().copy(PRINTER_TO_WORLD).invert();
    const p = hit.point.clone().applyMatrix4(toPrinter);
    const inv = mesh.matrix.clone().invert();
    const local = p.clone().applyMatrix4(inv);
    const pos = (mesh.geometry.getAttribute("position") as THREE.BufferAttribute);
    const corner = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const a = corner(hit.face.a), b = corner(hit.face.b), c = corner(hit.face.c);
    const ln = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrix);
    const wn = ln.clone().applyMatrix3(nm).normalize();
    const tri = [a, b, c].map((v) => v.applyMatrix4(mesh.matrix).toArray() as Vec3) as [Vec3, Vec3, Vec3];
    return { entityId: mesh.userData.entityId, point: p.toArray() as Vec3, localPoint: local.toArray() as Vec3, localNormal: ln.toArray() as Vec3, normal: wn.toArray() as Vec3, triangle: tri };
  }

  /** Highlights a triangle (printer coordinates), or hides the highlight. */
  highlight(tri: [Vec3, Vec3, Vec3] | null) {
    if (!tri) {
      this.marker.visible = false;
      return;
    }
    const attr = this.marker.geometry.getAttribute("position") as THREE.BufferAttribute;
    // Nudge slightly along the normal so it isn't z-fighting with the surface.
    const [a, b, c] = tri.map((v) => new THREE.Vector3(...v));
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize().multiplyScalar(0.05);
    [a, b, c].forEach((v, i) => attr.setXYZ(i, v.x + n.x, v.y + n.y, v.z + n.z));
    attr.needsUpdate = true;
    this.marker.geometry.computeBoundingSphere();
    this.marker.visible = true;
  }

  /**
   * Shows preview geometry (printer coordinates), replacing the previous set: `solid` previews
   * are opaque-ish (a result to look at), the others translucent (what will be added or removed).
   * One BufferGeometry per preview, disposed when replaced.
   */
  setGhosts(ghosts: { positions: Float32Array; color?: string; solid?: boolean }[]) {
    for (const c of [...this.ghosts.children]) {
      c.removeFromParent();
      const o = c as THREE.Mesh;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    for (const g of ghosts) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: g.color ?? "#ff4f12", transparent: true, opacity: g.solid ? 0.92 : 0.55, roughness: 0.6, depthWrite: !!g.solid, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = g.solid ? 2 : 8;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      this.ghosts.add(mesh);
    }
  }

  /** Draws measurement points and the line between them (printer coordinates). */
  setMeasure(points: Vec3[]) {
    for (const c of [...this.measure.children]) {
      c.removeFromParent();
      const o = c as THREE.Mesh | THREE.Line;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    const mat = () => new THREE.MeshBasicMaterial({ color: "#ff4f12", depthTest: false });
    for (const p of points) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 12), mat());
      s.position.set(...p);
      s.renderOrder = 11;
      this.measure.add(s);
    }
    if (points.length === 2) {
      const g = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p)));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: "#ff4f12", depthTest: false }));
      line.renderOrder = 11;
      this.measure.add(line);
    }
  }

  /** The Object3D for an entity (the transform gizmo attaches to it). */
  object(id: string): THREE.Mesh | null {
    return this.meshes.get(id)?.mesh ?? null;
  }

  get geometryBytes() {
    let n = 0;
    for (const g of this.geometries.values()) n += (g.getAttribute("position") as THREE.BufferAttribute).array.byteLength;
    return n;
  }
  get instanceCount() {
    return this.meshes.size;
  }

  dispose() {
    for (const id of [...this.meshes.keys()]) this.removeInstance(id);
    for (const g of this.geometries.values()) g.dispose();
    this.geometries.clear();
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
    this.setMeasure([]);
    this.setGhosts([]);
    this.marker.geometry.dispose();
    (this.marker.material as THREE.Material).dispose();
  }
}

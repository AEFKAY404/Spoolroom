/**
 * The award renderer: one WebGL renderer, one award model at a time.
 *
 * Adapted from the award package's playground viewer (viewer.mjs, industrial-viewer.mjs and
 * environments/studio.mjs) onto the app's own three.js dependency; nothing is vendored. The
 * authored PBR materials are kept as loaded. The models are glTF Y-up and are turned +90° about X
 * so the authored face is on +Z, as the package specifies. Loaded lazily (dynamic import) only by
 * the award inspector, reveal and card studio; dispose() frees the GPU context.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { RevealKind } from "./awards";

export type Lighting = "Studio" | "Raking light" | "Softbox";
export interface Angle { yaw: number; pitch: number }

const PROFILES: Record<Lighting, { exposure: number; environment: number; key: number; rim: number; yaw: number }> = {
  Studio: { exposure: 1.08, environment: 1.05, key: 1.7, rim: 2.0, yaw: -0.2 },
  "Raking light": { exposure: 1.02, environment: 0.66, key: 2.5, rim: 2.8, yaw: 1.25 },
  Softbox: { exposure: 1.12, environment: 1.45, key: 1.2, rim: 1.15, yaw: -0.45 },
};

interface Part { node: THREE.Object3D; base: THREE.Vector3; yaw: number }
type Lit = THREE.MeshStandardMaterial & { clearcoat?: number };
interface Original { color: THREE.Color; metalness: number; roughness: number; clearcoat?: number }

function disposeModel(model: THREE.Object3D | null) {
  if (!model) return;
  const materials = new Set<THREE.Material>(), geometries = new Set<THREE.BufferGeometry>();
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) geometries.add(m.geometry);
    if (m.material) for (const x of Array.isArray(m.material) ? m.material : [m.material]) materials.add(x);
  });
  for (const m of materials) {
    for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
    m.dispose();
  }
  for (const g of geometries) g.dispose();
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch { return false; }
}

export class AwardViewer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 30);
  private turntable = new THREE.Group();
  private loader = new GLTFLoader();
  private env: THREE.WebGLRenderTarget;
  private key = new THREE.DirectionalLight(0xffe7cf, 1.7);
  private rim = new THREE.DirectionalLight(0xc6dfff, 2);
  private model: THREE.Object3D | null = null;
  private materials = new Map<Lit, Original>();
  private parts: Part[] = [];
  private request = 0;
  private size = [0, 0];
  loadedUrl: string | null = null;

  constructor(canvas?: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    Object.assign(this.renderer.domElement.style, { width: "100%", height: "100%", display: "block" });
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    this.camera.position.z = 8;
    this.turntable.rotation.order = "YXZ";
    this.scene.add(this.turntable);
    const room = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = pmrem.fromScene(room, 0.045);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.env.texture;
    this.key.position.set(-3, 4, 6);
    this.rim.position.set(4, 1, -1);
    this.scene.add(this.key, this.rim);
  }

  async load(url: string): Promise<boolean> {
    if (this.loadedUrl === url && this.model) return true;
    const request = ++this.request;
    this.clearModel();
    const gltf = await this.loader.loadAsync(url);
    if (request !== this.request) { disposeModel(gltf.scene); return false; }
    this.model = gltf.scene;
    this.model.rotation.x = Math.PI / 2;
    this.model.traverse((o) => {
      const mat = (o as THREE.Mesh).material as Lit | undefined;
      if (mat && !Array.isArray(mat) && mat.color && !this.materials.has(mat)) {
        this.materials.set(mat, { color: mat.color.clone(), metalness: mat.metalness, roughness: mat.roughness, clearcoat: mat.clearcoat });
      }
      if (o.userData.explode || o.userData.finishOnly) this.parts.push({ node: o, base: o.position.clone(), yaw: o.rotation.y });
    });
    this.turntable.add(this.model);
    this.loadedUrl = url;
    return true;
  }

  /** Earned: the authored finish. Unearned: the package's neutral prototype finish for Series 03. */
  setFinish(earned: boolean) {
    for (const [m, o] of this.materials) {
      m.color.copy(o.color);
      m.metalness = o.metalness;
      m.roughness = o.roughness;
      if (o.clearcoat !== undefined) m.clearcoat = o.clearcoat;
      if (earned) continue;
      if (/Ceramic|orange|yellow|alloy|cobalt|Brass|Copper/i.test(m.name)) {
        m.color.setHex(0xa3a4a0);
        m.metalness = 0.82;
        m.roughness = 0.48;
      } else m.roughness = Math.max(0.38, o.roughness);
      if (m.clearcoat !== undefined) m.clearcoat = 0;
    }
  }

  private place({ node, base, yaw }: Part, amount: number, unfinished: boolean, turn = 0) {
    node.position.copy(base);
    const off = node.userData.explode as number[] | undefined;
    if (off) {
      node.position.x += off[0] * amount;
      node.position.y += off[2] * amount;
      node.position.z -= off[1] * amount;
    }
    node.rotation.y = yaw + turn;
    node.visible = !unfinished || !node.userData.finishOnly;
  }

  /** Mechanical separation (0 = assembled) for the exploded view. */
  setAssembly(amount: number, unfinished: boolean) {
    for (const p of this.parts) this.place(p, amount, unfinished);
  }

  /** One frame of the authored reveal, time 0…1. Returns whether the finish is shown yet. */
  setReveal(kind: RevealKind, time: number): boolean {
    const count = this.parts.length;
    this.parts.forEach((part, index) => {
      const name = part.node.name;
      if (kind === "cut") {
        const range = /half|jaw|case/i.test(name) ? 1.48 : 0.46;
        this.place(part, range * Math.sin(Math.PI * time) ** 1.5, false);
        return;
      }
      const layer = Number(name.match(/layer (\d+)$/i)?.[1] || 0);
      let delay = (index * 0.24) / count;
      if (kind === "stack") delay = layer * 0.052;
      if (kind === "open" && /core|web|plenum/i.test(name)) delay = 0.3;
      if (kind === "lift" && /deck|platform|upper/i.test(name)) delay = 0.33;
      if (kind === "converge" && /throat|perimeter/i.test(name)) delay = 0;
      const progress = Math.max(0, Math.min(1, (time - delay) / (1 - delay)));
      const distance = 1.4 * (1 - progress) ** 2.35;
      const turn = kind === "lift" || kind === "mastery" ? distance * 0.067 * (index % 2 ? 1 : -1) : 0;
      this.place(part, distance, time < 0.57, turn);
    });
    return kind === "cut" || time > 0.57;
  }

  render(width: number, height: number, scale: number, angle: Angle, lighting: Lighting = "Studio", sweep = 0): HTMLCanvasElement {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (this.size[0] !== width || this.size[1] !== height) {
      this.size = [width, height];
      this.renderer.setSize(width, height, false);
    }
    const half = scale / 2;
    const x = half * Math.max(1, width / height), y = half * Math.max(1, height / width);
    Object.assign(this.camera, { left: -x, right: x, top: y, bottom: -y });
    this.camera.updateProjectionMatrix();
    this.turntable.rotation.set(angle.pitch, angle.yaw, 0);
    const p = PROFILES[lighting];
    this.renderer.toneMappingExposure = p.exposure;
    this.scene.environmentIntensity = p.environment;
    this.scene.environmentRotation.y = p.yaw + sweep * 0.45;
    this.key.position.x = (lighting === "Raking light" ? -6 : -3) + sweep * 6;
    this.key.intensity = p.key + sweep * 0.35;
    this.rim.intensity = p.rim;
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  private clearModel() {
    if (!this.model) return;
    this.turntable.remove(this.model);
    disposeModel(this.model);
    this.model = null;
    this.loadedUrl = null;
    this.materials.clear();
    this.parts = [];
  }

  dispose() {
    this.request++;
    this.clearModel();
    this.env.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** Named inspection views, from the package playground. */
export const VIEWS: Record<"quarter" | "front" | "side" | "rear" | "macro", Angle> = {
  quarter: { yaw: -0.38, pitch: 0.29 },
  front: { yaw: 0, pitch: 0 },
  side: { yaw: -Math.PI / 2, pitch: 0 },
  rear: { yaw: Math.PI - 0.19, pitch: 0.16 },
  macro: { yaw: -0.51, pitch: 0.33 },
};

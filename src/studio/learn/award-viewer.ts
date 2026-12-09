/**
 * The award renderer: one WebGL renderer, one award model at a time.
 *
 * Adapted from the award package's playground viewer (playground/viewer.mjs and
 * environments/studio.mjs) onto the app's own three.js dependency; nothing is vendored. The
 * authored PBR materials are kept as loaded; "unearned" applies the package's muted titanium
 * finish (luminance-guided grey, metalness .68, roughness .46, faint coat). The models are glTF
 * Y-up and are turned +90° about X so the authored face is on +Z, as the package specifies.
 * Loaded lazily (dynamic import) only by the inspector and the reveal; dispose() frees the GPU.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export interface Angle { yaw: number; pitch: number }
export interface Muted { metalness: number; roughness: number; coat: number }
export const DEFAULT_MUTED: Muted = { metalness: .68, roughness: .46, coat: .08 };

// The package's "Studio" lighting profile.
const STUDIO = { exposure: 1.08, environment: 1.05, key: 1.7, rim: 2.0, yaw: -.2 };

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
  private request = 0;
  private size = [0, 0];
  loadedUrl: string | null = null;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true });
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
    });
    this.turntable.add(this.model);
    this.loadedUrl = url;
    return true;
  }

  /** Earned: the authored finish. Unearned: the package's muted titanium, guided by each material's luminance. */
  setFinish(earned: boolean, muted: Muted = DEFAULT_MUTED) {
    for (const [m, o] of this.materials) {
      m.color.copy(o.color);
      m.metalness = o.metalness;
      m.roughness = o.roughness;
      if (o.clearcoat !== undefined) m.clearcoat = o.clearcoat;
      if (earned) continue;
      const v = .069 + .29 * (.2126 * o.color.r + .7152 * o.color.g + .0722 * o.color.b);
      m.color.setRGB(v * .95, v * .97, v * 1.08);
      m.metalness = muted.metalness;
      m.roughness = muted.roughness;
      if (o.clearcoat !== undefined) m.clearcoat = muted.coat;
    }
  }

  /**
   * One frame. `reveal` is the package's unlock motion: `shift` turns the award and sweeps the key
   * light across its face, `scale` grows it into place.
   */
  render(width: number, height: number, scale: number, angle: Angle, reveal = { shift: 0, scale: 1 }): HTMLCanvasElement {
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
    this.turntable.rotation.set(angle.pitch, angle.yaw + reveal.shift, 0);
    this.turntable.scale.setScalar(reveal.scale);
    this.turntable.position.y = reveal.shift * .18;
    const sweep = reveal.shift;
    this.renderer.toneMappingExposure = STUDIO.exposure;
    this.scene.environmentIntensity = STUDIO.environment;
    this.scene.environmentRotation.y = STUDIO.yaw + sweep * .45;
    this.key.position.x = -3 + sweep * 6;
    this.key.intensity = STUDIO.key + sweep * .35;
    this.rim.intensity = STUDIO.rim;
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
  }

  dispose() {
    this.request++;
    this.clearModel();
    this.env.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** The package's reveal curve: t in 0…1 → shift and scale (1.2 s in the package). */
export function revealAt(t: number) {
  const eased = 1 - Math.pow(1 - t, 3);
  return { shift: -.56 * (1 - eased) + .18 * Math.sin(Math.PI * t), scale: .87 + .13 * eased, opacity: Math.min(1, t * 3.3) };
}
export const REVEAL_MS = 1200;

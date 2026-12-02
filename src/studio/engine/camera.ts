import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export type ViewPreset = "iso" | "top" | "front" | "right" | "left" | "back" | "bottom";
export type NavTool = "orbit" | "pan" | "zoom";

/**
 * Perspective/orthographic cameras sharing one OrbitControls (mouse: left orbit, right
 * pan, wheel zoom; touch: one-finger orbit, two-finger pinch-zoom + pan). Presets and
 * "fit" frame a world-space box. Emits `onChange` so the engine can render on demand.
 */
export class CameraController {
  readonly perspective: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  readonly controls: OrbitControls;
  camera: THREE.Camera;
  private aspect = 1;

  constructor(dom: HTMLElement, private readonly onChange: () => void) {
    this.perspective = new THREE.PerspectiveCamera(38, 1, 0.5, 20000);
    this.ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, -20000, 20000);
    this.camera = this.perspective;
    this.controls = new OrbitControls(this.perspective, dom);
    // Inertia after a drag is motion the user didn't ask for: off with reduced motion.
    // (Preset views and "fit" already jump without animation.)
    this.controls.enableDamping = typeof matchMedia === "undefined" || !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.maxPolarAngle = Math.PI; // allow looking from below (bottom view)
    this.controls.addEventListener("change", this.onChange);
  }

  get isOrtho() {
    return this.camera === this.ortho;
  }

  resize(width: number, height: number) {
    this.aspect = width / Math.max(height, 1);
    this.perspective.aspect = this.aspect;
    this.perspective.updateProjectionMatrix();
    this.syncOrtho();
  }

  /** Keeps the orthographic frustum matched to what the perspective camera sees at the target. */
  private syncOrtho() {
    const dist = this.perspective.position.distanceTo(this.controls.target);
    const h = 2 * dist * Math.tan(THREE.MathUtils.degToRad(this.perspective.fov / 2));
    this.ortho.left = (-h * this.aspect) / 2;
    this.ortho.right = (h * this.aspect) / 2;
    this.ortho.top = h / 2;
    this.ortho.bottom = -h / 2;
    this.ortho.updateProjectionMatrix();
  }

  setProjection(ortho: boolean) {
    if (ortho === this.isOrtho) return;
    if (ortho) {
      this.syncOrtho();
      this.ortho.position.copy(this.perspective.position);
      this.ortho.quaternion.copy(this.perspective.quaternion);
      this.ortho.zoom = 1;
      this.ortho.updateProjectionMatrix();
      this.camera = this.ortho;
    } else {
      // Carry the orthographic zoom back into perspective distance.
      const dir = this.ortho.position.clone().sub(this.controls.target);
      dir.multiplyScalar(1 / this.ortho.zoom);
      this.perspective.position.copy(this.controls.target).add(dir);
      this.perspective.quaternion.copy(this.ortho.quaternion);
      this.camera = this.perspective;
    }
    this.controls.object = this.camera;
    this.controls.update();
    this.onChange();
  }

  setTool(tool: NavTool) {
    const b = THREE.MOUSE;
    const action = tool === "pan" ? b.PAN : tool === "zoom" ? b.DOLLY : b.ROTATE;
    this.controls.mouseButtons = { LEFT: action, MIDDLE: b.DOLLY, RIGHT: tool === "orbit" ? b.PAN : b.ROTATE };
    this.controls.touches = { ONE: tool === "pan" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }

  /** Frames a world-space box from a preset direction. */
  frame(box: THREE.Box3, preset: ViewPreset = "iso") {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 5);
    const fov = THREE.MathUtils.degToRad(this.perspective.fov);
    const dist = (radius / Math.sin(fov / 2)) * (this.aspect < 1 ? 1.25 / this.aspect : 1.05);
    const dir: Record<ViewPreset, THREE.Vector3> = {
      iso: new THREE.Vector3(0.62, 0.58, 0.84),
      top: new THREE.Vector3(0, 1, 0.0001),
      bottom: new THREE.Vector3(0, -1, 0.0001),
      front: new THREE.Vector3(0, 0.0001, 1),
      back: new THREE.Vector3(0, 0.0001, -1),
      right: new THREE.Vector3(1, 0.0001, 0),
      left: new THREE.Vector3(-1, 0.0001, 0),
    };
    const pos = center.clone().add(dir[preset].clone().normalize().multiplyScalar(dist));
    this.controls.target.copy(center);
    this.perspective.position.copy(pos);
    this.perspective.lookAt(center);
    this.ortho.position.copy(pos);
    this.ortho.lookAt(center);
    this.ortho.zoom = 1;
    this.syncOrtho();
    this.controls.update();
    this.onChange();
  }

  /** Moves the camera to look along a direction (used by the view cube), keeping distance. */
  lookFrom(direction: THREE.Vector3) {
    const t = this.controls.target;
    const dist = this.camera.position.distanceTo(t);
    const pos = t.clone().add(direction.clone().normalize().multiplyScalar(dist));
    this.camera.position.copy(pos);
    this.camera.lookAt(t);
    this.controls.update();
    this.onChange();
  }

  update(): boolean {
    return this.controls.update();
  }

  dispose() {
    this.controls.removeEventListener("change", this.onChange);
    this.controls.dispose();
  }
}

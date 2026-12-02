import * as THREE from "three";
import type { ViewPreset } from "./camera";

const FACES: { label: string; preset: ViewPreset; dir: [number, number, number] }[] = [
  { label: "RIGHT", preset: "right", dir: [1, 0, 0] },
  { label: "LEFT", preset: "left", dir: [-1, 0, 0] },
  { label: "TOP", preset: "top", dir: [0, 1, 0] },
  { label: "BOTTOM", preset: "bottom", dir: [0, -1, 0] },
  { label: "FRONT", preset: "front", dir: [0, 0, 1] },
  { label: "BACK", preset: "back", dir: [0, 0, -1] },
];

function faceTexture(label: string, dark: boolean) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = dark ? "#232320" : "#fbfaf7";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = dark ? "#4a4943" : "#c9c5ba";
  g.lineWidth = 6;
  g.strokeRect(3, 3, 122, 122);
  g.fillStyle = dark ? "#d8d6cf" : "#3b3a35";
  g.font = "600 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, 64, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Orientation cube drawn in a corner viewport. It mirrors the main camera's rotation;
 * clicking a face returns that face's view preset.
 */
export class ViewCube {
  readonly size = 92;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, 0.1, 10);
  private readonly cube: THREE.Mesh;
  private readonly ray = new THREE.Raycaster();
  private hovered = -1;

  constructor(dark: boolean) {
    const mats = FACES.map((f) => new THREE.MeshBasicMaterial({ map: faceTexture(f.label, dark) }));
    this.cube = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), mats);
    this.scene.add(this.cube);
    const axes = new THREE.AxesHelper(1.25);
    axes.position.set(-0.8, -0.8, 0.8);
    this.scene.add(axes);
  }

  setTheme(dark: boolean) {
    const mats = this.cube.material as THREE.MeshBasicMaterial[];
    mats.forEach((m, i) => {
      m.map?.dispose();
      m.map = faceTexture(FACES[i].label, dark);
      m.needsUpdate = true;
    });
  }

  /** Viewport rect (CSS px, bottom-left origin as WebGL expects) for a canvas size. */
  rect(width: number, _height: number) {
    void _height;
    return { x: width - this.size - 12, y: 12, w: this.size, h: this.size };
  }

  render(renderer: THREE.WebGLRenderer, main: THREE.Camera, width: number, height: number) {
    const r = this.rect(width, height);
    const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(main.quaternion);
    this.camera.position.copy(dir.multiplyScalar(4));
    this.camera.quaternion.copy(main.quaternion);
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, r.y, r.w, r.h);
    renderer.setViewport(r.x, r.y, r.w, r.h);
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
  }

  /** Hit-test in CSS px from the canvas's top-left. Returns a preset when a face is hit. */
  pick(px: number, py: number, width: number, height: number): ViewPreset | null {
    const r = this.rect(width, height);
    const yFromBottom = height - py;
    if (px < r.x || px > r.x + r.w || yFromBottom < r.y || yFromBottom > r.y + r.h) return null;
    const ndc = new THREE.Vector2(((px - r.x) / r.w) * 2 - 1, ((yFromBottom - r.y) / r.h) * 2 - 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.intersectObject(this.cube)[0];
    if (!hit || hit.face == null) return null;
    return FACES[hit.face.materialIndex]?.preset ?? null;
  }

  hover(px: number, py: number, width: number, height: number): boolean {
    const p = this.pick(px, py, width, height);
    const idx = p ? FACES.findIndex((f) => f.preset === p) : -1;
    if (idx === this.hovered) return false;
    const mats = this.cube.material as THREE.MeshBasicMaterial[];
    mats.forEach((m, i) => m.color.set(i === idx ? "#ffc9b3" : "#ffffff"));
    this.hovered = idx;
    return true;
  }

  dispose() {
    (this.cube.material as THREE.MeshBasicMaterial[]).forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
    this.cube.geometry.dispose();
  }
}

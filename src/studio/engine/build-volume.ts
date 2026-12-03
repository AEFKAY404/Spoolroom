import * as THREE from "three";
import { type PrinterProfile, printableArea } from "@/lib/printers/profile";

export interface StudioTheme {
  background: string;
  bed: string;
  gridMinor: string;
  gridMajor: string;
  outline: string;
  text: string;
  travel: string;
}

export const THEMES: Record<"light" | "dark", StudioTheme> = {
  light: { background: "#e6e4de", bed: "#d6d3ca", gridMinor: "#c4c0b5", gridMajor: "#aca79a", outline: "#8c877a", text: "#3b3a35", travel: "#2f5bd3" },
  dark: { background: "#101010", bed: "#1d1d1b", gridMinor: "#2a2a27", gridMajor: "#3b3a35", outline: "#5d5b55", text: "#cfcdc5", travel: "#7aa2ff" },
};

const w = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

function textSprite(text: string, color: string, size = 6) {
  const font = "600 84px ui-monospace, SFMono-Regular, Menlo, monospace";
  const c = document.createElement("canvas");
  const measure = c.getContext("2d")!;
  measure.font = font;
  // Canvas as wide as the text (labels like "220×220" were clipped on a fixed square).
  const width = Math.max(128, Math.ceil(measure.measureText(text).width / 32) * 32 + 32);
  c.width = width;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = color;
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, width / 2, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set((size * width) / 128, size, 1);
  s.userData.aspect = width / 128;
  s.renderOrder = 10;
  return s;
}

/**
 * The virtual printer: bed plate, 10/50 mm grid, origin, X/Y/Z axes and the build-volume
 * outline, all from the selected profile. Rebuilt only when the profile or theme changes.
 */
export class BuildVolume {
  readonly group = new THREE.Group();
  readonly grid = new THREE.Group();
  readonly volume = new THREE.Group();

  constructor() {
    this.group.add(this.grid, this.volume);
  }

  update(p: PrinterProfile, theme: StudioTheme) {
    this.dispose();
    const a = printableArea(p);
    const { minX, maxX, minY, maxY, maxZ } = a;

    // Bed plate, 1 mm below Z0 so toolpaths at Z0 never z-fight with it.
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(p.bedX, 1, p.bedY),
      new THREE.MeshBasicMaterial({ color: theme.bed }),
    );
    plate.position.copy(w((minX + maxX) / 2, (minY + maxY) / 2, -0.55));
    this.group.add(plate);

    // Grid: minor every 10 mm, major every 50 mm, aligned to the G-code origin.
    const minor: number[] = [];
    const major: number[] = [];
    const lineX = (x: number, arr: number[]) => arr.push(x, 0.01, -minY, x, 0.01, -maxY);
    const lineY = (y: number, arr: number[]) => arr.push(minX, 0.01, -y, maxX, 0.01, -y);
    for (let x = Math.ceil(minX / 10) * 10; x <= maxX + 1e-6; x += 10) lineX(x, Math.abs(x % 50) < 1e-6 ? major : minor);
    for (let y = Math.ceil(minY / 10) * 10; y <= maxY + 1e-6; y += 10) lineY(y, Math.abs(y % 50) < 1e-6 ? major : minor);
    for (const [arr, color] of [[minor, theme.gridMinor], [major, theme.gridMajor]] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      this.grid.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })));
    }

    // Printable boundary (always shown) and the build-volume box (toggleable).
    const edge = (pts: THREE.Vector3[], color: string, opacity = 1) => {
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
    };
    const c = [w(minX, minY, 0), w(maxX, minY, 0), w(maxX, maxY, 0), w(minX, maxY, 0)];
    this.group.add(edge([c[0], c[1], c[1], c[2], c[2], c[3], c[3], c[0]], theme.outline));
    const t = [w(minX, minY, maxZ), w(maxX, minY, maxZ), w(maxX, maxY, maxZ), w(minX, maxY, maxZ)];
    this.volume.add(edge([t[0], t[1], t[1], t[2], t[2], t[3], t[3], t[0], c[0], t[0], c[1], t[1], c[2], t[2], c[3], t[3]], theme.outline, 0.45));

    // Regions the printer must not print in: shaded and outlined on the plate.
    for (const poly of p.excluded ?? []) {
      if (poly.length < 3) continue;
      const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)));
      const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: "#e5484d", transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
      fill.rotation.x = -Math.PI / 2;
      fill.position.y = 0.02;
      this.group.add(fill);
      const ring = poly.map(([x, y]) => w(x, y, 0.03));
      this.group.add(edge(ring.flatMap((q, i) => [q, ring[(i + 1) % ring.length]]), "#e5484d"));
    }

    // Axes from the origin (X red, Y green, Z blue) with labels.
    const L = Math.min(p.bedX, p.bedY) * 0.12;
    const axes: [string, THREE.Vector3, string][] = [["X", w(L, 0, 0), "#e5484d"], ["Y", w(0, L, 0), "#30a46c"], ["Z", w(0, 0, L), "#3e63dd"]];
    for (const [label, end, color] of axes) {
      const line = edge([w(0, 0, 0.02), end.clone().add(new THREE.Vector3(0, 0.02, 0))], color);
      (line.material as THREE.LineBasicMaterial).depthTest = false;
      line.renderOrder = 9;
      this.group.add(line);
      const s = textSprite(label, color, 7);
      s.position.copy(end.clone().multiplyScalar(1.12));
      this.group.add(s);
    }
    const origin = new THREE.Mesh(new THREE.SphereGeometry(1.4, 16, 12), new THREE.MeshBasicMaterial({ color: "#ff4f12" }));
    origin.position.copy(w(0, 0, 0));
    this.group.add(origin);

    // Bed size label at the front edge.
    const label = textSprite(`${p.bedX}×${p.bedY}`, theme.text, 14);
    label.position.copy(w((minX + maxX) / 2, minY - 9, 0));
    label.scale.set(14 * label.userData.aspect, 14, 1);
    this.group.add(label);
  }

  dispose() {
    for (const parent of [this.group, this.grid, this.volume]) {
      for (const child of [...parent.children]) {
        if (child === this.grid || child === this.volume) continue;
        parent.remove(child);
        const o = child as THREE.Mesh;
        o.geometry?.dispose();
        const m = o.material as THREE.Material & { map?: THREE.Texture };
        m?.map?.dispose();
        m?.dispose();
      }
    }
  }
}

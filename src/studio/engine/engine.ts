import * as THREE from "three";
import { FEATURES } from "@/lib/toolpath/features";
import type { Bounds3, LayerInfo, SegmentChunk } from "@/lib/toolpath/types";
import { type PrinterProfile, printableArea } from "@/lib/printers/profile";
import { ensureContrast } from "@/lib/color";
import { BuildVolume, THEMES } from "./build-volume";
import { CameraController, type NavTool, type ViewPreset } from "./camera";
import { type ColorMode, filamentTexture, type Quality, ToolpathRenderer } from "./toolpath-renderer";
import { ViewCube } from "./view-cube";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { type ModelHit, ModelRenderer, PRINTER_TO_WORLD } from "./model-renderer";
import type { Vec3 } from "@/lib/mesh/types";

export interface ViewState {
  colorMode: ColorMode;
  materialColor: string;
  featureMask: number;
  layerMin: number;
  layerMax: number;
  showTravel: boolean;
  showGrid: boolean;
  showVolume: boolean;
  showBounds: boolean;
  quality: Quality;
  dimBelow: boolean;
  ortho: boolean;
}

export interface PickInfo {
  feature: string;
  layer: number;
  z: number;
  speed: number;
  flow: number;
  seq: number;
  t1: number;
  start: [number, number, number];
  end: [number, number, number];
}

export interface EngineStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  gpuBytes: number;
  pixelRatio: number;
  extrudeSegments: number;
  travelSegments: number;
}

export interface ModelRendererHandlers {
  click?: (hit: ModelHit | null, mods: { additive: boolean }) => void;
  hover?: (hit: ModelHit | null) => void;
  gizmo?: (phase: "start" | "change" | "end", proxy: THREE.Object3D) => void;
}

/** Everything the diagnostics panel shows that the engine knows. Nothing is estimated. */
export interface EngineDiagnostics {
  /** WebGL error codes seen right after geometry uploads (e.g. 1285 = OUT_OF_MEMORY). */
  glErrors: number[];
  /** Detailed rendering approved above the recommended segment count. */
  detailOverride: boolean;
  gl: { renderer: string | null; vendor: string | null; version: string; software: boolean | null };
  frames: number;
  /** CPU time of the last render() call (submitting work; the GPU may still be busy). */
  lastCpuMs: number;
  /** Mean interval between consecutive animation frames over the last ≤60 frames (only while frames run back to back). */
  frameIntervalMs: number;
  drawCalls: number;
  triangles: number;
  lines: number;
  programs: number;
  geometries: number;
  gpuBytes: number;
  extrudeSegments: number;
  travelSegments: number;
  /** Drawn segments in the visible layer range (before feature toggles). */
  visibleSegments: number;
  visibleLayers: [number, number];
  quality: Quality;
  pixelRatio: number;
  canvas: [number, number];
  /** Frames that uploaded new geometry, and the CPU time they took. */
  uploads: { frames: number; bytes: number; cpuMs: number };
  /** performance.now() when the first frame with toolpath geometry was submitted. */
  firstGeometryFrameAt: number | null;
  renderingEnabled: boolean;
  contextLost: boolean;
}

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;

export interface EngineOptions {
  dark: boolean;
  /** Target device pixel ratio; lowered automatically while interacting if frames are slow. */
  maxPixelRatio: number;
  /** Maximum instances drawn as prisms before falling back to lines. */
  detailedBudget: number;
  onContextLost?: (lost: boolean) => void;
  onPick?: (info: PickInfo | null) => void;
  /** Called once when Detailed is switched to Fast because frames stayed too slow. */
  onQualityFallback?: () => void;
  /** A real rendering failure: the GPU refused memory for geometry (WebGL OUT_OF_MEMORY). */
  onRenderFailure?: (kind: "out-of-memory") => void;
}

/**
 * Probes WebGL 2 once: why it isn't usable (null when it is) and the renderer string where
 * the browser exposes it (used to recognise software rendering for the geometry budget).
 */
export function probeWebgl(): { reason: string | null; renderer: string | null } {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    if (!gl) return { reason: "This browser or device doesn't provide WebGL 2.", renderer: null };
    let renderer: string | null = null;
    try {
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    } catch {}
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { reason: null, renderer };
  } catch {
    return { reason: "WebGL couldn't be started.", renderer: null };
  }
}

/** Returns why WebGL2 isn't usable, or null when it is. */
export function webglUnavailableReason(): string | null {
  return probeWebgl().reason;
}

/**
 * Studio's 3D engine. Imperative and React-free: the UI calls setters, the engine renders
 * on demand (only after a change, while the camera settles, or during playback).
 * Owns every GPU resource and releases them in dispose().
 */
export class StudioEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  readonly toolpath = new ToolpathRenderer();
  /** Prepare-mode models (shared with Preview's scene, camera and plate). */
  readonly models = new ModelRenderer();
  /** Preflight focus (v2.4): highlighted segments, points and a region box, printer coordinates. */
  private readonly focus = new THREE.Group();
  private workspaceMode: "prepare" | "preview" = "preview";
  private gizmo: TransformControls | null = null;
  private gizmoProxy = new THREE.Object3D();
  private gizmoDown = false;
  private prepareHandlers: {
    click?: (hit: ModelHit | null, mods: { additive: boolean }) => void;
    hover?: (hit: ModelHit | null) => void;
    gizmo?: (phase: "start" | "change" | "end", proxy: THREE.Object3D) => void;
  } = {};
  private hoverPending: { x: number; y: number } | null = null;
  private hoverRaf = 0;
  private readonly raycaster = new THREE.Raycaster();
  private readonly volume = new BuildVolume();
  private readonly cube: ViewCube;
  private readonly boundsBox: THREE.LineSegments;
  private readonly nozzle: THREE.Mesh;
  private readonly ro: ResizeObserver;
  private profile: PrinterProfile | null = null;
  private layers: LayerInfo[] = [];
  private width = 1;
  private height = 1;
  private raf = 0;
  private dirty = true;
  private playing = false;
  private disposed = false;
  private lost = false;
  private interacting = false;
  private pixelRatio: number;
  private frameTimes: number[] = [];
  private lastFrame = 0;
  private modelBox: THREE.Box3 | null = null;
  private state: ViewState = {
    colorMode: "material", materialColor: "#ff4f12", featureMask: -1, layerMin: 0, layerMax: 1e9,
    showTravel: false, showGrid: true, showVolume: true, showBounds: false, quality: "fast", dimBelow: true, ortho: false,
  };
  private onPlayFrame: ((dtMs: number) => void) | null = null;
  private renderingEnabled = true;
  private frames = 0;
  private lastCpuMs = 0;
  private pendingUploadBytes = 0;
  private uploads = { frames: 0, bytes: 0, cpuMs: 0 };
  private firstGeometryFrameAt: number | null = null;
  private lastInfo = { calls: 0, triangles: 0, lines: 0 };
  private down: { x: number; y: number; t: number } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly opts: EngineOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", alpha: false, preserveDrawingBuffer: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Cut preview (v2.0) clips one object's material; nothing else uses clipping planes.
    this.renderer.localClippingEnabled = true;
    // The view cube is a second render() per frame; count both, reset once per frame.
    this.renderer.info.autoReset = false;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.cam = new CameraController(canvas, this.requestRender);
    this.cube = new ViewCube(opts.dark);

    this.boundsBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: "#ff4f12", transparent: true, opacity: 0.6 }));
    this.boundsBox.visible = false;
    this.nozzle = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5, 20).translate(0, 2.5, 0).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: "#ff4f12" }));
    this.nozzle.visible = false;
    this.nozzle.renderOrder = 5;
    this.focus.matrixAutoUpdate = false;
    this.focus.matrix.copy(PRINTER_TO_WORLD);
    this.focus.name = "preflight-focus";
    this.scene.add(this.volume.group, this.toolpath.group, this.boundsBox, this.nozzle, this.models.group, this.focus);
    // Lights for solid models (toolpath shaders do their own lighting and ignore these).
    const hemi = new THREE.HemisphereLight("#ffffff", "#8a8780", 1.4);
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(-120, 260, 180);
    this.scene.add(hemi, sun);
    this.models.group.visible = false;
    this.gizmoProxy.name = "gizmo-proxy";
    this.models.group.add(this.gizmoProxy);
    this.setTheme(opts.dark);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    canvas.addEventListener("webglcontextlost", this.onLost, false);
    canvas.addEventListener("webglcontextrestored", this.onRestored, false);
    canvas.addEventListener("pointerdown", this.onToolDown, { capture: true });
    canvas.addEventListener("pointermove", this.onToolMove, { capture: true });
    canvas.addEventListener("pointerup", this.onToolUp, { capture: true });
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointermove", this.onMove);
    this.cam.controls.addEventListener("start", this.onStart);
    this.cam.controls.addEventListener("end", this.onEnd);
  }

  // ---- configuration -----------------------------------------------------------------
  setTheme(dark: boolean) {
    const t = THEMES[dark ? "dark" : "light"];
    this.scene.background = new THREE.Color(t.background);
    this.toolpath.setTravelColor(t.travel);
    this.cube.setTheme(dark);
    this.opts.dark = dark;
    if (this.profile) this.volume.update(this.profile, t);
    this.toolpath.setMaterialColor(ensureContrast(this.state.materialColor, t.background).hex);
    this.applyToggles();
    this.requestRender();
  }

  setPrinter(p: PrinterProfile) {
    this.profile = p;
    this.volume.update(p, THEMES[this.opts.dark ? "dark" : "light"]);
    this.toolpath.uniforms.uNozzle.value = p.nozzleMm;
    this.applyToggles();
    if (!this.modelBox) this.frame("iso");
    this.requestRender();
  }

  setFilament(diameterMm: number) {
    this.toolpath.uniforms.uFilamentArea.value = Math.PI * (diameterMm / 2) ** 2;
    this.requestRender();
  }

  setRanges(speed: { min: number; max: number }, flow: { min: number; max: number }, layerHeight: number) {
    this.toolpath.uniforms.uSpeedRange.value.set(speed.min, Math.max(speed.max, speed.min + 1));
    this.toolpath.uniforms.uFlowRange.value.set(flow.min, Math.max(flow.max, flow.min + 1e-4));
    this.toolpath.uniforms.uLayerHeight.value = layerHeight > 0 ? layerHeight : 0.2;
    this.requestRender();
  }

  /** Thinnest and thickest layer (mm), for the layer-height view's legend. */
  layerHeightRange: { min: number; max: number } | null = null;
  setLayers(layers: LayerInfo[]) {
    this.layers = layers;
    this.toolpath.uniforms.uLayerCount.value = Math.max(1, layers.length);
    this.layerHeightRange = this.toolpath.setLayerHeights(layers.map((l) => (l.kind === "layer" ? l.height : 0)));
    this.requestRender();
  }

  /** v2.7.1: each layer's filament colour, for the "filament" colour mode (null clears). */
  setFilamentColors(colors: string[] | null) {
    filamentTexture(this.toolpath, colors ?? []);
    this.requestRender();
  }

  /** v2.7.2: each tool's material colour, for the "tool" colour mode. */
  setToolColors(colors: string[]) {
    this.toolpath.setToolColors(colors);
    this.requestRender();
  }

  setView(patch: Partial<ViewState>) {
    const prev = this.state;
    this.state = { ...prev, ...patch };
    const s = this.state;
    const u = this.toolpath.uniforms;
    this.toolpath.setMode(s.colorMode);
    this.toolpath.setMaterialColor(ensureContrast(s.materialColor, THEMES[this.opts.dark ? "dark" : "light"].background).hex);
    u.uFeatureMask.value = s.featureMask;
    u.uLayerMin.value = s.layerMin;
    u.uLayerMax.value = s.layerMax;
    u.uDimBelow.value = s.dimBelow ? 0.28 : 0;
    this.applyCull();
    this.toolpath.setTravelVisible(s.showTravel);
    if (s.quality !== prev.quality) this.toolpath.setQuality(this.allowedQuality(s.quality));
    if (s.ortho !== prev.ortho) {
      this.cam.setProjection(s.ortho);
      if (this.gizmo) this.gizmo.camera = this.cam.camera;
    }
    this.applyToggles();
    this.requestRender();
  }

  private applyCull() {
    const u = this.toolpath.uniforms;
    this.toolpath.setCull({ layerMin: u.uLayerMin.value, layerMax: u.uLayerMax.value, playMode: u.uPlayMode.value, play: u.uPlay.value });
  }

  /**
   * Detailed rendering above the device's recommended segment count only with the person's
   * approval for this file (setDetailOverride); without it the view stays on lines until they decide.
   */
  allowedQuality(q: Quality): Quality {
    return q === "detailed" && !this.detailOverride && this.toolpath.extrudeCount > this.opts.detailedBudget ? "fast" : q;
  }

  private detailOverride = false;
  /** The person approved Detailed beyond the recommendation for the open file. */
  setDetailOverride(on: boolean) {
    this.detailOverride = on;
    this.toolpath.setQuality(this.allowedQuality(this.state.quality));
    this.requestRender();
  }

  /** WebGL errors seen after geometry uploads (diagnostics). */
  readonly glErrors: number[] = [];

  get detailedBudget() {
    return this.opts.detailedBudget;
  }

  /** New budget (explicit detail change); applies to the next file and the current one. */
  setDetailedBudget(n: number) {
    this.opts.detailedBudget = n;
    this.toolpath.setQuality(this.allowedQuality(this.state.quality));
    this.requestRender();
  }

  private applyToggles() {
    this.volume.grid.visible = this.state.showGrid;
    this.volume.volume.visible = this.state.showVolume;
    this.boundsBox.visible = this.state.showBounds && !!this.modelBox && this.workspaceMode === "preview";
  }

  setTool(tool: NavTool) {
    this.cam.setTool(tool);
  }

  // ---- toolpath data -----------------------------------------------------------------
  addChunk(chunk: SegmentChunk) {
    this.pendingUploadBytes += this.toolpath.add(chunk);
    if (this.toolpath.quality !== this.allowedQuality(this.toolpath.quality)) this.toolpath.setQuality("fast");
    this.progressiveRender();
  }

  /**
   * While chunks stream in, redraw at most ~4 times a second: each frame draws everything
   * received so far, so rendering per chunk would only compete with loading.
   */
  private progressiveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastProgressive = 0;
  private progressiveRender() {
    if (this.progressiveTimer) return;
    const wait = Math.max(0, 250 - (performance.now() - this.lastProgressive));
    this.progressiveTimer = setTimeout(() => {
      this.progressiveTimer = null;
      this.lastProgressive = performance.now();
      this.requestRender();
    }, wait);
  }

  clearToolpath() {
    this.toolpath.clear();
    this.pendingUploadBytes = 0;
    this.uploads = { frames: 0, bytes: 0, cpuMs: 0 };
    this.firstGeometryFrameAt = null;
    this.layers = [];
    this.modelBox = null;
    this.nozzle.visible = false;
    this.applyToggles();
    this.requestRender();
  }

  /** Sets the model bounds (printer coordinates) used by "fit" and the bounds box. */
  setModelBounds(b: Bounds3 | null) {
    if (!b) {
      this.modelBox = null;
    } else {
      this.modelBox = new THREE.Box3(new THREE.Vector3(b.minX, b.minZ, -b.maxY), new THREE.Vector3(b.maxX, b.maxZ, -b.minY));
      const size = this.modelBox.getSize(new THREE.Vector3());
      this.boundsBox.scale.set(Math.max(size.x, 0.01), Math.max(size.y, 0.01), Math.max(size.z, 0.01));
      this.modelBox.getCenter(this.boundsBox.position);
    }
    this.applyToggles();
    this.requestRender();
  }

  // ---- Prepare mode ----------------------------------------------------------------------
  /** Shows toolpaths (Preview) or models (Prepare). Both stay in memory; nothing is discarded. */
  setWorkspaceMode(mode: "prepare" | "preview") {
    this.workspaceMode = mode;
    this.toolpath.group.visible = mode === "preview";
    this.models.group.visible = mode === "prepare";
    if (mode === "preview") {
      this.setGizmo(null, "translate");
      this.models.highlight(null);
    } else this.nozzle.visible = false;
    this.applyToggles();
    this.requestRender();
  }
  get mode() {
    return this.workspaceMode;
  }

  setPrepareHandlers(h: ModelRendererHandlers) {
    this.prepareHandlers = h;
  }

  /** Raycasts models under a canvas point (CSS px). */
  pickModel(px: number, py: number): ModelHit | null {
    const ndc = new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.cam.camera);
    this.models.group.updateMatrixWorld(true);
    return this.models.pick(this.raycaster);
  }

  /** Hover picking is only on while a tool needs it (place on face, measure). */
  private hoverEnabled = false;
  setHoverPicking(on: boolean) {
    this.hoverEnabled = on;
    if (!on) {
      this.models.highlight(null);
      this.requestRender();
    }
  }

  /**
   * Attaches the transform gizmo to a proxy placed at `pose` (printer coordinates), or hides
   * it. The proxy — not the mesh — is what the gizmo moves; the caller turns its motion into
   * entity transforms (one undo step per drag).
   */
  setGizmo(pose: { position: [number, number, number]; quaternion: [number, number, number, number]; scale: [number, number, number] } | null, mode: "translate" | "rotate" | "scale", snap?: { translate?: number | null; rotateDeg?: number | null; scale?: number | null }) {
    if (!pose) {
      this.gizmo?.detach();
      if (this.gizmo) this.gizmo.getHelper().visible = false;
      this.requestRender();
      return;
    }
    if (!this.gizmo) {
      const g = new TransformControls(this.cam.camera, this.canvas);
      // World axes here are printer X, Z (up) and −Y: colour them like printer X/Y/Z (red/green/blue).
      g.setColors("#e5484d", "#3b82f6", "#22a55e", "#ffb020");
      g.setSpace("world");
      g.addEventListener("dragging-changed", (e) => {
        this.cam.controls.enabled = !(e as unknown as { value: boolean }).value;
      });
      g.addEventListener("mouseDown", () => {
        this.gizmoDown = true;
        this.prepareHandlers.gizmo?.("start", this.gizmoProxy);
      });
      g.addEventListener("objectChange", () => this.prepareHandlers.gizmo?.("change", this.gizmoProxy));
      g.addEventListener("mouseUp", () => this.prepareHandlers.gizmo?.("end", this.gizmoProxy));
      g.addEventListener("change", () => this.requestRender());
      this.scene.add(g.getHelper());
      this.gizmo = g;
    }
    const g = this.gizmo;
    g.camera = this.cam.camera;
    if (!g.dragging) {
      this.gizmoProxy.position.set(...pose.position);
      this.gizmoProxy.quaternion.set(...pose.quaternion);
      this.gizmoProxy.scale.set(...pose.scale);
      this.gizmoProxy.updateMatrixWorld(true);
    }
    g.setMode(mode);
    g.setSpace(mode === "scale" ? "local" : "world");
    g.setTranslationSnap(snap?.translate ?? null);
    g.setRotationSnap(snap?.rotateDeg ? (snap.rotateDeg * Math.PI) / 180 : null);
    g.setScaleSnap(snap?.scale ?? null);
    g.setSize(this.opts.maxPixelRatio < 2 ? 0.8 : 0.9);
    if (g.object !== this.gizmoProxy) g.attach(this.gizmoProxy);
    g.getHelper().visible = true;
    this.requestRender();
  }

  /** Measurement markers and the face highlight (printer coordinates). */
  thicknessAt(entityId: string, point: [number, number, number], normal: [number, number, number]) { return this.models.thicknessAt(entityId, point, normal); }
  setMeasurePoints(points: [number, number, number][]) {
    this.models.setMeasure(points);
    this.requestRender();
  }
  highlightTriangle(tri: Parameters<ModelRenderer["highlight"]>[0]) {
    this.models.highlight(tri);
    this.requestRender();
  }

  /** v2.6: seam positions in Preview (printer coordinates, 3 floats each), up to `maxZ`; null clears. */
  private seams: THREE.Points | null = null;
  setSeams(points: Float32Array | null, maxZ = Infinity) {
    if (this.seams) {
      this.seams.removeFromParent();
      this.seams.geometry.dispose();
      (this.seams.material as THREE.Material).dispose();
      this.seams = null;
    }
    if (points?.length) {
      let n = points.length;
      if (Number.isFinite(maxZ)) { const keep: number[] = []; for (let i = 0; i < points.length; i += 3) if (points[i + 2] <= maxZ + 1e-6) keep.push(points[i], points[i + 1], points[i + 2]); points = new Float32Array(keep); n = keep.length; }
      if (n) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(points, 3));
        this.seams = new THREE.Points(g, new THREE.PointsMaterial({ color: "#f5a524", size: 5, sizeAttenuation: false }));
        this.seams.renderOrder = 11;
        this.focus.add(this.seams);
      }
    }
    this.requestRender();
  }

  /**
   * Preflight (v2.4): draws what a warning is about over everything else — open edges as lines,
   * located points as dots, and the region as a box — and frames it. Null clears it.
   */
  setFocus(f: { segments?: Float32Array; points?: [number, number, number][]; box?: { min: [number, number, number]; max: [number, number, number] }; frame?: boolean } | null) {
    for (const c of [...this.focus.children]) {
      if (c === this.seams) continue;
      c.removeFromParent();
      const o = c as THREE.Mesh | THREE.LineSegments | THREE.Points;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    if (f) {
      const color = "#ff2e88";
      if (f.segments?.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(f.segments, 3));
        const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false }));
        l.renderOrder = 12;
        this.focus.add(l);
      }
      if (f.points?.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(f.points.flat(), 3));
        const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 7, sizeAttenuation: false, depthTest: false }));
        pts.renderOrder = 12;
        this.focus.add(pts);
      }
      if (f.box) {
        const { min, max } = f.box;
        const pad = 0.6;
        const size = [0, 1, 2].map((k) => Math.max(0.5, max[k] - min[k] + pad * 2));
        const b = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0], size[1], size[2])), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8, depthTest: false }));
        b.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
        b.renderOrder = 12;
        this.focus.add(b);
        if (f.frame !== false) {
          // Frame the region with some room around it.
          const grow = Math.max(8, 0.6 * Math.max(...size));
          this.frameBounds({ min: [min[0] - grow, min[1] - grow, min[2] - grow / 2], max: [max[0] + grow, max[1] + grow, max[2] + grow / 2] });
        }
      }
    }
    this.focus.updateMatrixWorld(true);
    this.requestRender();
  }

  // ---- camera ------------------------------------------------------------------------
  frame(preset: ViewPreset = "iso", target: "model" | "bed" = "model") {
    const box = target === "model" && this.modelBox ? this.modelBox.clone() : this.bedBox();
    if (!box) return;
    this.cam.frame(box, preset);
  }

  /** Frames printer-space bounds (Prepare: the models on the plate). */
  frameBounds(b: { min: [number, number, number]; max: [number, number, number] }, preset: ViewPreset = "iso") {
    const box = new THREE.Box3(new THREE.Vector3(b.min[0], b.min[2], -b.max[1]), new THREE.Vector3(b.max[0], b.max[2], -b.min[1]));
    this.cam.frame(box, preset);
  }

  private bedBox(): THREE.Box3 | null {
    const p = this.profile;
    if (!p) return new THREE.Box3(new THREE.Vector3(0, 0, -220), new THREE.Vector3(220, 60, 0));
    const a = printableArea(p);
    return new THREE.Box3(new THREE.Vector3(a.minX, 0, -a.maxY), new THREE.Vector3(a.maxX, Math.min(p.maxZ, 60), -a.minY));
  }

  // ---- playback ----------------------------------------------------------------------
  /** mode 0 off; 1 sequence (value = last visible sequence no.); 2 time (seconds). */
  setPlayback(mode: 0 | 1 | 2, value: number, nozzle?: [number, number, number] | null) {
    const u = this.toolpath.uniforms;
    u.uPlayMode.value = mode;
    u.uPlay.value = value;
    this.applyCull();
    if (nozzle && mode !== 0) {
      this.nozzle.position.set(nozzle[0], nozzle[2], -nozzle[1]);
      this.nozzle.visible = true;
    } else this.nozzle.visible = false;
    this.requestRender();
  }

  /** While set, the loop runs every frame and calls back with the elapsed time. */
  setPlayLoop(cb: ((dtMs: number) => void) | null) {
    this.onPlayFrame = cb;
    this.playing = !!cb;
    this.lastFrame = performance.now();
    this.requestRender();
  }

  // ---- render loop -------------------------------------------------------------------
  readonly requestRender = () => {
    this.dirty = true;
    // Never schedule from inside a tick: the tick reschedules itself once at its end.
    // (Scheduling here too would add a callback per frame and snowball during playback.)
    if (!this.raf && !this.disposed && !this.inTick) this.raf = requestAnimationFrame(this.tick);
  };

  private inTick = false;

  private readonly tick = (now: number) => {
    this.raf = 0;
    if (this.disposed || this.lost) return;
    this.inTick = true;
    const dt = now - (this.lastFrame || now);
    this.lastFrame = now;
    let moved = false;
    try {
      if (this.playing && this.onPlayFrame) this.onPlayFrame(dt);
      moved = this.cam.update();
      if (moved || this.dirty || this.playing) {
        this.dirty = false;
        this.render(dt);
      }
    } finally {
      this.inTick = false;
    }
    if (moved || this.playing || this.dirty) this.raf = requestAnimationFrame(this.tick);
    else if (this.interacting === false && this.renderer.getPixelRatio() < this.pixelRatio) {
      // Idle again: one sharp frame at full resolution.
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
    }
  };

  private render(dt: number) {
    if (dt > 0 && dt < 1000) {
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 60) this.frameTimes.shift();
    }
    // Adaptive resolution: drop the pixel ratio while frames are slow during interaction.
    if ((this.interacting || this.playing) && this.frameTimes.length >= 10) {
      const avg = this.frameTimes.slice(-10).reduce((a, b) => a + b, 0) / 10;
      const pr = this.renderer.getPixelRatio();
      if (avg > 28 && pr > 0.75) {
        this.renderer.setPixelRatio(Math.max(0.75, pr - 0.25));
        this.renderer.setSize(this.width, this.height, false);
      } else if (avg > 50 && pr <= 0.75 && this.toolpath.quality === "detailed" && !this.detailOverride) {
        // Still slow at the lowest resolution: prisms cost too much here. Fall back to lines.
        this.toolpath.setQuality("fast");
        this.state = { ...this.state, quality: "fast" };
        this.frameTimes = [];
        this.opts.onQualityFallback?.();
      }
    }
    if (!this.renderingEnabled) return;
    const r = this.renderer;
    const t = performance.now();
    r.info.reset();
    r.setViewport(0, 0, this.width, this.height);
    r.render(this.scene, this.cam.camera);
    r.autoClear = false;
    this.cube.render(r, this.cam.camera, this.width, this.height);
    r.autoClear = true;
    this.frames++;
    this.lastCpuMs = performance.now() - t;
    this.lastInfo = { calls: r.info.render.calls, triangles: r.info.render.triangles, lines: r.info.render.lines };
    if (this.pendingUploadBytes > 0) {
      // New geometry went to the GPU this frame: a refused allocation would otherwise leave
      // those chunks silently empty (the view would just stop at some layer).
      const gl = r.getContext();
      for (let k = 0, err = gl.getError(); err !== gl.NO_ERROR && k < 8; k++, err = gl.getError()) {
        if (this.glErrors.length < 32) this.glErrors.push(err);
        if (err === gl.OUT_OF_MEMORY) this.opts.onRenderFailure?.("out-of-memory");
      }
      this.uploads.frames++;
      this.uploads.bytes += this.pendingUploadBytes;
      this.uploads.cpuMs += this.lastCpuMs;
      this.pendingUploadBytes = 0;
    }
    if (this.firstGeometryFrameAt === null && this.toolpath.extrudeCount > 0) this.firstGeometryFrameAt = performance.now();
  }

  /**
   * Turns drawing off/on (benchmarks: measure parsing without the GPU). State keeps
   * updating; turning it back on draws the current state.
   */
  setRenderingEnabled(on: boolean) {
    this.renderingEnabled = on;
    this.requestRender();
  }

  diagnostics(): EngineDiagnostics {
    const gl = this.renderer.getContext();
    let renderer: string | null = null;
    let vendor: string | null = null;
    try {
      // Unmasked strings where the browser allows it (Chrome); Firefox and Safari may return generic or masked values.
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      vendor = String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR));
    } catch {}
    const u = this.toolpath.uniforms;
    const lo = Math.max(0, Math.round(u.uLayerMin.value));
    const hi = Math.min(this.layers.length - 1, Math.round(u.uLayerMax.value));
    let visible = 0;
    for (let i = lo; i <= hi; i++) visible += this.layers[i]?.drawn ?? 0;
    const ft = this.frameTimes.length ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length : 0;
    return {
      gl: { renderer, vendor, version: String(gl.getParameter(gl.VERSION)), software: renderer ? SOFTWARE_RE.test(renderer) : null },
      frames: this.frames,
      lastCpuMs: Math.round(this.lastCpuMs * 100) / 100,
      frameIntervalMs: Math.round(ft * 10) / 10,
      drawCalls: this.lastInfo.calls,
      triangles: this.lastInfo.triangles,
      lines: this.lastInfo.lines,
      programs: this.renderer.info.programs?.length ?? 0,
      geometries: this.renderer.info.memory.geometries,
      gpuBytes: this.toolpath.gpuBytes,
      extrudeSegments: this.toolpath.extrudeCount,
      travelSegments: this.toolpath.travelCount,
      visibleSegments: visible,
      visibleLayers: [lo, Math.max(lo, hi)],
      quality: this.toolpath.quality,
      pixelRatio: this.renderer.getPixelRatio(),
      canvas: [this.width, this.height],
      uploads: { ...this.uploads, cpuMs: Math.round(this.uploads.cpuMs * 10) / 10 },
      firstGeometryFrameAt: this.firstGeometryFrameAt,
      renderingEnabled: this.renderingEnabled,
      contextLost: this.lost,
      glErrors: [...this.glErrors],
      detailOverride: this.detailOverride,
    };
  }

  stats(): EngineStats {
    const ft = this.frameTimes.length ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length : 0;
    return {
      fps: ft ? Math.round(1000 / ft) : 0,
      frameMs: Math.round(ft * 10) / 10,
      drawCalls: this.lastInfo.calls,
      triangles: this.lastInfo.triangles,
      gpuBytes: this.toolpath.gpuBytes,
      pixelRatio: this.renderer.getPixelRatio(),
      extrudeSegments: this.toolpath.extrudeCount,
      travelSegments: this.toolpath.travelCount,
    };
  }

  /** Renders `frames` frames back to back and returns the measured average frame time (benchmarks). */
  async measure(frames = 60, spin = true): Promise<{ fps: number; frameMs: number }> {
    const times: number[] = [];
    await new Promise<void>((resolve) => {
      let i = 0;
      let last = performance.now();
      const step = () => {
        if (this.disposed) return resolve();
        if (spin) {
          const az = 0.02;
          const t = this.cam.controls.target;
          const p = this.cam.camera.position.clone().sub(t).applyAxisAngle(new THREE.Vector3(0, 1, 0), az);
          this.cam.camera.position.copy(t).add(p);
          this.cam.camera.lookAt(t);
        }
        this.render(0);
        this.renderer.getContext().finish();
        const now = performance.now();
        times.push(now - last);
        last = now;
        if (++i < frames) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    const avg = times.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, times.length - 1);
    return { fps: Math.round(1000 / avg), frameMs: Math.round(avg * 10) / 10 };
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.renderer.setSize(this.width, this.height, false);
    this.cam.resize(this.width, this.height);
    this.requestRender();
  }

  // ---- input -------------------------------------------------------------------------
  private readonly onStart = () => {
    this.interacting = true;
    this.requestRender();
  };

  private readonly onEnd = () => {
    this.interacting = false;
    this.requestRender();
  };

  // ---- v2.6: a pointer tool (painting) gets pointer events first --------------------------
  private pointerTool: PointerTool | null = null;
  private toolStroke = false;
  /** While set, a left-button drag that the tool accepts paints instead of orbiting. */
  setPointerTool(tool: PointerTool | null) {
    if (this.toolStroke) this.pointerTool?.up();
    this.toolStroke = false;
    this.cam.controls.enabled = true;
    this.pointerTool = tool;
  }
  /** A ray under a canvas point in printer coordinates (mm). */
  rayAt(px: number, py: number): { origin: Vec3; dir: Vec3 } {
    const ndc = new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.cam.camera);
    const toPrinter = new THREE.Matrix4().copy(PRINTER_TO_WORLD).invert();
    const o = this.raycaster.ray.origin.clone().applyMatrix4(toPrinter);
    const d = this.raycaster.ray.direction.clone().transformDirection(toPrinter);
    return { origin: o.toArray() as Vec3, dir: d.toArray() as Vec3 };
  }
  private readonly onToolDown = (e: PointerEvent) => {
    if (!this.pointerTool || e.button !== 0 || this.workspaceMode !== "prepare") return;
    if (!this.pointerTool.down(this.rayAt(e.offsetX, e.offsetY), e)) return;
    this.toolStroke = true;
    this.cam.controls.enabled = false;
    this.canvas.setPointerCapture?.(e.pointerId);
    e.stopImmediatePropagation();
  };
  private readonly onToolMove = (e: PointerEvent) => {
    if (!this.pointerTool) return;
    this.pointerTool.move(this.rayAt(e.offsetX, e.offsetY), this.toolStroke, e);
    if (this.toolStroke) e.stopImmediatePropagation();
  };
  private readonly onToolUp = (e: PointerEvent) => {
    if (!this.toolStroke) return;
    this.toolStroke = false;
    this.cam.controls.enabled = true;
    this.pointerTool?.up();
    e.stopImmediatePropagation();
  };

  private readonly onDown = (e: PointerEvent) => {
    this.down = { x: e.offsetX, y: e.offsetY, t: performance.now() };
    this.gizmoDown = false;
  };

  private readonly onMove = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && this.cube.hover(e.offsetX, e.offsetY, this.width, this.height)) this.requestRender();
    // Hover picking for Prepare tools: at most once per animation frame, only when a tool asks.
    if (this.workspaceMode === "prepare" && this.hoverEnabled && this.prepareHandlers.hover && !this.down) {
      this.hoverPending = { x: e.offsetX, y: e.offsetY };
      if (!this.hoverRaf) {
        this.hoverRaf = requestAnimationFrame(() => {
          this.hoverRaf = 0;
          const p = this.hoverPending;
          this.hoverPending = null;
          if (p && !this.disposed) this.prepareHandlers.hover?.(this.pickModel(p.x, p.y));
        });
      }
    }
  };

  private readonly onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || Math.hypot(e.offsetX - d.x, e.offsetY - d.y) > 5 || performance.now() - d.t > 500) return;
    const preset = this.cube.pick(e.offsetX, e.offsetY, this.width, this.height);
    if (preset) {
      const dirs: Record<ViewPreset, [number, number, number]> = {
        iso: [0.62, 0.58, 0.84], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001], front: [0, 0.0001, 1], back: [0, 0.0001, -1], right: [1, 0.0001, 0], left: [-1, 0.0001, 0],
      };
      this.cam.lookFrom(new THREE.Vector3(...dirs[preset]));
      return;
    }
    if (this.workspaceMode === "prepare") {
      // A click that grabbed the gizmo isn't a selection click.
      if (this.gizmoDown || this.gizmo?.dragging) return;
      this.prepareHandlers.click?.(this.pickModel(e.offsetX, e.offsetY), { additive: e.shiftKey || e.metaKey || e.ctrlKey });
      return;
    }
    this.opts.onPick?.(this.pick(e.offsetX, e.offsetY));
  };

  /**
   * Finds the visible extrusion segment nearest the pointer on the top visible layer
   * (what you see from above when scrubbing). Within 10 CSS px, else null.
   */
  pick(px: number, py: number): PickInfo | null {
    const u = this.toolpath.uniforms;
    const top = Math.min(u.uLayerMax.value, this.layers.length - 1);
    if (top < 0) return null;
    const cam = this.cam.camera;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let best = 100;
    let hit: PickInfo | null = null;
    const toScreen = (v: THREE.Vector3) => {
      v.project(cam);
      return [(v.x * 0.5 + 0.5) * this.width, (-v.y * 0.5 + 0.5) * this.height] as const;
    };
    for (const c of this.toolpath.extrudeChunks()) {
      for (let i = 0; i < c.count; i++) {
        if (c.layer[i] !== top) continue;
        if (((u.uFeatureMask.value >> c.feature[i]) & 1) === 0) continue;
        if (u.uPlayMode.value === 1 && c.seq[i] > u.uPlay.value) continue;
        if (u.uPlayMode.value === 2 && c.t0[i] >= u.uPlay.value) continue;
        const o = i * 6;
        a.set(c.pos[o], c.pos[o + 2], -c.pos[o + 1]);
        b.set(c.pos[o + 3], c.pos[o + 5], -c.pos[o + 4]);
        const [ax, ay] = toScreen(a);
        const [bx, by] = toScreen(b);
        const dx = bx - ax, dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
        const d2 = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
        if (d2 < best) {
          best = d2;
          hit = {
            feature: FEATURES[c.feature[i]]?.label ?? "Unlabelled",
            layer: c.layer[i], z: c.pos[o + 5], speed: c.speed[i] / 10, flow: c.flow[i] / 1e5, seq: c.seq[i], t1: c.t1[i],
            start: [c.pos[o], c.pos[o + 1], c.pos[o + 2]], end: [c.pos[o + 3], c.pos[o + 4], c.pos[o + 5]],
          };
        }
      }
    }
    return hit;
  }

  // ---- context loss ------------------------------------------------------------------
  private readonly onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.opts.onContextLost?.(true);
  };

  private readonly onRestored = () => {
    // three.js re-creates GL state and re-uploads buffers from the retained typed arrays.
    this.lost = false;
    this.opts.onContextLost?.(false);
    this.requestRender();
  };

  /** Test hook: simulate a lost/restored context. */
  debugLoseContext() {
    const ext = this.renderer.getContext().getExtension("WEBGL_lose_context");
    ext?.loseContext();
    return ext;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.hoverRaf);
    if (this.gizmo) {
      this.gizmo.detach();
      this.gizmo.getHelper().removeFromParent();
      this.gizmo.dispose();
      this.gizmo = null;
    }
    this.models.dispose();
    if (this.progressiveTimer) clearTimeout(this.progressiveTimer);
    this.ro.disconnect();
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.canvas.removeEventListener("pointerdown", this.onToolDown, { capture: true });
    this.canvas.removeEventListener("pointermove", this.onToolMove, { capture: true });
    this.canvas.removeEventListener("pointerup", this.onToolUp, { capture: true });
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.cam.controls.removeEventListener("start", this.onStart);
    this.cam.controls.removeEventListener("end", this.onEnd);
    this.cam.dispose();
    this.toolpath.dispose();
    this.volume.dispose();
    this.cube.dispose();
    this.boundsBox.geometry.dispose();
    (this.boundsBox.material as THREE.Material).dispose();
    this.nozzle.geometry.dispose();
    (this.nozzle.material as THREE.Material).dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** v2.6: a viewport tool that takes pointer strokes (rays in printer coordinates). */
export interface PointerTool {
  /** Return true to take the stroke (the camera doesn't move while it lasts). */
  down(ray: { origin: Vec3; dir: Vec3 }, e: PointerEvent): boolean;
  move(ray: { origin: Vec3; dir: Vec3 }, stroking: boolean, e: PointerEvent): void;
  up(): void;
}

import * as THREE from "three";
import { ALL_FEATURES_MASK, FEATURES } from "@/lib/toolpath/features";
import type { SegmentChunk } from "@/lib/toolpath/types";
import { FEATURE_SLOTS, LINE_FRAGMENT, LINE_VERTEX, PRISM_FRAGMENT, PRISM_VERTEX } from "./shaders";

export type ColorMode = "material" | "feature" | "speed" | "layer" | "flow" | "height" | "filament" | "tool";
export type Quality = "fast" | "detailed";
const MODE: Record<ColorMode, number> = { material: 0, feature: 1, speed: 2, layer: 3, flow: 4, height: 5, filament: 6, tool: 7 };

const srgb = (hex: string) => {
  const c = new THREE.Color(hex);
  const o = { r: 0, g: 0, b: 0 };
  c.getRGB(o, THREE.SRGBColorSpace);
  return new THREE.Vector3(o.r, o.g, o.b);
};

/** Base geometry for the fast mode: one line from position.x = 0 to 1. */
function lineBase() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
  return g;
}

/**
 * Base geometry for the detailed mode: a box spanning x ∈ [0,1] (along the segment),
 * y ∈ [-½,½] (across) and z ∈ [-1,0] (down from the nozzle tip), with face normals.
 */
function prismBase() {
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0.5, 0, -0.5);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(box.getIndex());
  g.setAttribute("position", box.getAttribute("position"));
  g.setAttribute("normal", box.getAttribute("normal"));
  return g;
}

interface ChunkRecord {
  chunk: SegmentChunk;
  geometry: THREE.InstancedBufferGeometry;
  object: THREE.Object3D;
  /** Ranges covered by this chunk, so whole chunks can be skipped without a draw call. */
  layerMin: number;
  layerMax: number;
  seqMin: number;
  t0Min: number;
}

export interface CullState {
  layerMin: number;
  layerMax: number;
  playMode: number;
  play: number;
}

/**
 * Owns the toolpath GPU resources. Each transferred chunk becomes one instanced draw; the
 * per-segment arrays are shared between the fast (lines) and detailed (prisms) base
 * geometries, so switching quality swaps materials/base geometry without re-copying data.
 */
export class ToolpathRenderer {
  readonly group = new THREE.Group();
  readonly uniforms = {
    uMode: { value: 0 },
    uMaterial: { value: srgb("#ff4f12") },
    uFeatureColors: { value: Array.from({ length: FEATURE_SLOTS }, (_, i) => srgb(FEATURES[i]?.color ?? "#9c9a93")) },
    uFeatureMask: { value: ALL_FEATURES_MASK },
    uLayerMin: { value: 0 },
    uLayerMax: { value: 1e9 },
    uLayerCount: { value: 1 },
    /** v2.4 layer-height view: each layer's height as a 0–1 value in a texture (index → texel). */
    uHeightTex: { value: null as THREE.DataTexture | null },
    uHeightTexSize: { value: new THREE.Vector2(1, 1) },
    /** v2.7.1 filament view: each layer's filament colour. */
    uFilamentTex: { value: null as THREE.DataTexture | null },
    uFilamentTexSize: { value: new THREE.Vector2(1, 1) },
    /** v2.7.2 material view: each tool's material colour. */
    uToolColors: { value: Array.from({ length: 16 }, () => srgb("#9c9a93")) },
    uSpeedRange: { value: new THREE.Vector2(0, 100) },
    uFlowRange: { value: new THREE.Vector2(0, 0.1) },
    uPlayMode: { value: 0 },
    uPlay: { value: 0 },
    uDimBelow: { value: 0 },
    uTravel: { value: false },
    uTravelColor: { value: srgb("#2f5bd3") },
    uOpacity: { value: 1 },
    uLayerHeight: { value: 0.2 },
    uFilamentArea: { value: Math.PI * 0.875 * 0.875 },
    uNozzle: { value: 0.4 },
  };
  private readonly extrudeGroup = new THREE.Group();
  private readonly travelGroup = new THREE.Group();
  private readonly lineMat: THREE.ShaderMaterial;
  private readonly prismMat: THREE.ShaderMaterial;
  private readonly travelMat: THREE.ShaderMaterial;
  private readonly lineBase = lineBase();
  private readonly prismBase = prismBase();
  private chunks: ChunkRecord[] = [];
  quality: Quality = "fast";
  extrudeCount = 0;
  travelCount = 0;

  constructor() {
    this.lineMat = new THREE.ShaderMaterial({ vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT, uniforms: this.uniforms });
    this.prismMat = new THREE.ShaderMaterial({ vertexShader: PRISM_VERTEX, fragmentShader: PRISM_FRAGMENT, uniforms: this.uniforms });
    // Travel shares attributes but flips uTravel; it needs its own uniform object for that flag.
    const travelUniforms = { ...this.uniforms, uTravel: { value: true }, uOpacity: { value: 0.55 } };
    this.travelMat = new THREE.ShaderMaterial({ vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT, uniforms: travelUniforms, transparent: true, depthWrite: false });
    this.travelGroup.visible = false;
    this.group.add(this.extrudeGroup, this.travelGroup);
  }

  setTravelColor(hex: string) {
    (this.travelMat.uniforms.uTravelColor.value as THREE.Vector3).copy(srgb(hex));
  }

  setMaterialColor(hex: string) {
    this.uniforms.uMaterial.value.copy(srgb(hex));
  }

  /** v2.7.2: the colour of each tool's material, for the "tool" colour mode. */
  setToolColors(colors: string[]) {
    this.uniforms.uToolColors.value.forEach((v, i) => v.copy(srgb(colors[i] ?? "#9c9a93")));
  }

  setMode(mode: ColorMode) {
    this.uniforms.uMode.value = MODE[mode];
  }

  setTravelVisible(on: boolean) {
    this.travelGroup.visible = on;
  }

  /** Adds one chunk; returns the number of GPU bytes it occupies. */
  add(chunk: SegmentChunk): number {
    const g = new THREE.InstancedBufferGeometry();
    const travel = chunk.kind === "travel";
    const base = travel || this.quality === "fast" ? this.lineBase : this.prismBase;
    this.copyBase(g, base);
    const inter = new THREE.InstancedInterleavedBuffer(chunk.pos, 6, 1);
    g.setAttribute("iStart", new THREE.InterleavedBufferAttribute(inter, 3, 0));
    g.setAttribute("iEnd", new THREE.InterleavedBufferAttribute(inter, 3, 3));
    g.setAttribute("iFeature", new THREE.InstancedBufferAttribute(chunk.feature, 1));
    g.setAttribute("iTool", new THREE.InstancedBufferAttribute(chunk.tool ?? new Uint8Array(chunk.count), 1));
    g.setAttribute("iSpeed", new THREE.InstancedBufferAttribute(chunk.speed, 1));
    g.setAttribute("iFlow", new THREE.InstancedBufferAttribute(chunk.flow, 1));
    g.setAttribute("iLayer", new THREE.InstancedBufferAttribute(chunk.layer, 1));
    g.setAttribute("iSeq", new THREE.InstancedBufferAttribute(chunk.seq, 1));
    g.setAttribute("iT0", new THREE.InstancedBufferAttribute(chunk.t0, 1));
    g.setAttribute("iT1", new THREE.InstancedBufferAttribute(chunk.t1, 1));
    g.instanceCount = chunk.count;
    // Instances are expanded in the shader, so three can't compute bounds; never cull.
    const obj = travel || this.quality === "fast"
      ? new THREE.LineSegments(g, travel ? this.travelMat : this.lineMat)
      : new THREE.Mesh(g, this.prismMat);
    obj.frustumCulled = false;
    obj.matrixAutoUpdate = false;
    (travel ? this.travelGroup : this.extrudeGroup).add(obj);
    let layerMin = Infinity, layerMax = -Infinity, seqMin = Infinity, t0Min = Infinity;
    for (let i = 0; i < chunk.count; i++) {
      const l = chunk.layer[i];
      if (l < layerMin) layerMin = l;
      if (l > layerMax) layerMax = l;
      if (chunk.seq[i] < seqMin) seqMin = chunk.seq[i];
      if (chunk.t0[i] < t0Min) t0Min = chunk.t0[i];
    }
    const rec: ChunkRecord = { chunk, geometry: g, object: obj, layerMin, layerMax, seqMin, t0Min };
    this.chunks.push(rec);
    if (this.cull) obj.visible = this.chunkVisible(rec, this.cull);
    if (travel) this.travelCount += chunk.count;
    else this.extrudeCount += chunk.count;
    return chunkBytes(chunk);
  }

  private copyBase(target: THREE.InstancedBufferGeometry, base: THREE.InstancedBufferGeometry) {
    for (const name of ["position", "normal"]) {
      const a = base.getAttribute(name);
      if (a) target.setAttribute(name, a);
      else target.deleteAttribute(name);
    }
    target.setIndex(base.getIndex());
  }

  /** Switches every extrusion chunk between lines and prisms without touching instance data. */
  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    for (const rec of this.chunks) {
      if (rec.chunk.kind === "travel") continue;
      this.copyBase(rec.geometry, q === "fast" ? this.lineBase : this.prismBase);
      const obj = q === "fast" ? new THREE.LineSegments(rec.geometry, this.lineMat) : new THREE.Mesh(rec.geometry, this.prismMat);
      obj.frustumCulled = false;
      obj.matrixAutoUpdate = false;
      obj.visible = rec.object.visible;
      this.extrudeGroup.remove(rec.object);
      this.extrudeGroup.add(obj);
      rec.object = obj;
    }
  }

  private cull: CullState | null = null;

  private chunkVisible(r: ChunkRecord, c: CullState) {
    // Same tests as the shader's visible(), applied to the chunk's ranges (±0.5 like the shader).
    if (r.layerMax < c.layerMin - 0.5 || r.layerMin > c.layerMax + 0.5) return false;
    if (c.playMode === 1 && r.seqMin > c.play) return false;
    if (c.playMode === 2 && r.t0Min >= c.play) return false;
    return true;
  }

  /**
   * Hides whole chunks that the shader would discard entirely (outside the layer range or
   * after the playback position). Purely an optimisation: the shader still filters per
   * segment, so a visible chunk renders exactly as before.
   */
  setCull(c: CullState) {
    this.cull = c;
    for (const r of this.chunks) r.object.visible = this.chunkVisible(r, c);
  }

  get drawCalls() {
    const n = (g: THREE.Group) => g.children.reduce((k, o) => k + (o.visible ? 1 : 0), 0);
    return n(this.extrudeGroup) + (this.travelGroup.visible ? n(this.travelGroup) : 0);
  }

  get gpuBytes() {
    return this.chunks.reduce((s, r) => s + chunkBytes(r.chunk), 0);
  }

  /** Iterates extrusion chunks (for picking, playback lookups). */
  *extrudeChunks() {
    for (const r of this.chunks) if (r.chunk.kind === "extrude") yield r.chunk;
  }

  clear() {
    for (const r of this.chunks) {
      r.geometry.dispose();
      r.object.removeFromParent();
    }
    this.chunks = [];
    this.extrudeCount = 0;
    this.travelCount = 0;
  }

  dispose() {
    this.clear();
    this.uniforms.uFilamentTex.value?.dispose();
    this.lineBase.dispose();
    this.prismBase.dispose();
    this.lineMat.dispose();
    this.prismMat.dispose();
    this.travelMat.dispose();
  }
  /**
   * Layer heights (v2.4): from the layer table (slicer comments or Z steps), normalised between
   * the thinnest and thickest printed layer. Returns that range for the legend.
   */
  setLayerHeights(heights: number[]): { min: number; max: number } | null {
    this.uniforms.uHeightTex.value?.dispose();
    this.uniforms.uHeightTex.value = null;
    const valid = heights.filter((h) => h > 0 && Number.isFinite(h));
    if (!valid.length) return null;
    const min = Math.min(...valid), max = Math.max(...valid);
    const W = Math.min(4096, heights.length), H = Math.ceil(heights.length / W);
    const data = new Uint8Array(W * H * 4);
    heights.forEach((h, i) => {
      const t = max - min > 1e-6 ? (h - min) / (max - min) : 0.5;
      data[i * 4] = Math.round(Math.max(0, Math.min(1, t)) * 255);
      data[i * 4 + 3] = 255;
    });
    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    tex.needsUpdate = true;
    this.uniforms.uHeightTex.value = tex;
    this.uniforms.uHeightTexSize.value.set(W, H);
    return { min, max };
  }
}

/** v2.7.1: the colour of the filament each layer is printed with (index → #RRGGBB). */
export function filamentTexture(r: ToolpathRenderer, colors: string[]) {
  r.uniforms.uFilamentTex.value?.dispose();
  r.uniforms.uFilamentTex.value = null;
  if (!colors.length) return;
  const W = Math.min(4096, colors.length), H = Math.ceil(colors.length / W);
  const data = new Uint8Array(W * H * 4);
  colors.forEach((hex, i) => {
    // Linear values, as srgb() gives the other colour uniforms.
    const c = srgb(hex);
    data[i * 4] = Math.round(c.x * 255); data[i * 4 + 1] = Math.round(c.y * 255); data[i * 4 + 2] = Math.round(c.z * 255); data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.needsUpdate = true;
  r.uniforms.uFilamentTex.value = tex;
  r.uniforms.uFilamentTexSize.value.set(W, H);
}

export function chunkBytes(c: SegmentChunk) {
  return c.pos.byteLength + c.feature.byteLength + (c.tool?.byteLength ?? 0) + c.speed.byteLength + c.flow.byteLength + c.layer.byteLength + c.seq.byteLength + c.t0.byteLength + c.t1.byteLength;
}

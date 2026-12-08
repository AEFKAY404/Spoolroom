import type { AnalyzerObserver } from "@/lib/gcode/analyzer";
import { interpolateArc } from "./arc";
import { FEATURE, FEATURE_COUNT, classifyFeature } from "./features";
import type { Bounds3, GeometryBudget, LayerInfo, SegmentChunk, ToolpathSummary, ToolpathWarning } from "./types";

const TRAVEL = 255;
const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/** Thinner than any practical layer height: smaller Z increases are creep, not layers. */
const MIN_LAYER_STEP = 0.03;
const DEFAULT_SPEED = 50; // mm/s, only for timing when a file never sets F

interface Pending {
  active: boolean;
  x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
  dx: number; dy: number; dz: number; len: number;
  e: number; feature: number; speedQ: number; layer: number; t0: number; t1: number;
  /** v2.7.2: the tool (or filament) extruding. */
  tool: number;
}

const emptyPending = (): Pending => ({
  active: false, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, dx: 0, dy: 0, dz: 0, len: 0,
  e: 0, feature: 0, speedQ: 0, layer: 0, t0: 0, t1: 0, tool: 0,
});

class ChunkWriter {
  count = 0;
  pos!: Float32Array; feature!: Uint8Array; tool!: Uint8Array; speed!: Uint16Array; flow!: Uint16Array;
  layer!: Float32Array; seq!: Float32Array; t0!: Float32Array; t1!: Float32Array;
  constructor(readonly kind: SegmentChunk["kind"], readonly size: number) {
    this.alloc();
  }
  private alloc() {
    const n = this.size;
    this.count = 0;
    this.pos = new Float32Array(n * 6);
    this.feature = new Uint8Array(n);
    this.tool = new Uint8Array(n);
    this.speed = new Uint16Array(n);
    this.flow = new Uint16Array(n);
    this.layer = new Float32Array(n);
    this.seq = new Float32Array(n);
    this.t0 = new Float32Array(n);
    this.t1 = new Float32Array(n);
  }
  get full() {
    return this.count >= this.size;
  }
  /** Returns a tight copy (so the transfer never ships unused capacity) and resets. */
  take(): SegmentChunk | null {
    if (this.count === 0) return null;
    const n = this.count;
    const chunk: SegmentChunk = {
      kind: this.kind, count: n,
      pos: this.pos.slice(0, n * 6), feature: this.feature.slice(0, n), tool: this.tool.slice(0, n), speed: this.speed.slice(0, n),
      flow: this.flow.slice(0, n), layer: this.layer.slice(0, n), seq: this.seq.slice(0, n),
      t0: this.t0.slice(0, n), t1: this.t1.slice(0, n),
    };
    this.alloc();
    return chunk;
  }
}

const grow = (b: Bounds3 | null, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Bounds3 => {
  if (!b) return { minX: Math.min(x0, x1), minY: Math.min(y0, y1), minZ: Math.min(z0, z1), maxX: Math.max(x0, x1), maxY: Math.max(y0, y1), maxZ: Math.max(z0, z1) };
  if (x0 < b.minX) b.minX = x0; if (x1 < b.minX) b.minX = x1;
  if (y0 < b.minY) b.minY = y0; if (y1 < b.minY) b.minY = y1;
  if (z0 < b.minZ) b.minZ = z0; if (z1 < b.minZ) b.minZ = z1;
  if (x0 > b.maxX) b.maxX = x0; if (x1 > b.maxX) b.maxX = x1;
  if (y0 > b.maxY) b.maxY = y0; if (y1 > b.maxY) b.maxY = y1;
  if (z0 > b.maxZ) b.maxZ = z0; if (z1 > b.maxZ) b.maxZ = z1;
  return b;
};

export interface BuilderOptions {
  budget: GeometryBudget;
  /** File size, used to decide up front whether to sample layers. */
  fileBytes?: number;
  /** Nominal layer height for spiral height-bands when the file has no layer comments. */
  nominalLayerHeight?: number;
  onChunk?: (chunk: SegmentChunk) => void;
  onLayers?: (from: number, layers: LayerInfo[]) => void;
}

/**
 * Turns the move stream of the accounting engine into renderable segments.
 *
 * - One interpretation: positions and E come from ExtrusionEngine (same as accounting).
 * - Extrusion = positive filament delta on a move with XY travel. Moves without positive E
 *   are travel (including retract-while-moving "wipes"). Z-only or stationary moves are
 *   not drawn; stationary positive E is reported separately (prime blobs).
 * - Consecutive collinear segments with the same feature/layer/speed/flow are merged.
 * - Layers come from slicer comments when present, otherwise from the Z of extrusion
 *   (travel Z-hops never start a layer). Spiral files without comments use height bands.
 * - Geometry respects a budget: if a file is expected to exceed it, every Nth layer is
 *   drawn (sampled). N starts from a size estimate and is raised at layer boundaries when
 *   the measured segment rate (via progress()) would overflow the budget, so the whole
 *   height stays represented. Only if that still overflows does drawing stop at a layer
 *   boundary (truncated).
 *   Statistics always cover the whole file.
 */
export class ToolpathBuilder implements AnalyzerObserver {
  private readonly ext: ChunkWriter;
  private readonly trv: ChunkWriter;
  private readonly pe = emptyPending();
  private readonly pt = emptyPending();
  private seq = 0;
  private time = 0;
  private feature: number = FEATURE.unknown;
  private layers: LayerInfo[] = [];
  private layer: LayerInfo | null = null;
  private layersSentUpTo = 0;
  private markers = 0;
  private pendingMarker = false;
  private pendingHeight: number | undefined;
  private negativeLayer = false;
  private inferredLayers = 0;
  private zExtrudeMoves = 0;
  private extrudeMovesTotal = 0;
  private drawnExtrude = 0;
  private drawnTravel = 0;
  private stride = 1;
  private initialStride = 1;
  /** First layer number drawn at a raised stride (adaptive sampling), if any. */
  private strideRaisedAt: number | null = null;
  private bytesSeen = 0;
  private layersClosed = 0;
  private layersClosedDrawn = 0;
  private stopAfterLayer: number | null = null;
  private stopped = false;
  private sawF = false;
  private readonly speedHist = new Uint32Array(1001);
  private readonly flowHist = new Uint32Array(1001);
  private readonly summary: ToolpathSummary;
  private readonly warned = new Set<string>();
  private arcInvalid = 0;
  private arcPlane = 0;
  private bezier = 0;
  private volumeUnknown = false;
  private tools = new Set<number>();
  private curTool = 0;
  /** Bounds of extrusion seen before any layer comment (start-up or model: decided later). */
  private preBounds: Bounds3 | null = null;

  constructor(private readonly opts: BuilderOptions) {
    this.ext = new ChunkWriter("extrude", opts.budget.chunk);
    this.trv = new ChunkWriter("travel", opts.budget.chunk);
    // Rough up-front estimate (~34 bytes per move line in typical slicer output).
    if (opts.fileBytes && opts.fileBytes / 34 > opts.budget.extrude * 1.5) {
      this.stride = Math.ceil(opts.fileBytes / 34 / opts.budget.extrude);
    }
    this.initialStride = this.stride;
    this.summary = {
      moves: 0, extrudeSegments: 0, travelSegments: 0, merged: 0, layers: 0, layerSource: "none", spiral: false,
      bounds: { model: null, startup: null, travel: null },
      featureMm: new Array(FEATURE_COUNT).fill(0), stationaryMm: 0, netMm: 0, timeS: 0,
      speed: { min: 0, max: 0, p05: 0, p95: 0 }, flow: { p05: 0, p95: 0 },
      sampledEvery: this.stride, sampledFromLayer: null, truncatedAfterLayer: null, warnings: [],
    };
  }

  // ---- comments ---------------------------------------------------------------------
  comment(t: string) {
    const type = /^TYPE:\s*(.+)$/i.exec(t);
    if (type) {
      this.feature = classifyFeature(type[1]);
      return;
    }
    // PrusaSlicer/Orca/Bambu ";LAYER_CHANGE", Cura ";LAYER:n", Simplify3D "; layer n, Z = z", Ideamaker ";LAYER:n".
    const cura = /^LAYER:\s*(-?\d+)/i.exec(t);
    if (cura || /^LAYER_CHANGE\b/i.test(t) || /^layer \d+, z = /i.test(t)) {
      this.markers++;
      this.pendingMarker = true;
      this.pendingHeight = undefined;
      this.negativeLayer = cura ? Number(cura[1]) < 0 : false;
      return;
    }
    const h = /^HEIGHT:\s*([\d.]+)/i.exec(t);
    if (h) this.pendingHeight = Number(h[1]);
  }

  // ---- moves ------------------------------------------------------------------------
  move(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    e: number, eVolume: boolean, f: number, rapid: boolean,
    arc: 0 | 2 | 3 | 5, i: number, j: number, r: number, plane: number, tool: number,
  ) {
    this.summary.moves++;
    this.curTool = tool;
    if (f > 0) this.sawF = true;
    if (eVolume && e !== 0) this.volumeUnknown = true;
    const speed = f > 0 ? f / 60 : DEFAULT_SPEED;
    const xy = x1 !== x0 || y1 !== y0 || arc === 2 || arc === 3;
    void rapid;

    if (!xy) {
      // Z-only or stationary move: time only; positive E here is a prime (or an unretract,
      // which the net-length reconciliation accounts for).
      const dz = Math.abs(z1 - z0);
      const de = Math.abs(e);
      this.time += Math.max(dz, de) / speed;
      if (e > 0) this.summary.stationaryMm += e;
      return;
    }
    if (e > 0) this.tools.add(tool);
    if (arc === 5) {
      this.bezier++;
      this.time += Math.hypot(x1 - x0, y1 - y0) / speed;
      return;
    }
    if (arc === 2 || arc === 3) {
      if (plane !== 17) {
        this.arcPlane++;
        return;
      }
      const pts = interpolateArc(x0, y0, z0, x1, y1, z1, arc === 2, i, j, r);
      if (!pts) {
        this.arcInvalid++;
        return;
      }
      const n = pts.length / 3;
      // Distribute E by length along the arc.
      let total = 0;
      let px = x0, py = y0, pz = z0;
      for (let k = 0; k < n; k++) {
        total += Math.hypot(pts[k * 3] - px, pts[k * 3 + 1] - py, pts[k * 3 + 2] - pz);
        px = pts[k * 3]; py = pts[k * 3 + 1]; pz = pts[k * 3 + 2];
      }
      px = x0; py = y0; pz = z0;
      for (let k = 0; k < n; k++) {
        const nx = pts[k * 3], ny = pts[k * 3 + 1], nz = pts[k * 3 + 2];
        const seg = Math.hypot(nx - px, ny - py, nz - pz);
        this.segment(px, py, pz, nx, ny, nz, total > 0 ? (e * seg) / total : 0, speed);
        px = nx; py = ny; pz = nz;
      }
      return;
    }
    this.segment(x0, y0, z0, x1, y1, z1, e, speed);
  }

  private segment(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, e: number, speed: number) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len === 0) return;
    const t0 = this.time;
    this.time += len / speed;
    const extruding = e > 0;
    if (extruding) this.extrusion(x0, y0, z0, x1, y1, z1, dz, e, len, speed, t0);
    else this.travel(x0, y0, z0, x1, y1, z1, len, speed, t0);
  }

  private extrusion(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, dz: number, e: number, len: number, speed: number, t0: number) {
    this.extrudeMovesTotal++;
    if (Math.abs(dz) > 1e-4) this.zExtrudeMoves++;
    const layer = this.layerFor(Math.max(z0, z1));
    let feature = this.feature;
    if (this.negativeLayer && feature !== FEATURE.skirt_brim && feature !== FEATURE.skirt && feature !== FEATURE.brim) feature = FEATURE.raft;

    this.summary.featureMm[feature] += e;
    layer.features |= 1 << feature;
    layer.extrudedMm += e;
    layer.t1 = this.time;
    if (layer.kind === "startup" || feature === FEATURE.purge || feature === FEATURE.wipe_tower) {
      this.summary.bounds.startup = grow(this.summary.bounds.startup, x0, y0, z0, x1, y1, z1);
    } else if (this.markers === 0) {
      this.preBounds = grow(this.preBounds, x0, y0, z0, x1, y1, z1);
    } else {
      this.summary.bounds.model = grow(this.summary.bounds.model, x0, y0, z0, x1, y1, z1);
    }
    const flowV = e / len;
    this.speedHist[Math.min(1000, Math.round(speed))]++;
    this.flowHist[Math.min(1000, Math.round(flowV * 10000))]++;

    if (!this.drawLayer(layer)) return;
    const speedQ = Math.min(65535, Math.round(speed * 10));
    const p = this.pe;
    if (p.active && p.feature === feature && p.tool === this.curTool && p.layer === layer.index && p.speedQ === speedQ && p.x1 === x0 && p.y1 === y0 && p.z1 === z0) {
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len, uz = (z1 - z0) / len;
      const pf = p.e / p.len;
      if (ux * p.dx + uy * p.dy + uz * p.dz > 0.99995 && Math.abs(flowV - pf) <= 0.03 * pf) {
        p.x1 = x1; p.y1 = y1; p.z1 = z1; p.len += len; p.e += e; p.t1 = this.time;
        this.summary.merged++;
        return;
      }
    }
    this.flushExtrude();
    Object.assign(p, { active: true, x0, y0, z0, x1, y1, z1, dx: (x1 - x0) / len, dy: (y1 - y0) / len, dz: (z1 - z0) / len, len, e, feature, speedQ, layer: layer.index, t0, t1: this.time, tool: this.curTool });
  }

  private travel(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, len: number, speed: number, t0: number) {
    this.summary.bounds.travel = grow(this.summary.bounds.travel, x0, y0, z0, x1, y1, z1);
    const layer = this.layer;
    const idx = layer ? layer.index : 0;
    if (layer && !this.drawLayer(layer)) return;
    if (this.stopped) return;
    const speedQ = Math.min(65535, Math.round(speed * 10));
    const p = this.pt;
    if (p.active && p.layer === idx && p.x1 === x0 && p.y1 === y0 && p.z1 === z0) {
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len, uz = (z1 - z0) / len;
      if (ux * p.dx + uy * p.dy + uz * p.dz > 0.99995) {
        p.x1 = x1; p.y1 = y1; p.z1 = z1; p.len += len; p.t1 = this.time;
        this.summary.merged++;
        return;
      }
    }
    this.flushTravel();
    Object.assign(p, { active: true, x0, y0, z0, x1, y1, z1, dx: (x1 - x0) / len, dy: (y1 - y0) / len, dz: (z1 - z0) / len, len, e: 0, feature: TRAVEL, speedQ, layer: idx, t0, t1: this.time });
  }

  /** Whether this layer's geometry is drawn (sampling + budget). */
  private drawLayer(layer: LayerInfo): boolean {
    if (this.stopped) return false;
    if (this.stopAfterLayer !== null && layer.index > this.stopAfterLayer) {
      this.stopped = true;
      this.summary.truncatedAfterLayer = this.stopAfterLayer;
      return false;
    }
    return layer.kind === "startup" || this.stride === 1 || (layer.number - 1) % this.stride === 0;
  }

  // ---- layers -----------------------------------------------------------------------
  private layerFor(z: number): LayerInfo {
    const cur = this.layer;
    if (this.pendingMarker) {
      this.pendingMarker = false;
      if (this.markers === 1 && this.layers.length > 0) this.reclassifyAsStartup();
      return this.openLayer(z, "comment");
    }
    if (this.markers > 0 && cur) return cur;
    // No layer comments (yet): infer from the height of extrusion; travel never starts a layer.
    if (!cur) return this.openLayer(z, "inferred");
    if (this.isSpiral()) {
      const band = this.opts.nominalLayerHeight ?? 0.2;
      if (z >= cur.z + band * 0.95 || z < cur.z - 0.5) return this.openLayer(z, "height-band");
      return cur;
    }
    // Z creeping up by less than any real layer height (spiral/vase, non-planar moves) is
    // not a new layer; only a step of at least MIN_LAYER_STEP is.
    if (z >= cur.z + MIN_LAYER_STEP || z < cur.z - 0.5) return this.openLayer(z, "inferred");
    return cur;
  }

  /** Extrusion before the first layer comment (purge lines, priming) is the start-up block. */
  private reclassifyAsStartup() {
    for (const l of this.layers) {
      l.kind = "startup";
      l.number = 0;
      this.inferredLayers = Math.max(0, this.inferredLayers - (l.source === "comment" ? 0 : 1));
      l.source = "comment";
    }
    if (this.preBounds) {
      this.summary.bounds.startup = merge(this.summary.bounds.startup, this.preBounds);
      this.preBounds = null;
    }
    this.layersSentUpTo = 0;
  }

  /** Bytes of the file consumed so far (enables adaptive sampling). */
  progress(bytes: number) {
    this.bytesSeen = bytes;
  }

  /**
   * Raises the layer stride when the segments drawn so far, extrapolated over the rest of
   * the file, would exceed the budget. Never lowers it. Aims at 92 % of the budget.
   */
  private adaptStride(nextNumber: number) {
    const total = this.opts.fileBytes;
    if (!total || this.bytesSeen <= 0 || this.stopped) return;
    const f = this.bytesSeen / total;
    if (f < 0.02 || f >= 1 || this.drawnExtrude < 2000) return;
    if (this.layersClosedDrawn === 0) return;
    const room = this.opts.budget.extrude * 0.92 - this.drawnExtrude;
    // Segments per byte if every layer were drawn: what was drawn, scaled by the share of layers skipped.
    const fullRate = (this.drawnExtrude * (this.layersClosed / this.layersClosedDrawn)) / this.bytesSeen;
    const needed = room <= 0 ? 1000 : Math.min(1000, Math.ceil((fullRate * (total - this.bytesSeen)) / room));
    if (needed > this.stride) {
      this.stride = needed;
      this.strideRaisedAt ??= nextNumber;
    }
  }

  private openLayer(z: number, source: LayerInfo["source"]): LayerInfo {
    const prev = this.layer;
    // Budget check at a layer boundary: stop drawing once the extrusion budget is spent.
    if (prev && this.stopAfterLayer === null && this.drawnExtrude >= this.opts.budget.extrude) this.stopAfterLayer = prev.index;
    this.flushExtrude();
    this.flushTravel();
    if (prev) prev.seqEnd = this.seq;
    if (prev?.kind === "layer") {
      this.layersClosed++;
      if (prev.drawn > 0) this.layersClosedDrawn++;
    }
    let lastReal: LayerInfo | undefined;
    let count = 0;
    for (const l of this.layers) if (l.kind === "layer") {
      lastReal = l;
      count++;
    }
    this.adaptStride(count + 1);
    const height = this.pendingHeight ?? (lastReal ? Math.max(0, z - lastReal.z) : z);
    if (source !== "comment") this.inferredLayers++;
    const info: LayerInfo = {
      index: this.layers.length, number: count + 1, kind: "layer", z, height: Math.round(height * 1000) / 1000, source,
      features: 0, extrudedMm: 0, seqStart: this.seq, seqEnd: this.seq, t0: this.time, t1: this.time, drawn: 0,
    };
    this.layers.push(info);
    this.layer = info;
    this.pendingHeight = undefined;
    return info;
  }

  private isSpiral() {
    if (this.extrudeMovesTotal < 200) return false;
    const s = this.zExtrudeMoves / this.extrudeMovesTotal > 0.5;
    if (s) this.summary.spiral = true;
    return s;
  }

  // ---- output -----------------------------------------------------------------------
  private flushExtrude() {
    const p = this.pe;
    if (!p.active) return;
    p.active = false;
    const w = this.ext;
    const k = w.count;
    w.pos.set([p.x0, p.y0, p.z0, p.x1, p.y1, p.z1], k * 6);
    w.feature[k] = p.feature;
    w.tool[k] = Math.min(255, p.tool);
    w.speed[k] = p.speedQ;
    w.flow[k] = Math.min(65535, Math.round((p.e / p.len) * 100000));
    w.layer[k] = p.layer;
    w.seq[k] = this.seq++;
    w.t0[k] = p.t0;
    w.t1[k] = p.t1;
    w.count++;
    this.drawnExtrude++;
    this.summary.extrudeSegments++;
    const l = this.layers[p.layer];
    if (l) l.drawn++;
    if (w.full) this.emit(w);
    // Hard stop if a single layer blows far past the budget (e.g. a huge first layer).
    if (this.drawnExtrude >= this.opts.budget.extrude * 1.15 && !this.stopped) {
      this.stopped = true;
      this.summary.truncatedAfterLayer = Math.max(0, p.layer - 1);
    }
  }

  private flushTravel() {
    const p = this.pt;
    if (!p.active) return;
    p.active = false;
    if (this.drawnTravel >= this.opts.budget.travel) {
      this.seq++;
      return;
    }
    const w = this.trv;
    const k = w.count;
    w.pos.set([p.x0, p.y0, p.z0, p.x1, p.y1, p.z1], k * 6);
    w.feature[k] = TRAVEL;
    w.speed[k] = p.speedQ;
    w.flow[k] = 0;
    w.layer[k] = p.layer;
    w.seq[k] = this.seq++;
    w.t0[k] = p.t0;
    w.t1[k] = p.t1;
    w.count++;
    this.drawnTravel++;
    this.summary.travelSegments++;
    if (w.full) this.emit(w);
  }

  private emit(w: ChunkWriter) {
    const chunk = w.take();
    if (chunk) this.opts.onChunk?.(chunk);
    this.sendLayers(false);
  }

  private sendLayers(all: boolean) {
    // Every layer except the open one is final; resend from the first unsent one.
    const upTo = all ? this.layers.length : Math.max(0, this.layers.length - 1);
    if (upTo > this.layersSentUpTo || all) {
      const from = Math.min(this.layersSentUpTo, upTo);
      this.opts.onLayers?.(from, this.layers.slice(from, all ? undefined : upTo));
      this.layersSentUpTo = upTo;
    }
  }

  /**
   * Emits whatever has been built so far as (partial) chunks. The worker calls this a few
   * times a second so geometry appears progressively even when chunks fill slowly
   * (sampled or small files).
   */
  flushPartial() {
    this.flushExtrude();
    this.flushTravel();
    for (const w of [this.ext, this.trv]) {
      const c = w.take();
      if (c) this.opts.onChunk?.(c);
    }
    this.sendLayers(false);
  }

  /** Flushes everything and returns the summary. `netMm` is the accounting engine's net length. */
  finish(netMm: number): ToolpathSummary {
    this.flushExtrude();
    this.flushTravel();
    if (this.layer) this.layer.seqEnd = this.seq;
    if (this.preBounds) {
      // Never saw a layer comment: everything was model extrusion.
      this.summary.bounds.model = merge(this.summary.bounds.model, this.preBounds);
      this.preBounds = null;
    }
    for (const w of [this.ext, this.trv]) {
      const c = w.take();
      if (c) this.opts.onChunk?.(c);
    }
    this.sendLayers(true);
    const s = this.summary;
    s.layers = this.layers.filter((l) => l.kind === "layer").length;
    s.layerSource = this.layers.length === 0 ? "none" : this.markers === 0 ? "inferred" : this.inferredLayers > 0 ? "mixed" : "comment";
    s.netMm = netMm;
    s.timeS = this.time;
    s.spiral = s.spiral || this.isSpiral();
    s.speed = percentiles(this.speedHist, 1);
    const fl = percentiles(this.flowHist, 1 / 10000);
    s.flow = { p05: fl.p05, p95: fl.p95 };

    const warn = (code: ToolpathWarning["code"], message: string) => {
      if (!this.warned.has(code)) {
        this.warned.add(code);
        s.warnings.push({ code, message });
      }
    };
    if (this.arcInvalid) warn("arc_invalid", `${this.arcInvalid} arc move(s) had inconsistent centre/radius and weren't drawn.`);
    if (this.arcPlane) warn("arc_plane", `${this.arcPlane} arc move(s) use the XZ/YZ plane (G18/G19), which isn't drawn.`);
    if (this.bezier) warn("bezier_skipped", `${this.bezier} Bézier move(s) (G5) aren't drawn.`);
    if (this.volumeUnknown) warn("volumetric_unknown_diameter", "Volumetric extrusion without a filament diameter: flow colours use mm³/mm.");
    if (!this.sawF && s.moves > 0) warn("no_feed_rate", `The file sets no feed rates; timing assumes ${DEFAULT_SPEED} mm/s.`);
    if (s.layerSource === "inferred" || s.layerSource === "mixed") warn("inferred_layers", "The file has no (or incomplete) layer comments: layer boundaries were inferred from the height of extrusion.");
    if (s.spiral) warn("spiral", "Spiral (vase) toolpath: the nozzle rises continuously, so layers are height bands rather than flat slices.");
    s.sampledEvery = this.stride;
    s.sampledFromLayer = this.stride > 1 ? (this.initialStride > 1 ? 1 : this.strideRaisedAt) : null;
    if (this.stride > 1) {
      const from = this.strideRaisedAt !== null && this.initialStride !== this.stride
        ? (this.initialStride > 1 ? ` (every ${nth(this.initialStride)} below layer ${this.strideRaisedAt})` : ` from layer ${this.strideRaisedAt} up (every layer below it)`)
        : "";
      warn("sampled", `Large file: every ${nth(this.stride)} layer is drawn${from} to stay within this device's geometry budget. Statistics cover the whole file.`);
    }
    if (s.truncatedAfterLayer !== null) warn("truncated", `Geometry budget reached: layers after ${s.truncatedAfterLayer} aren't drawn. Statistics cover the whole file.`);
    if (this.drawnTravel >= this.opts.budget.travel) warn("travel_limited", `Only the first ${this.opts.budget.travel.toLocaleString("en")} travel moves are drawn (device limit). Extrusion and statistics aren't affected.`);
    if (this.tools.size > 1) warn("multi_tool", `${this.tools.size} tools extrude; Preview’s “By material” colours show which (for slices made here).`);
    if (s.extrudeSegments === 0) warn("no_geometry", "No extrusion moves were found to draw.");
    return s;
  }

  getLayers() {
    return this.layers;
  }
}

function merge(a: Bounds3 | null, b: Bounds3): Bounds3 {
  return grow(grow(a, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ), b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ);
}

function percentiles(hist: Uint32Array, scale: number) {
  let total = 0;
  for (const v of hist) total += v;
  if (total === 0) return { min: 0, max: 0, p05: 0, p95: 0 };
  let acc = 0;
  let min = -1, max = 0, p05 = -1, p95 = -1;
  for (let i = 0; i < hist.length; i++) {
    if (hist[i] === 0) continue;
    if (min < 0) min = i;
    max = i;
    acc += hist[i];
    if (p05 < 0 && acc >= total * 0.05) p05 = i;
    if (p95 < 0 && acc >= total * 0.95) p95 = i;
  }
  return { min: min * scale, max: max * scale, p05: p05 * scale, p95: p95 * scale };
}

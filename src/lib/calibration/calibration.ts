/**
 * Guided calibration (v2.3): generated test models whose printing parameter changes by height.
 *
 * A test is a model plus structured steps — at height z, set command S value — never G-code
 * text. The engine adapter turns the steps into conditionals in the printer's layer-change
 * template (`orcawasm/mapping.ts`, verified in tests/engine/calibration.test.ts); the slice
 * request is validated like any other (temperatures within the printer's limits, speeds within
 * its maximum) and the G-code validator checks that each change happens at its height.
 *
 * Only commands every supported firmware (Marlin, Klipper) understands: M104 (nozzle
 * temperature), M221 (flow %), M220 (speed %). Pressure advance and retraction tests need
 * firmware-specific commands or per-layer engine settings and are deferred.
 */
import { ShapeUtils, Vector2 } from "three";
import type { PrintSettings } from "@/lib/slicing/settings/schema";

export type CalibrationKind = "temperature" | "flow" | "maxflow";
export type CalibrationCommand = "M104" | "M221" | "M220";

/** One change: from the first layer printed above `z` (mm, model height), `command S value`. */
export interface CalibrationStep {
  z: number;
  command: CalibrationCommand;
  value: number;
}

/** What the slice request carries for a calibration plate. */
export interface SliceCalibration {
  kind: CalibrationKind;
  steps: CalibrationStep[];
}

export interface CalibrationSegment {
  index: number;
  z0: number;
  z1: number;
  /** The tested value (°C, flow %, mm³/s). */
  value: number;
  label: string;
}

export interface CalibrationTest {
  kind: CalibrationKind;
  name: string;
  positions: Float32Array;
  steps: CalibrationStep[];
  segments: CalibrationSegment[];
  /** Settings the test needs (applied to this plate's slice only). */
  overrides: Partial<PrintSettings>;
  /** How to read the print. */
  guide: string[];
  /** Settings to apply for a chosen segment. */
  result: (segment: CalibrationSegment) => Partial<PrintSettings>;
  unit: string;
}

/** The printer facts a test is sized to. */
export interface CalibrationPrinter {
  /** XY speed limit, mm/s (0: unknown). */
  maxSpeed: number;
  /** Largest layer height the profile recommends, mm. */
  layerMax: number;
  nozzle: number;
}

/** Max-flow test geometry: thick layers and wide lines, so high flows need less speed. */
export function maxflowLines(pr: CalibrationPrinter) {
  const lh = Math.round(Math.min(pr.layerMax, pr.nozzle * 0.75) * 100) / 100;
  const lw = Math.round(pr.nozzle * 1.5 * 100) / 100;
  return { lh, lw, cap: pr.maxSpeed > 0 ? Math.floor(pr.maxSpeed * lh * lw * 2) / 2 : 40 };
}

export interface CalibrationParams {
  start: number;
  end: number;
  step: number;
}

export const CALIBRATIONS: { kind: CalibrationKind; label: string; blurb: string; unit: string; defaults: (s: PrintSettings, range: [number, number], pr: CalibrationPrinter) => CalibrationParams; limits: (range: [number, number], maxTemp: number) => { min: number; max: number; stepMin: number; stepMax: number } }[] = [
  {
    kind: "temperature", label: "Temperature tower", unit: "°C",
    blurb: "One block per temperature, hottest at the bottom. Pick the block with the best bridges, least stringing and cleanest surface.",
    defaults: (s, r) => ({ start: Math.min(r[1], Math.round(s.nozzleTemp / 5) * 5 + 15), end: Math.max(r[0], Math.round(s.nozzleTemp / 5) * 5 - 15), step: 5 }),
    limits: (r, maxTemp) => ({ min: Math.max(150, r[0] - 10), max: Math.min(maxTemp, r[1] + 10), stepMin: 1, stepMax: 20 }),
  },
  {
    kind: "flow", label: "Flow rate", unit: "%",
    blurb: "A staircase; each step's top is printed at a different flow. Pick the step whose top is smooth and closed without ridges.",
    defaults: () => ({ start: 90, end: 110, step: 5 }),
    limits: () => ({ min: 70, max: 130, stepMin: 1, stepMax: 10 }),
  },
  {
    kind: "maxflow", label: "Maximum volumetric speed", unit: "mm³/s",
    blurb: "A single-wall vase that prints faster as it rises. Note the height where the wall turns thin, rough or gappy.",
    defaults: (s, _r, pr) => {
      const cap = maxflowLines(pr).cap;
      return { start: Math.min(Math.max(2, Math.round(s.maxVolumetricSpeed / 2)), Math.max(1, cap - 4)), end: Math.min(Math.round(s.maxVolumetricSpeed * 1.5), cap), step: 1 };
    },
    limits: () => ({ min: 1, max: 60, stepMin: 0.5, stepMax: 10 }),
  },
];

/** Values from start to end (either direction) in steps; at most 12. */
export function values(p: CalibrationParams): number[] {
  const dir = p.end >= p.start ? 1 : -1;
  const out: number[] = [];
  for (let v = p.start; dir > 0 ? v <= p.end + 1e-9 : v >= p.end - 1e-9; v += dir * Math.abs(p.step)) {
    out.push(Math.round(v * 100) / 100);
    if (out.length > 12) break;
  }
  return out;
}

type P2 = [number, number];
/** A closed, outward-facing prism: an XZ profile (with holes) extruded along Y, centred on its bounding box. */
export function extrudeXZ(contour: P2[], holes: P2[][], depth: number): Float32Array {
  const area = (pts: P2[]) => pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const ccw = (pts: P2[], want: boolean) => ((area(pts) > 0) === want ? pts : [...pts].reverse());
  const outer = ccw(contour, true);
  const inner = holes.map((h) => ccw(h, false));
  const out: number[] = [];
  const y0 = -depth / 2, y1 = depth / 2;
  type V3 = [number, number, number];
  /** Adds a triangle facing `n`. */
  const face = (a: V3, b: V3, c: V3, n: V3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) out.push(...a, ...c, ...b);
    else out.push(...a, ...b, ...c);
  };
  const all = [outer, ...inner].flat();
  const tris = ShapeUtils.triangulateShape(outer.map((p) => new Vector2(p[0], p[1])), inner.map((h) => h.map((p) => new Vector2(p[0], p[1]))));
  for (const [i, j, k] of tris) {
    const [a, b, c] = [all[i], all[j], all[k]];
    face([a[0], y1, a[1]], [b[0], y1, b[1]], [c[0], y1, c[1]], [0, 1, 0]);
    face([a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y0, c[1]], [0, -1, 0]);
  }
  for (const ring of [outer, ...inner]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      // Outer CCW / holes CW: the solid is on the left of each edge, so outward is to the right.
      const n: V3 = [q[1] - p[1], 0, -(q[0] - p[0])];
      face([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], n);
      face([p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], n);
    }
  }
  // Centre on the bounding box, like the primitive shapes.
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, z] of outer) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  for (let i = 0; i < out.length; i += 3) { out[i] -= cx; out[i + 2] -= cz; }
  return new Float32Array(out);
}

const fmt = (v: number) => String(Math.round(v * 100) / 100);

/** Builds a test for the current settings. `maxSpeed`: the printer's XY limit (0: unknown). */
export function buildCalibration(kind: CalibrationKind, p: CalibrationParams, s: PrintSettings, pr: CalibrationPrinter): CalibrationTest {
  const vals = values(p);
  if (vals.length < 2) throw new Error("Choose at least two values.");
  if (kind === "temperature") {
    // Each block: a 1 mm floor, two 8 mm pillars and a 2 mm bridge over a 20 mm gap (stringing,
    // bridging and surface in one block), 10 mm tall.
    const W = 36, H = 10, D = 10;
    const holes: P2[][] = vals.map((_, k) => [[8, k * H + 1], [W - 8, k * H + 1], [W - 8, k * H + H - 2], [8, k * H + H - 2]]);
    const segments = vals.map((v, k) => ({ index: k, z0: k * H, z1: (k + 1) * H, value: v, label: `${v} °C` }));
    return {
      kind, name: `Temperature tower ${vals[0]}–${vals.at(-1)} °C`, unit: "°C",
      positions: extrudeXZ([[0, 0], [W, 0], [W, vals.length * H], [0, vals.length * H]], holes, D),
      steps: vals.slice(1).map((v, k) => ({ z: (k + 1) * H, command: "M104", value: v })),
      segments,
      overrides: { nozzleTemp: vals[0], nozzleTempFirstLayer: vals[0], adaptiveLayers: false, supportEnabled: false, spiralVase: false },
      guide: [
        "Blocks count from the bottom; the bottom block prints at the first temperature.",
        "Look at each block's bridge (sagging), the gap between the pillars (strings) and the outer walls (gloss, layer lines).",
        "Choose the coolest block that still bridges cleanly and has well-bonded layers; hotter usually means more stringing.",
      ],
      result: (seg) => ({ nozzleTemp: seg.value }),
    };
  }
  if (kind === "flow") {
    // A staircase on a 1 mm base: step k's top is printed at its own flow.
    const S = 12, Hs = 4, D = 20, base = 1;
    const n = vals.length;
    const pts: P2[] = [[0, 0], [n * S, 0], [n * S, base + n * Hs]];
    for (let k = n - 1; k >= 0; k--) {
      pts.push([k * S, base + (k + 1) * Hs]);
      if (k > 0) pts.push([k * S, base + k * Hs]);
    }
    const ring = pts; // k = 0 closes the profile at [0, base + Hs]
    const segments = vals.map((v, k) => ({ index: k, z0: base + k * Hs, z1: base + (k + 1) * Hs, value: v, label: `${v} %` }));
    const ratio = s.flowRatio;
    return {
      kind, name: `Flow rate ${vals[0]}–${vals.at(-1)} %`, unit: "%",
      positions: extrudeXZ(ring, [], D),
      steps: vals.map((v, k) => ({ z: base + k * Hs, command: "M221", value: v })),
      segments,
      overrides: { adaptiveLayers: false, supportEnabled: false, spiralVase: false, ironingType: "no ironing", topLayers: Math.max(4, s.topLayers) },
      guide: [
        "Steps count from the lowest; each step's top surface is printed at its flow.",
        "Too little flow leaves gaps between the top lines; too much leaves ridges and a rough, shiny edge.",
        `Choose the step whose top is closed and smooth. Its percentage scales today's flow ratio (${ratio}).`,
      ],
      result: (seg) => ({ flowRatio: Math.round(ratio * seg.value * 10) / 1000 }),
    };
  }
  // Maximum volumetric speed: a single-wall vase whose speed rises by M220 every 5 mm.
  const H = 5, r = 15;
  const { lw, lh } = maxflowLines(pr);
  const maxSpeed = pr.maxSpeed;
  const base = vals[0];
  const speed0 = base / (lw * lh);
  const segments = vals.map((v, k) => ({ index: k, z0: 1 + k * H, z1: 1 + (k + 1) * H, value: v, label: `${fmt(v)} mm³/s` }));
  const top = speed0 * (vals.at(-1)! / base);
  if (maxSpeed > 0 && top > maxSpeed) throw new Error(`The fastest step would need ${Math.round(top)} mm/s; this printer is limited to ${maxSpeed} mm/s, so the test can reach ${maxflowLines(pr).cap} mm³/s at most. Lower the end value.`);
  return {
    kind, name: `Max volumetric speed ${fmt(vals[0])}–${fmt(vals.at(-1)!)} mm³/s`, unit: "mm³/s",
    positions: cylinderZ(r, 1 + vals.length * H),
    steps: vals.map((v, k) => ({ z: 1 + k * H, command: "M220", value: Math.round((100 * v) / base) })),
    segments,
    overrides: {
      spiralVase: true, adaptiveLayers: false, supportEnabled: false, wallLoops: 1, topLayers: 0, bottomLayers: 3, infillDensity: 0,
      outerWallSpeed: Math.round(speed0 * 10) / 10, slowDownForCooling: false, maxVolumetricSpeed: Math.min(100, Math.ceil(base + 1)),
      layerHeight: lh, firstLayerHeight: Math.max(s.firstLayerHeight, lh), outerWallWidth: lw, lineWidth: lw,
    },
    guide: [
      `The vase prints ${lh} mm layers with ${lw} mm lines. It starts at ${fmt(base)} mm³/s (${Math.round(speed0)} mm/s) above its 1 mm base and rises by one step every 5 mm.`,
      "Find the height where the wall first turns thin, rough or gappy, and count the 5 mm bands up from the base.",
      "Choose the last band before that: it becomes the material's maximum volumetric speed.",
    ],
    result: (seg) => ({ maxVolumetricSpeed: seg.value }),
  };
}

/** Closed cylinder standing on Z, centred. */
function cylinderZ(r: number, h: number, n = 96): Float32Array {
  const out: number[] = [];
  const z0 = -h / 2, z1 = h / 2;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * 2 * Math.PI, a1 = (((i + 1) % n) / n) * 2 * Math.PI;
    const p = (a: number, z: number) => [r * Math.cos(a), r * Math.sin(a), z];
    out.push(0, 0, z0, ...p(a1, z0), ...p(a0, z0));
    out.push(0, 0, z1, ...p(a0, z1), ...p(a1, z1));
    out.push(...p(a0, z0), ...p(a1, z0), ...p(a1, z1));
    out.push(...p(a0, z0), ...p(a1, z1), ...p(a0, z1));
  }
  return new Float32Array(out);
}

/**
 * The steps as conditionals for the printer's layer-change template. `layer_z` is the top of
 * the layer being started; with fixed layers exactly one layer falls in each window.
 */
export function calibrationTemplate(steps: CalibrationStep[], layerHeight: number): string {
  return steps.map((st) => `{if layer_z > ${fmt4(st.z)} and layer_z <= ${fmt4(st.z + layerHeight)}}${st.command} S${fmt(st.value)}{endif}`).join("\n");
}
const fmt4 = (v: number) => String(Math.round(v * 10000) / 10000);

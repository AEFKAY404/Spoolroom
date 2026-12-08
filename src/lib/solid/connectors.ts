/**
 * Cut connectors (v2.11): alignment pins with matching sockets, separate dowels, and slide-in
 * joints (dovetail, rectangular key) across a planar cut — built with Manifold so both pieces stay
 * watertight and every positive shape has its negative at exactly the same place.
 *
 * Coordinates are metric: the object's mesh with its rotation and scale applied (no translation),
 * so a 5 mm pin is 5 mm and round in the printed part whatever the object's scale. Connector
 * positions are given in the cut plane's own 2D frame (u, v), measured from the point of the plane
 * nearest the object's origin.
 *
 * Nothing here can promise strength or a perfect physical fit: clearance depends on the printer,
 * the material and its calibration. The checks only catch geometry that can't work.
 */
import { SolidError, countParts, mat4 } from "./bridge";
import type { CrossSection, Kernel, Manifold } from "./kernel";

export type Vec3 = [number, number, number];
export type ConnectorKind = "round-pin" | "square-pin" | "dowel" | "dovetail" | "key";
export const CONNECTOR_KINDS: { id: ConnectorKind; label: string; joint: boolean }[] = [
  { id: "round-pin", label: "Round pin", joint: false },
  { id: "square-pin", label: "Square pin", joint: false },
  { id: "dowel", label: "Separate dowel", joint: false },
  { id: "dovetail", label: "Dovetail (slide-in)", joint: true },
  { id: "key", label: "Rectangular key (slide-in)", joint: true },
];

export interface ConnectorSpec {
  kind: ConnectorKind;
  /** Diameter (round), side (square), or width at the root (joints), mm. */
  size: number;
  /** Pin protrusion, dowel length, or joint height, mm. */
  length: number;
  /** Socket depth (pins: per socket; dowels: each side). Defaults from the length. */
  depth?: number;
  /** Gap added on every side of the negative shape, mm. */
  clearance: number;
  /** Position in the plane (mm) and turn around the plane normal (degrees; joints slide along their turned v). */
  u: number;
  v: number;
  rotationDeg: number;
}

export const CONNECTOR_DEFAULTS: Record<ConnectorKind, Pick<ConnectorSpec, "size" | "length" | "clearance">> = {
  "round-pin": { size: 5, length: 6, clearance: 0.2 },
  "square-pin": { size: 5, length: 6, clearance: 0.2 },
  dowel: { size: 5, length: 12, clearance: 0.2 },
  dovetail: { size: 8, length: 5, clearance: 0.25 },
  key: { size: 6, length: 5, clearance: 0.25 },
};
/** Material kept around every socket and pin root. */
export const MIN_WALL = 1.2;
const EMBED = 0.6;

export interface PlaneFrame { n: Vec3; d: number; u: Vec3; v: Vec3; origin: Vec3 }

const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The plane n·x = d with a deterministic in-plane basis (u roughly along +X, or +Y for vertical normals). */
export function planeFrame(normal: Vec3, d: number): PlaneFrame {
  const n = norm(normal);
  const ref: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  // u = ref projected onto the plane.
  const dot = ref[0] * n[0] + ref[1] * n[1] + ref[2] * n[2];
  const u = norm([ref[0] - dot * n[0], ref[1] - dot * n[1], ref[2] - dot * n[2]]);
  const v = cross(n, u);
  return { n, d, u, v, origin: [n[0] * d, n[1] * d, n[2] * d] };
}

/**
 * Plane-local → metric pose of one connector: x along its turned u, z along n, origin on the plane.
 * Pure arithmetic, shared by the geometry and the viewport preview.
 */
export function connectorPose(f: PlaneFrame, c: Pick<ConnectorSpec, "u" | "v" | "rotationDeg">): { lin: number[]; o: Vec3 } {
  const a = (c.rotationDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const x: Vec3 = [f.u[0] * ca + f.v[0] * sa, f.u[1] * ca + f.v[1] * sa, f.u[2] * ca + f.v[2] * sa];
  const y = cross(f.n, x);
  const o: Vec3 = [f.origin[0] + f.u[0] * c.u + f.v[0] * c.v, f.origin[1] + f.u[1] * c.u + f.v[1] * c.v, f.origin[2] + f.u[2] * c.u + f.v[2] * c.v];
  // Row-major linear map local → metric (columns x, y, n).
  return { lin: [x[0], y[0], f.n[0], x[1], y[1], f.n[1], x[2], y[2], f.n[2]], o };
}
function frameOf(f: PlaneFrame, c: Pick<ConnectorSpec, "u" | "v" | "rotationDeg">) {
  const { lin, o } = connectorPose(f, c);
  return mat4(lin, o);
}

/** Pin protrusion / socket depth as the geometry uses them (for previews and labels). */
export const connectorDepth = (c: ConnectorSpec) => socketDepth(c);

/** Applies `f` and frees the input (WebAssembly memory isn't garbage-collected). */
export function moved(m: Manifold, f: (m: Manifold) => Manifold): Manifold { const r = f(m); if (r !== m) m.delete(); return r; }

/** A prism of the footprint (local XY) from z0 to z1 (local z = along the normal). */
function footprint(k: Kernel, kind: ConnectorKind, size: number, grow: number, z0: number, z1: number, segs = 48): Manifold {
  const h = z1 - z0;
  if (kind === "square-pin") return moved(k.Manifold.cube([size + 2 * grow, size + 2 * grow, h], true), (m) => m.translate([0, 0, (z0 + z1) / 2]));
  return moved(k.Manifold.cylinder(h, size / 2 + grow, size / 2 + grow, segs, false), (m) => m.translate([0, 0, z0]));
}

/** Slide-in joint profile in local (x, z), extruded along local y over `span` (centred). */
function jointPrism(k: Kernel, kind: ConnectorKind, width: number, height: number, grow: number, span: number, zBase: number): Manifold {
  const w = width / 2 + grow, top = height + grow;
  // Dovetail: wider at the top (locks against pulling apart along the normal); key: rectangle.
  const t = kind === "dovetail" ? w + height * Math.tan((15 * Math.PI) / 180) : w;
  const cs: CrossSection = new k.CrossSection([[[-w, zBase], [w, zBase], [t, top], [-t, top]]], "Positive");
  // Profile in (x, z): extrude along +Z then turn so the extrusion runs along local y.
  const prism = moved(moved(cs.extrude(span), (m) => m.translate([0, 0, -span / 2])), (m) => m.rotate([90, 0, 0]));
  cs.delete();
  return prism;
}

export interface ConnectorIssue { index: number; problem: "outside" | "overlap" | "splits" | "empty"; text: string }
export interface ConnectorReport { issues: ConnectorIssue[]; sockets: number; pins: number; dowels: number }

const footRadius = (c: ConnectorSpec) => (c.kind === "square-pin" ? ((c.size / 2 + c.clearance) * Math.SQRT2) : c.size / 2 + c.clearance);
const socketDepth = (c: ConnectorSpec) => c.depth ?? (c.kind === "dowel" ? c.length / 2 + 0.5 : c.length + 0.5);

/** How much of `probe` lies outside `solid` (fraction of the probe's volume). */
function outsideFraction(k: Kernel, probe: Manifold, solid: Manifold): number {
  const v = probe.volume();
  if (v <= 0) return 0;
  const out = probe.subtract(solid);
  const f = out.volume() / v;
  out.delete();
  return f;
}

export interface ConnectorResult { above: Manifold; below: Manifold; dowels: Manifold[]; report: ConnectorReport }

/**
 * Cuts `solid` (metric frame) by the plane and adds the connectors. `above` is the side the normal
 * points to. Pins are attached to the below side; sockets go into the above side. Owned results:
 * the caller deletes above, below and dowels. Issues are reported, never silently fixed.
 */
export function cutWithConnectors(k: Kernel, solid: Manifold, f: PlaneFrame, specs: ConnectorSpec[], opts: { wall?: number; check?: boolean } = {}): ConnectorResult {
  const wall = opts.wall ?? MIN_WALL;
  const [aboveRaw, belowRaw] = solid.splitByPlane(f.n, f.d);
  if (aboveRaw.isEmpty() || belowRaw.isEmpty()) {
    aboveRaw.delete(); belowRaw.delete();
    throw new SolidError("failed", "The plane doesn't cross the object: move it into the model.");
  }
  const issues: ConnectorIssue[] = [];
  const bb = solid.boundingBox();
  const span = 2 * Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]) + 10;
  const adds: Manifold[] = [], subsAbove: Manifold[] = [], subsBelow: Manifold[] = [], dowels: Manifold[] = [];
  let pins = 0, sockets = 0;
  const free: Manifold[] = [];
  try {
    specs.forEach((c, i) => {
      const T = frameOf(f, c);
      const place = (m: Manifold) => { const p = m.transform(T); m.delete(); return p; };
      const joint = c.kind === "dovetail" || c.kind === "key";
      if (joint) {
        const prism = place(jointPrism(k, c.kind, c.size, c.length, 0, span, -EMBED));
        const key = prism.intersect(solid);
        prism.delete();
        const slot = place(jointPrism(k, c.kind, c.size, c.length, c.clearance, span, -0.01));
        if (key.isEmpty()) issues.push({ index: i, problem: "empty", text: `Connector ${i + 1} doesn't meet the cut surface.` });
        adds.push(key);
        subsAbove.push(slot);
        pins++; sockets++;
        return;
      }
      const d = socketDepth(c);
      if (c.kind === "dowel") {
        subsAbove.push(place(footprint(k, "round-pin", c.size, c.clearance, -0.01, d)));
        subsBelow.push(place(footprint(k, "round-pin", c.size, c.clearance, -d, 0.01)));
        sockets += 2;
        // The dowel itself: upright at the origin, a little shorter than both sockets together.
        const len = Math.min(c.length, 2 * d - 0.4);
        dowels.push(k.Manifold.cylinder(len, c.size / 2, c.size / 2, 48, false));
      } else {
        adds.push(place(footprint(k, c.kind, c.size, 0, -EMBED, c.length)));
        subsAbove.push(place(footprint(k, c.kind, c.size, c.clearance, -0.01, d)));
        pins++; sockets++;
      }
      if (opts.check !== false) {
        // The socket (and the pin root) must sit inside material, with a wall all round.
        const probeA = place(footprint(k, c.kind === "dowel" ? "round-pin" : c.kind, c.size, c.clearance + wall, 0.02, d + wall));
        free.push(probeA);
        const outA = outsideFraction(k, probeA, aboveRaw);
        const probeB = place(footprint(k, c.kind === "dowel" ? "round-pin" : c.kind, c.size, c.clearance + wall, c.kind === "dowel" ? -(d + wall) : -Math.min(wall, 1), -0.02));
        free.push(probeB);
        const outB = outsideFraction(k, probeB, belowRaw);
        if (outA > 0.004 || outB > 0.004) issues.push({ index: i, problem: "outside", text: `Connector ${i + 1} is too close to the edge or too deep: it needs ${wall} mm of material all round.` });
      }
    });
    // Overlapping footprints (with half a wall each between them).
    for (let i = 0; i < specs.length; i++) for (let j = i + 1; j < specs.length; j++) {
      const a = specs[i], b = specs[j];
      if (a.kind === "dovetail" || a.kind === "key" || b.kind === "dovetail" || b.kind === "key") continue;
      if (Math.hypot(a.u - b.u, a.v - b.v) < footRadius(a) + footRadius(b) + wall) issues.push({ index: j, problem: "overlap", text: `Connectors ${i + 1} and ${j + 1} overlap or leave too thin a wall between them.` });
    }
    const union = (base: Manifold, parts: Manifold[]) => (parts.length ? k.Manifold.union([base, ...parts]) : base);
    const subtract = (base: Manifold, parts: Manifold[]) => {
      if (!parts.length) return base;
      const tool = k.Manifold.union(parts);
      const r = base.subtract(tool);
      tool.delete();
      return r;
    };
    let below = union(belowRaw, adds);
    if (below !== belowRaw) belowRaw.delete();
    const b2 = subtract(below, subsBelow);
    if (b2 !== below) below.delete();
    below = b2;
    const above = subtract(aboveRaw, subsAbove);
    if (above !== aboveRaw) aboveRaw.delete();
    // A slot that runs right through a thin piece leaves it in two: refuse to hide that.
    if (countParts(above) > 1 && specs.some((c) => c.kind === "dovetail" || c.kind === "key")) {
      issues.push({ index: specs.findIndex((c) => c.kind === "dovetail" || c.kind === "key"), problem: "splits", text: "A joint's slot cuts the other piece apart: make the joint lower or narrower." });
    }
    return { above, below, dowels, report: { issues, sockets, pins, dowels: dowels.length } };
  } finally {
    for (const m of [...adds, ...subsAbove, ...subsBelow, ...free]) { try { m.delete(); } catch { /* freed */ } }
  }
}

export interface SectionLayout {
  /** The cut surface's outline in plane coordinates (u, v). */
  outline: [number, number][][];
  area: number;
  /** Suggested connector positions (u, v), empty when none fits. */
  points: [number, number][];
}

const inside = (pt: [number, number], polys: [number, number][][]) => {
  let c = false;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
};

/**
 * The cut surface in plane coordinates, and `count` connector positions that fit inside it with a
 * wall to spare: along the surface's long axis, spread evenly, each nudged inward if needed.
 */
export function layoutConnectors(k: Kernel, solid: Manifold, f: PlaneFrame, count: number, spec: Pick<ConnectorSpec, "kind" | "size" | "clearance">, wall = MIN_WALL): SectionLayout {
  // Rotate the plane onto z = 0: rows u, v, n; then shift by −d.
  const R = [f.u[0], f.u[1], f.u[2], f.v[0], f.v[1], f.v[2], f.n[0], f.n[1], f.n[2]];
  const local = solid.transform(mat4(R, [0, 0, -f.d]));
  const section = local.slice(0);
  local.delete();
  try {
    const outline = section.toPolygons().map((p) => p.map((q) => [q[0], q[1]] as [number, number]));
    const area = section.area();
    const r = (spec.kind === "square-pin" ? (spec.size / 2 + spec.clearance) * Math.SQRT2 : spec.size / 2 + spec.clearance) + wall;
    const valid = section.offset(-r, "Round");
    const polys = valid.toPolygons().map((p) => p.map((q) => [q[0], q[1]] as [number, number]));
    const vb = valid.bounds();
    valid.delete();
    const points: [number, number][] = [];
    if (polys.length && count > 0) {
      const wide = vb.max[0] - vb.min[0] >= vb.max[1] - vb.min[1];
      const cx = (vb.min[0] + vb.max[0]) / 2, cy = (vb.min[1] + vb.max[1]) / 2;
      const lo = wide ? vb.min[0] : vb.min[1], hi = wide ? vb.max[0] : vb.max[1];
      const other = wide ? [vb.min[1], vb.max[1]] : [vb.min[0], vb.max[0]];
      const minGap = 2 * (r - wall) + wall;
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : 0.12 + (0.76 * i) / (count - 1);
        const a = lo + (hi - lo) * t;
        // Try the centre line first, then step outward across the surface.
        let found: [number, number] | null = null;
        const steps = 24;
        for (let s = 0; s <= steps && !found; s++) {
          for (const sign of s ? [1, -1] : [1]) {
            const b = (wide ? cy : cx) + sign * ((other[1] - other[0]) / 2) * (s / steps);
            const pt: [number, number] = wide ? [a, b] : [b, a];
            if (inside(pt, polys) && points.every((p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) >= minGap)) { found = pt; break; }
          }
        }
        if (found) points.push(found);
      }
    }
    return { outline, area, points };
  } finally {
    section.delete();
  }
}

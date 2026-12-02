/**
 * G2/G3 arc interpolation in the XY plane (G17). Returns the intermediate points (excluding
 * the start, including the end) or null when the arc is geometrically inconsistent — in that
 * case nothing is drawn rather than inventing a path.
 *
 * Centre form: I/J offsets from the start. Radius form: R > 0 short arc, R < 0 long arc.
 * Z is interpolated linearly (helical moves). Chord tolerance keeps curves smooth without
 * flooding the buffers: segments are at most `maxSeg` mm long and ≤ ~11° each.
 */
export function interpolateArc(
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  cw: boolean, i: number, j: number, r: number,
  maxSeg = 0.5,
): Float64Array | null {
  let cx: number;
  let cy: number;
  if (!Number.isNaN(r)) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const d = Math.hypot(dx, dy);
    const rad = Math.abs(r);
    if (d === 0 || d > 2 * rad + 1e-6) return null;
    const h = Math.sqrt(Math.max(0, rad * rad - (d * d) / 4));
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    // Perpendicular direction; the side depends on direction and short/long arc.
    let sign = cw ? -1 : 1;
    if (r < 0) sign = -sign;
    cx = mx - (sign * h * dy) / d;
    cy = my + (sign * h * dx) / d;
  } else {
    cx = x0 + i;
    cy = y0 + j;
  }
  const r0 = Math.hypot(x0 - cx, y0 - cy);
  const r1 = Math.hypot(x1 - cx, y1 - cy);
  if (r0 < 1e-6 || Math.abs(r0 - r1) > Math.max(0.05, 0.02 * r0)) return null;

  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  let sweep = a1 - a0;
  const full = Math.hypot(x1 - x0, y1 - y0) < 1e-6;
  if (cw) {
    if (sweep >= 0) sweep -= 2 * Math.PI;
    if (full) sweep = -2 * Math.PI;
  } else {
    if (sweep <= 0) sweep += 2 * Math.PI;
    if (full) sweep = 2 * Math.PI;
  }
  const radius = (r0 + r1) / 2;
  const n = Math.min(512, Math.max(1, Math.ceil(Math.max((Math.abs(sweep) * radius) / maxSeg, Math.abs(sweep) / 0.2))));
  const out = new Float64Array(n * 3);
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    const a = a0 + sweep * t;
    const rr = r0 + (r1 - r0) * t;
    const o = (k - 1) * 3;
    if (k === n) {
      out[o] = x1;
      out[o + 1] = y1;
      out[o + 2] = z1;
    } else {
      out[o] = cx + rr * Math.cos(a);
      out[o + 1] = cy + rr * Math.sin(a);
      out[o + 2] = z0 + (z1 - z0) * t;
    }
  }
  return out;
}

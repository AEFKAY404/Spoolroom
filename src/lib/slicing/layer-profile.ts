/**
 * Manual variable layer height (v2.6): profiles as the engine takes them — z, height pairs in
 * object coordinates, starting at 0 with the first layer height and ending at the object's top,
 * every height within the printer's limits (contract.ts layerProfileIssues; the engine checks
 * again and refuses rather than silently replacing a profile).
 *
 * Edited as samples every STEP mm above the first layer; `toProfile` turns samples into pairs.
 */
export const STEP = 0.2;

export interface Limits { min: number; max: number; first: number; height: number }

/** Uniform samples at `h` (what "no profile" slices like, for editing from). */
export function uniformSamples(l: Limits, h: number): number[] {
  const n = Math.max(1, Math.ceil((l.height - l.first) / STEP) + 1);
  return Array.from({ length: n }, () => clamp(h, l));
}

/** Samples → engine pairs: [0, first, first, h0, first + STEP, h1, …, height, hN]. */
export function toProfile(samples: number[], l: Limits): number[] {
  const out = [0, l.first];
  for (let i = 0; i < samples.length; i++) {
    const z = Math.min(l.first + i * STEP, l.height);
    if (z <= out[out.length - 2]) continue;
    out.push(+z.toFixed(4), +clamp(samples[i], l).toFixed(4));
  }
  if (out[out.length - 2] < l.height) out.push(+l.height.toFixed(4), +clamp(samples[samples.length - 1] ?? l.min, l).toFixed(4));
  else out[out.length - 2] = +l.height.toFixed(4);
  return out;
}

/** Engine pairs → samples (for editing an existing profile). */
export function fromProfile(p: number[], l: Limits): number[] {
  const s = uniformSamples(l, l.max);
  return s.map((_, i) => clamp(heightAt(p, l.first + i * STEP), l));
}

/** The profile's layer height at z (linear between pairs, like the engine). */
export function heightAt(p: number[], z: number): number {
  if (p.length < 4) return 0;
  for (let i = 2; i < p.length; i += 2) {
    if (z <= p[i]) {
      const z0 = p[i - 2], z1 = p[i], t = z1 > z0 ? (z - z0) / (z1 - z0) : 1;
      return p[i - 1] + (p[i + 1] - p[i - 1]) * Math.max(0, Math.min(1, t));
    }
  }
  return p[p.length - 1];
}

/**
 * Automatic profile from the surface: thinner layers where the surface is close to flat (where a
 * staircase shows most), thicker on vertical walls. `quality` 0 = finest … 1 = fastest.
 * `world`: the object's triangles in printer coordinates (as placed).
 */
export function adaptiveSamples(world: Float32Array, l: Limits, quality: number): number[] {
  const n = Math.max(1, Math.ceil((l.height - l.first) / STEP) + 1);
  const out = new Array<number>(n).fill(l.max);
  let zMin = Infinity;
  for (let i = 2; i < world.length; i += 3) zMin = Math.min(zMin, world[i]);
  // Allowed stair-step (cusp) height: 0.015 mm (fine) … 0.12 mm (fast).
  const cusp = 0.015 + (0.12 - 0.015) * Math.max(0, Math.min(1, quality));
  for (let t = 0; t < world.length; t += 9) {
    const ax = world[t + 3] - world[t], ay = world[t + 4] - world[t + 1], az = world[t + 5] - world[t + 2];
    const bx = world[t + 6] - world[t], by = world[t + 7] - world[t + 1], bz = world[t + 8] - world[t + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (!len) continue;
    const slope = Math.abs(nz / len);
    if (slope < 0.02) continue;
    const h = clamp(cusp / slope, l);
    const z0 = Math.min(world[t + 2], world[t + 5], world[t + 8]) - zMin, z1 = Math.max(world[t + 2], world[t + 5], world[t + 8]) - zMin;
    const i0 = Math.max(0, Math.floor((z0 - l.first) / STEP)), i1 = Math.min(n - 1, Math.ceil((z1 - l.first) / STEP));
    for (let i = i0; i <= i1; i++) if (h < out[i]) out[i] = h;
  }
  return out;
}

/** Moving average over ±radius samples, a few passes. */
export function smoothSamples(s: number[], l: Limits, radius = 2, passes = 2): number[] {
  let cur = s;
  for (let p = 0; p < passes; p++) {
    cur = cur.map((_, i) => {
      let sum = 0, n = 0;
      for (let j = Math.max(0, i - radius); j <= Math.min(cur.length - 1, i + radius); j++) { sum += cur[j]; n++; }
      return clamp(sum / n, l);
    });
  }
  return cur;
}

/** Brush edit: pulls samples within ±radius mm of z toward h (strength 0–1, falls off to the edge). */
export function brushSamples(s: number[], l: Limits, z: number, radius: number, h: number, strength = 1): number[] {
  return s.map((v, i) => {
    const d = Math.abs(l.first + i * STEP - z);
    if (d > radius) return v;
    const w = strength * (1 - d / Math.max(radius, 1e-6));
    return clamp(v + (h - v) * w, l);
  });
}

/** Layer Zs the profile produces (preview of the steps, like the engine's walk). */
export function layerZs(p: number[], l: Limits): number[] {
  const out = [l.first];
  let z = l.first;
  for (let k = 0; k < 100000 && z < l.height - 1e-6; k++) {
    const h = Math.max(l.min, heightAt(p, z));
    z = Math.min(l.height, z + h);
    out.push(+z.toFixed(4));
  }
  return out;
}

const clamp = (h: number, l: Limits) => Math.max(l.min, Math.min(l.max, Number.isFinite(h) ? h : l.max));

/** Parses a number, tolerating surrounding whitespace and a trailing unit. Returns undefined when absent/invalid. */
export function num(value: string | undefined): number | undefined {
  if (value == null) return undefined;
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/.exec(value);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

/** Parses a comma/semicolon separated list of numbers ("12.4, 3.1" or "12.4;3.1"). */
export function numList(value: string | undefined): number[] {
  if (value == null) return [];
  return value
    .split(/[,;]/)
    .map((v) => num(v))
    .filter((v): v is number => v !== undefined);
}

export function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

/**
 * Parses human durations used by slicers:
 *   "1d 2h 3m 4s", "1h 23m 45s", "83m 12s", "45s", "1 hour 23 minutes", "01:23:45", "5025"
 */
export function parseDuration(value: string | undefined): number | undefined {
  if (value == null) return undefined;
  const v = value.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v));
  const clock = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(v);
  if (clock) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  let total = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(d|days?|h|hours?|hrs?|m|mins?|minutes?|s|secs?|seconds?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(v))) {
    matched = true;
    const n = Number(m[1]);
    const unit = m[2][0];
    total += unit === "d" ? n * 86400 : unit === "h" ? n * 3600 : unit === "m" ? n * 60 : n;
  }
  return matched ? Math.round(total) : undefined;
}

export const PI = 3.14159265358979;

/** Cross-sectional area of filament (mm²). */
export function filamentArea(diameterMm: number): number {
  return PI * (diameterMm / 2) ** 2;
}

/** Mass in grams of a filament length: π · (d/2)² · L · ρ / 1000. */
export function massFromLength(lengthMm: number, diameterMm: number, density: number): number {
  return (filamentArea(diameterMm) * lengthMm * density) / 1000;
}

export const gramsToMg = (g: number) => Math.round(g * 1000);
export const mgToGrams = (mg: number) => mg / 1000;

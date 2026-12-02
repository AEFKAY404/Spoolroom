/**
 * Remaining-time estimate for a local analysis, from the progress measured so far on
 * this device (so it adapts to slow phones without guessing the hardware). Returns null
 * until there is enough signal to be useful.
 */
export function remainingSeconds(fraction: number, elapsedMs: number): number | null {
  if (!(fraction > 0.02) || fraction >= 1 || elapsedMs < 2000) return null;
  return Math.max(0, Math.round(((elapsedMs / fraction) * (1 - fraction)) / 1000));
}

export function formatRemaining(seconds: number): string {
  if (seconds < 10) return "Almost done";
  if (seconds < 60) return `About ${Math.round(seconds / 5) * 5} s left`;
  const minutes = Math.round(seconds / 60);
  return `About ${minutes} min left`;
}

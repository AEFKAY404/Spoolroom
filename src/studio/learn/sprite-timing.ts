/**
 * Atlas timing (Mascot v2): pure, so it is tested without a browser.
 * Frames play in row-major order with their own holds. An intermittent animation (blinking) keeps
 * its long first hold but varies it by ±35%, so several ducks on one screen never blink together.
 */
import type { MascotAtlas } from "./mascot-manifest";

export function frameHold(a: Pick<MascotAtlas, "durationsMs" | "intermittent">, frame: number, random: number): number {
  const base = a.durationsMs[frame] ?? a.durationsMs[0] ?? 125;
  if (a.intermittent && frame === 0) return Math.round(base * (0.65 + 0.7 * Math.min(1, Math.max(0, random))));
  return base;
}

/** The next frame; a non-looping animation holds its last frame. */
export function nextFrame(a: Pick<MascotAtlas, "frames" | "loop">, frame: number): number {
  if (frame + 1 < a.frames) return frame + 1;
  return a.loop ? 0 : frame;
}

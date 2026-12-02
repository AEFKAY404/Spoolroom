/** WCAG relative luminance of an sRGB hex colour. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

/**
 * Returns `hex`, or the smallest shift of it towards white (dark backgrounds) or black
 * (light backgrounds) that reaches `minRatio` against `background`. Used so black
 * filament stays visible on a dark canvas; the UI says when a colour was adjusted.
 */
export function ensureContrast(hex: string, background: string, minRatio = 2.2): { hex: string; adjusted: boolean } {
  if (contrastRatio(hex, background) >= minRatio) return { hex, adjusted: false };
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { hex, adjusted: false };
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const target = luminance(background) < 0.5 ? 255 : 0;
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = rgb.map((v) => v + (target - v) * t) as [number, number, number];
    const out = toHex(...c);
    if (contrastRatio(out, background) >= minRatio) return { hex: out, adjusted: true };
  }
  return { hex: toHex(target, target, target), adjusted: true };
}

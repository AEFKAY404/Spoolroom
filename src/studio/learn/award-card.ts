/**
 * Share cards for awards, painted on a canvas in this browser. Adapted from the award package's
 * card layouts (playground/achievement-cards.mjs for the Series 03 themes, playground/cards.mjs
 * for the Series 01 palettes). Nothing is uploaded; the card holds only the award, its lesson or
 * path, the optional date and display name the person chose, and the site's address.
 *
 * A card for an award that is not earned is always marked "Design preview · not yet earned" and
 * shows the unfinished finish; only a genuinely earned award gets the plain award card.
 */
import type { Achievement, AwardDesign, ShareTheme } from "./awards";

export const CARD_FORMATS = { square: [1080, 1080], portrait: [1080, 1920], landscape: [1200, 630] } as const;
export type CardFormat = keyof typeof CARD_FORMATS;

// light, base, ink, muted, accent
const COLORS: Record<ShareTheme, [string, string, string, string, string]> = {
  Ivory: ["#f7f5ee", "#dfddd5", "#242b2b", "#4d5554", "#a95438"],
  Graphite: ["#20272b", "#101516", "#f3f4ee", "#b6c5c7", "#eb9d72"],
  "Brushed Metal": ["#d7dbdc", "#9ba5a8", "#162123", "#394446", "#8d4934"],
  Blueprint: ["#253b4d", "#122937", "#f0f6f6", "#bed0da", "#f3b58a"],
  "Macro Detail": ["#ebece5", "#d6d9d0", "#1b2727", "#4a5553", "#a95438"],
  "Exploded View": ["#f3f3ec", "#dedfd8", "#202b2b", "#525d5b", "#a95438"],
  // Series 01 palettes (top, bottom, text, subtle, line)
  Midnight: ["#2e2142", "#100c19", "#fff5f0", "#dacbe9", "#ad92c8"],
  Chromatic: ["#302041", "#130c1c", "#fffaf6", "#f0dff5", "#e4baef"],
  Workshop: ["#543325", "#211817", "#fff3d7", "#f0d6a4", "#e3a970"],
};
export const DARK_THEMES: ShareTheme[] = ["Graphite", "Blueprint", "Midnight", "Chromatic", "Workshop"];
export const SERIES01_THEMES: ShareTheme[] = ["Midnight", "Chromatic", "Workshop"];

const font = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const mono = "ui-monospace, Menlo, Consolas, monospace";
type Art = CanvasImageSource | null;

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}
function artAt(ctx: CanvasRenderingContext2D, art: Art, x: number, y: number, size: number, shadow?: string) {
  if (!art) return;
  ctx.save();
  if (shadow) { ctx.shadowColor = shadow; ctx.shadowBlur = size * 0.043; ctx.shadowOffsetY = size * 0.029; }
  ctx.drawImage(art, x - size / 2, y - size / 2, size, size);
  ctx.restore();
}
function fit(ctx: CanvasRenderingContext2D, text: string, width: number, size: number, family = font, weight = 650) {
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > 18 && ctx.measureText(text).width > width) { size -= 2; ctx.font = `${weight} ${size}px ${family}`; }
}
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(next).width > width) { out.push(cur); cur = w; } else cur = next;
  }
  if (cur) out.push(cur);
  if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].replace(/\s*\S*$/, "") + "…"; }
  return out;
}
/** A drawn emblem for builds without the award artwork. */
function emblem(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, ink: string, accent: string, serial: string) {
  const r = size * 0.3;
  ctx.save();
  ctx.lineWidth = Math.max(2, size * 0.012);
  ctx.strokeStyle = ink; ctx.globalAlpha = 0.85;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; ctx[i ? "lineTo" : "moveTo"](x + r * Math.cos(a), y + r * Math.sin(a)); }
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = accent; ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.font = `650 ${Math.round(size * 0.05)}px ${mono}`; ctx.fillText(serial, x, y + size * 0.018);
  ctx.restore();
}

export interface CardInput {
  achievement: Achievement;
  design: AwardDesign;
  earned: boolean;
  art: Art;
  detail?: Art;
  format: CardFormat;
  theme: ShareTheme;
  /** Already formatted, earned awards only. */
  date?: string;
  name?: string;
  mascot?: Art;
  /** The address printed on the card; by default this site's own host. */
  site?: string;
}

/** The site's address as the visitor sees it (configured per deployment; none is written here). */
const siteHost = () => (typeof location === "undefined" ? "spoolroom" : location.host);

export function paintAwardCard(canvas: HTMLCanvasElement, c: CardInput): HTMLCanvasElement {
  const [w, h] = CARD_FORMATS[c.format];
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  const { achievement: a, design, earned, theme, format } = c;
  const wide = format === "landscape", tall = format === "portrait";
  const dark = DARK_THEMES.includes(theme);
  const isMacro = theme === "Macro Detail", isExploded = theme === "Exploded View";
  const [light, base, ink, muted, accent] = COLORS[theme];
  const margin = wide ? 57 : 68, top = tall ? 112 : 71, footer = h - (tall ? 105 : 62);
  const x = wide ? 856 : 540, y = wide ? 318 : tall ? 808 : 400;
  const size = wide ? (isExploded ? 540 : 511) : tall ? 960 : 640;

  const bg = SERIES01_THEMES.includes(theme) ? ctx.createLinearGradient(0, 0, w * 0.35, h) : ctx.createRadialGradient(x, y, 39, x, y, wide ? 659 : tall ? 1370 : 1030);
  bg.addColorStop(0, light);
  bg.addColorStop(1, base);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.strokeStyle = SERIES01_THEMES.includes(theme) ? accent : muted;
  ctx.globalAlpha = 0.22;
  if (theme === "Blueprint" || theme === "Workshop") {
    const step = theme === "Blueprint" ? 40 : 52;
    ctx.globalAlpha = theme === "Blueprint" ? 0.22 : 0.13;
    for (let i = 0; i < w; i += step) line(ctx, i, 0, i, h);
    for (let i = 0; i < h; i += step) line(ctx, 0, i, w, i);
    ctx.setLineDash([4, 9]);
    line(ctx, x - size * 0.47, y, x + size * 0.47, y);
    line(ctx, x, y - size * 0.42, x, y + size * 0.46);
  } else if (theme === "Brushed Metal") {
    ctx.lineWidth = 1;
    for (let row = 0; row < h; row += 3) { ctx.globalAlpha = 0.05 + 0.036 * Math.sin(row * 0.17); line(ctx, 0, row, w, row); }
  } else if (isExploded) {
    ctx.setLineDash([9, 12]);
    line(ctx, x - size * 0.52, y + size * 0.41, x + size * 0.48, y - size * 0.41);
    line(ctx, x - size * 0.52, y + size * 0.3, x + size * 0.48, y - size * 0.52);
  } else if (theme === "Midnight" || theme === "Chromatic") {
    const glow = ctx.createRadialGradient(x, y, size * 0.09, x, y, size * 0.8);
    glow.addColorStop(0, accent + (theme === "Chromatic" ? "86" : "4a"));
    glow.addColorStop(1, accent + "00");
    ctx.globalAlpha = 1; ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 0.43; ctx.lineWidth = 1.3;
    for (const [r, dash] of [[0.378, []], [0.455, [4, 8]]] as [number, number[]][]) {
      ctx.setLineDash(dash); ctx.beginPath(); ctx.arc(x, y, size * r, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();

  const shadow = dark ? "#00000088" : "#12212643";
  if (!c.art) emblem(ctx, x, y, size, ink, accent, a.serial);
  else if (isMacro) {
    const [ax, ay, aw, ah] = wide ? [545, 115, 597, 409] : tall ? [margin, top + 72, w - margin * 2, 1035] : [margin, top + 60, w - margin * 2, 590];
    ctx.save();
    ctx.beginPath(); ctx.rect(ax, ay, aw, ah); ctx.clip();
    ctx.fillStyle = "#b3bdbc"; ctx.fillRect(ax, ay, aw, ah);
    artAt(ctx, c.detail || c.art, ax + aw * 0.52, ay + ah * 0.49, Math.max(aw, ah) * (c.detail ? 1.24 : 2.15), "#26342e33");
    ctx.restore();
    const inset = wide ? 137 : tall ? 219 : 179;
    ctx.fillStyle = light; ctx.fillRect(ax + aw - inset - 12, ay + ah - inset - 12, inset, inset);
    ctx.strokeStyle = muted; ctx.strokeRect(ax + aw - inset - 12, ay + ah - inset - 12, inset, inset);
    artAt(ctx, c.art, ax + aw - inset * 0.5 - 12, ay + ah - inset * 0.5 - 12, inset, "#1523263d");
  } else artAt(ctx, c.art, x, y, size, shadow);

  ctx.strokeStyle = dark ? "#526865" : "#a5b0ad";
  ctx.lineWidth = 1.4;
  line(ctx, margin, top + 24, w - margin, top + 24);
  line(ctx, margin, footer - 26, w - margin, footer - 26);
  ctx.fillStyle = ink;
  ctx.font = `740 ${wide ? 32 : 37}px ${font}`;
  ctx.textAlign = "left";
  ctx.fillText("spoolroom", margin, top);
  ctx.font = `610 ${wide ? 15 : 18}px ${mono}`;
  ctx.fillStyle = earned ? muted : accent;
  ctx.textAlign = "right";
  ctx.fillText(earned ? "LEARN AWARD" : "DESIGN PREVIEW · NOT YET EARNED", w - margin, top - 3);

  // text block
  const mascotSize = c.mascot ? (wide ? 0 : tall ? 210 : 150) : 0;
  const textWidth = (wide ? 477 : w - margin * 2) - (mascotSize ? mascotSize + 16 : 0);
  const baseY = wide ? 262 : tall ? 1443 : 822;
  ctx.textAlign = "left";
  ctx.fillStyle = accent;
  ctx.font = `650 ${wide ? 17 : 21}px ${mono}`;
  ctx.fillText(`${a.serial}-${design.variant}   /   ${earned ? design.concept.toUpperCase() : "UNFINISHED"}`, margin, baseY - (wide ? 55 : 62), textWidth);
  ctx.fillStyle = ink;
  fit(ctx, a.title, textWidth, wide ? 55 : tall ? 83 : 70);
  ctx.fillText(a.title, margin, baseY);
  ctx.fillStyle = muted;
  ctx.font = `560 ${wide ? 22 : tall ? 30 : 26}px ${font}`;
  let ty = baseY + (wide ? 40 : tall ? 50 : 44);
  ctx.fillText(a.pathLabel, margin, ty, textWidth);
  ctx.font = `440 ${wide ? 18 : tall ? 26 : 21}px ${font}`;
  const lh = wide ? 26 : tall ? 36 : 29;
  for (const l of wrap(ctx, earned ? a.description : a.criteria, textWidth, tall || wide ? 2 : 1)) { ty += lh; ctx.fillText(l, margin, ty); }
  const meta = earned ? [c.name ? `Earned by ${c.name}` : "", c.date ?? ""].filter(Boolean).join("  ·  ") : "";
  if (meta) {
    ctx.fillStyle = ink;
    ctx.font = `560 ${wide ? 16 : 19}px ${mono}`;
    ctx.fillText(meta, margin, ty + (wide ? 36 : 44), textWidth);
  }
  if (c.mascot && mascotSize) artAt(ctx, c.mascot, w - margin - mascotSize / 2, footer - 34 - mascotSize / 2, mascotSize);
  else if (c.mascot && wide) artAt(ctx, c.mascot, 545 + 70, footer - 34 - 70, 140);

  ctx.fillStyle = ink;
  ctx.font = `620 ${wide ? 17 : 22}px ${mono}`;
  ctx.fillText(c.site ?? siteHost(), margin, footer);
  ctx.textAlign = "right";
  ctx.fillStyle = muted;
  ctx.fillText("SPOOLROOM LEARN", w - margin, footer);
  return canvas;
}

export const cardFileName = (a: Achievement, format: CardFormat) => `spoolroom-${a.id}-${format}.png`;

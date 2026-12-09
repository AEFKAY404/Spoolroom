/**
 * The award share card: one fixed composition, painted in this browser. Pure black, the award's
 * approved three-quarter render filling most of the square, its title, what was actually done to
 * earn it, the optional name the person typed, the real date, and a quiet Spoolroom mark with the
 * site's address. Nothing to configure, nothing uploaded. Only earned awards get a card.
 * Its starting point is the award package's card composition (playground/cards.mjs), reduced to
 * a single square layout.
 */
export const CARD_SIZE = 1080;

const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', system-ui, sans-serif";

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
function fit(ctx: CanvasRenderingContext2D, text: string, width: number, size: number, weight: number) {
  ctx.font = `${weight} ${size}px ${font}`;
  while (size > 28 && ctx.measureText(text).width > width) { size -= 2; ctx.font = `${weight} ${size}px ${font}`; }
  return size;
}

/** A drawn emblem for builds without the award artwork. */
function emblem(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.save();
  ctx.strokeStyle = "#8e8e93";
  ctx.lineWidth = 6;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; ctx[i ? "lineTo" : "moveTo"](x + r * Math.cos(a), y + r * Math.sin(a)); }
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, r * .6, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

/** The visible (non-transparent) part of an image. */
function bounds(img: CanvasImageSource): { x: number; y: number; w: number; h: number } | null {
  const w = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width;
  const h = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height;
  if (!w || !h) return null;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let yy = 0; yy < h; yy += 2) for (let xx = 0; xx < w; xx += 2) {
    if (d[(yy * w + xx) * 4 + 3] > 12) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 2, h: y1 - y0 + 2 };
}

export interface CardInput {
  title: string;
  /** What was done to earn it, e.g. "Finished the lesson “Your first slice”." */
  earned: string;
  art: CanvasImageSource | null;
  /** Already formatted. */
  date?: string;
  name?: string;
  /** The address printed on the card; by default this site's own host. */
  site?: string;
}

const siteHost = () => (typeof location === "undefined" ? "spoolroom" : location.host);

export function paintAwardCard(canvas: HTMLCanvasElement, c: CardInput): HTMLCanvasElement {
  const S = CARD_SIZE;
  if (canvas.width !== S || canvas.height !== S) { canvas.width = S; canvas.height = S; }
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, S, S);

  // The award: the approved three-quarter render, fitted by its visible outline so every award,
  // lesson or mastery, sits at the same size and leaves room for the text.
  const cx = S / 2, cy = 395, boxW = 660, boxH = 600;
  const b = c.art ? bounds(c.art) : null;
  if (c.art && b) {
    const k = Math.min(boxW / b.w, boxH / b.h);
    ctx.drawImage(c.art, b.x, b.y, b.w, b.h, cx - (b.w * k) / 2, cy - (b.h * k) / 2, b.w * k, b.h * k);
  } else emblem(ctx, cx, cy, 230);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  const titleSize = fit(ctx, c.title, S - 160, 58, 650);
  let y = 830;
  ctx.fillText(c.title, cx, y);
  y += Math.round(titleSize * .25) + 22;
  ctx.fillStyle = "#a1a1a6";
  ctx.font = `400 27px ${font}`;
  for (const line of wrap(ctx, c.earned, S - 220, 2)) { y += 34; ctx.fillText(line, cx, y); }
  const meta = [c.name ? c.name.trim() : "", c.date ?? ""].filter(Boolean).join("  ·  ");
  if (meta) {
    y += 46;
    ctx.fillStyle = "#d1d1d6";
    ctx.font = `500 25px ${font}`;
    ctx.fillText(meta, cx, y, S - 220);
  }

  // Quiet branding.
  ctx.fillStyle = "#636366";
  ctx.font = `600 21px ${font}`;
  ctx.textAlign = "left";
  ctx.fillText("Spoolroom Learn", 60, S - 52);
  ctx.textAlign = "right";
  ctx.font = `400 21px ${font}`;
  ctx.fillText(c.site ?? siteHost(), S - 60, S - 52);
  return canvas;
}

export const cardFileName = (id: string) => `spoolroom-award-${id}.png`;

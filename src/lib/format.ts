/** Grams with sensible precision: 1,234 g · 42.6 g · 0.35 g */
export function grams(mg: number | null | undefined, opts: { unit?: boolean; dp?: number } = {}): string {
  if (mg == null) return "—";
  const g = mg / 1000;
  const abs = Math.abs(g);
  if (g === 0 && opts.dp === undefined) return opts.unit === false ? "0" : "0 g";
  // Whole grams print without decimals; otherwise one decimal (two below 1 g).
  const max = opts.dp ?? (abs >= 1000 ? 0 : abs >= 1 ? 1 : 2);
  const min = opts.dp ?? 0;
  const s = g.toLocaleString("en-GB", { minimumFractionDigits: min, maximumFractionDigits: max });
  return opts.unit === false ? s : `${s} g`;
}

export function kg(mg: number): string {
  return `${(mg / 1_000_000).toLocaleString("en-GB", { maximumFractionDigits: 2 })} kg`;
}

export function signedGrams(mg: number): string {
  const s = grams(Math.abs(mg));
  return mg > 0 ? `+${s}` : mg < 0 ? `−${s}` : s;
}

export function duration(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, "0")}m`;
}

export function money(cents: number | null | undefined, currency = "GBP"): string {
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(cents / 100);
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const diff = (new Date(iso).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function date(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/** Readable text colour (ink or white) on a given hex background. */
export function contrastOn(hex: string): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return l > 0.6 ? "#0f0f0d" : "#ffffff";
}

export function shade(hex: string, amount: number): string {
  const h = hex.replace("#", "");
  const ch = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const out = ch.map((c) => Math.max(0, Math.min(255, Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount))));
  return `#${out.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

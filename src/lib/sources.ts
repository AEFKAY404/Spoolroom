/**
 * Model-source platforms. Detection mirrors private.source_platform() in SQL (the
 * database decides what is stored; this copy only powers the live preview).
 * Spoolroom only links to these pages — it never downloads or scrapes them.
 */
export const PLATFORMS: Record<string, { label: string; mark: string; color: string }> = {
  printables: { label: "Printables", mark: "P", color: "#fa6831" },
  thingiverse: { label: "Thingiverse", mark: "T", color: "#248bfb" },
  makerworld: { label: "MakerWorld", mark: "M", color: "#00ae42" },
  thangs: { label: "Thangs", mark: "Th", color: "#5b5bd6" },
  cults3d: { label: "Cults3D", mark: "C", color: "#7c3aed" },
  myminifactory: { label: "MyMiniFactory", mark: "MF", color: "#00a6a6" },
  grabcad: { label: "GrabCAD", mark: "G", color: "#4b5563" },
  github: { label: "GitHub", mark: "GH", color: "#24292f" },
  other: { label: "Website", mark: "↗", color: "#6e6c64" },
};

const URL_RE = /^https?:\/\/[^\s/?#@]+(:[0-9]{1,5})?([/?#][^\s]*)?$/i;

export function validateSourceUrl(raw: string): { ok: true; url: string | null } | { ok: false; error: string } {
  const url = raw.trim();
  if (!url) return { ok: true, url: null };
  if (url.length > 2048) return { ok: false, error: "That link is too long." };
  if (!URL_RE.test(url)) return { ok: false, error: "Paste the full link, starting with https://" };
  return { ok: true, url };
}

export function detectPlatform(url: string | null | undefined): string | null {
  if (!url) return null;
  const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase().replace(/^www\./, "");
  if (!host) return null;
  const is = (d: string) => host === d || host.endsWith(`.${d}`);
  if (is("printables.com")) return "printables";
  if (is("thingiverse.com")) return "thingiverse";
  if (is("makerworld.com") || host === "makerworld.com.cn") return "makerworld";
  if (is("thangs.com")) return "thangs";
  if (is("cults3d.com")) return "cults3d";
  if (is("myminifactory.com")) return "myminifactory";
  if (is("grabcad.com")) return "grabcad";
  if (host === "github.com") return "github";
  return "other";
}

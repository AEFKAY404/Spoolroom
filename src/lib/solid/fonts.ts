/** Bundled text-tool fonts (public/fonts/text-tool), fetched from this origin once and kept. */
import { parse, type Font } from "opentype.js";

const fonts = new Map<string, Promise<Font>>();
export function readFont(url: string): Promise<Font> {
  let f = fonts.get(url);
  if (!f) {
    f = fetch(url).then((r) => {
      if (!r.ok) throw new Error("The font couldn't be loaded (offline before it was first used?).");
      return r.arrayBuffer();
    }).then((b) => parse(b));
    f.catch(() => fonts.delete(url));
    fonts.set(url, f);
  }
  return f;
}

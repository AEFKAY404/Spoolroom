/**
 * Text as printable geometry (v2.11): glyph outlines from a bundled font (opentype.js) flattened
 * to polygons, filled with the non-zero rule (TrueType winding gives letters their holes), and
 * extruded with Manifold. Fonts are local files under public/fonts/text-tool (OFL / Apache-2.0).
 *
 * Checks: strokes narrower than the line width, and heights or depths under two layers, are
 * reported — they are what fails to print. Nothing is changed to hide them.
 */
import type { Font } from "opentype.js";
import { mat4 } from "./bridge";
import type { CrossSection, Kernel, Manifold } from "./kernel";
import type { Vec3 } from "./connectors";

export const TEXT_FONTS = [
  { id: "inter", label: "Inter Bold", file: "/fonts/text-tool/inter-bold.woff", licence: "SIL Open Font License 1.1" },
  { id: "roboto-slab", label: "Roboto Slab Bold", file: "/fonts/text-tool/roboto-slab-bold.woff", licence: "Apache License 2.0" },
  { id: "jetbrains-mono", label: "JetBrains Mono Bold", file: "/fonts/text-tool/jetbrains-mono-bold.woff", licence: "SIL Open Font License 1.1" },
] as const;
export type TextFontId = (typeof TEXT_FONTS)[number]["id"];

export type TextMode = "standalone" | "emboss" | "engrave";
/** The editable definition, kept with the object so the text can be revised. */
export interface TextDefinition {
  text: string;
  font: TextFontId;
  /** Cap-height-ish size: the font's em size in mm. */
  size: number;
  /** Raised height (standalone, emboss) or engraving depth, mm. */
  thickness: number;
  /** Extra space between letters, mm. */
  spacing: number;
  align: "left" | "center" | "right";
  mode: TextMode;
  /** Turn on the surface, degrees. */
  rotationDeg: number;
}
export const TEXT_DEFAULTS: TextDefinition = { text: "Spoolroom", font: "inter", size: 10, thickness: 1.2, spacing: 0, align: "center", mode: "standalone", rotationDeg: 0 };
export const MAX_TEXT = 120;

type Pt = [number, number];

/** Glyph outlines → closed contours in mm (y up), laid out line by line. */
export function textContours(font: Font, def: Pick<TextDefinition, "text" | "size" | "spacing" | "align">): Pt[][] {
  const scale = def.size / font.unitsPerEm;
  const lines = def.text.slice(0, MAX_TEXT).split("\n");
  const lineGap = def.size * 1.25;
  const contours: Pt[][] = [];
  const widths = lines.map((line) => {
    let w = 0;
    const glyphs = font.stringToGlyphs(line);
    glyphs.forEach((g, i) => {
      w += (g.advanceWidth ?? 0) * scale + (i < glyphs.length - 1 ? def.spacing + font.getKerningValue(g, glyphs[i + 1]) * scale : 0);
    });
    return w;
  });
  const maxW = Math.max(0, ...widths);
  lines.forEach((line, li) => {
    let x = def.align === "left" ? 0 : def.align === "right" ? maxW - widths[li] : (maxW - widths[li]) / 2;
    const y0 = -li * lineGap;
    const glyphs = font.stringToGlyphs(line);
    glyphs.forEach((g, i) => {
      const path = g.getPath(x, 0, def.size);
      let cur: Pt[] = [];
      let last: Pt = [0, 0];
      const push = (p: Pt) => { cur.push([p[0], y0 - p[1]]); last = p; };
      const close = () => { if (cur.length >= 3) contours.push(cur); cur = []; };
      // Curves are flattened finely enough for printing: ~0.1 mm chords at 10 mm text.
      const steps = Math.max(4, Math.min(16, Math.round(def.size)));
      for (const c of path.commands) {
        if (c.type === "M") { close(); push([c.x, c.y]); }
        else if (c.type === "L") push([c.x, c.y]);
        else if (c.type === "Q") {
          const [x0, y0q] = last;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, d = t * t;
            push([a * x0 + b * c.x1 + d * c.x, a * y0q + b * c.y1 + d * c.y]);
          }
        } else if (c.type === "C") {
          const [x0, y0c] = last;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps, a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, d = 3 * (1 - t) * t * t, e = t ** 3;
            push([a * x0 + b * c.x1 + d * c.x2 + e * c.x, a * y0c + b * c.y1 + d * c.y2 + e * c.y]);
          }
        } else if (c.type === "Z") close();
      }
      close();
      x += (g.advanceWidth ?? 0) * scale + (i < glyphs.length - 1 ? def.spacing + font.getKerningValue(g, glyphs[i + 1]) * scale : 0);
    });
  });
  return contours;
}

/** The text's filled outline, centred on the origin. Null when the text has no visible glyphs. */
export function textSection(k: Kernel, font: Font, def: Pick<TextDefinition, "text" | "size" | "spacing" | "align">): CrossSection | null {
  const contours = textContours(font, def);
  if (!contours.length) return null;
  const raw = new k.CrossSection(contours, "NonZero");
  if (raw.isEmpty()) { raw.delete(); return null; }
  const b = raw.bounds();
  const cs = raw.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]);
  raw.delete();
  return cs;
}

export interface TextCheck { warnings: string[]; widthMm: number; heightMm: number }

/** What may not print: strokes thinner than the line width, heights or depths under two layers. */
export function checkText(section: CrossSection, def: Pick<TextDefinition, "thickness" | "mode">, lineWidth: number, layerHeight: number): TextCheck {
  const warnings: string[] = [];
  const b = section.bounds();
  // Opening by half a line width removes what a nozzle can't draw.
  const eroded = section.offset(-lineWidth / 2, "Round");
  const opened = eroded.offset(lineWidth / 2, "Round");
  const lost = 1 - opened.area() / Math.max(section.area(), 1e-9);
  eroded.delete(); opened.delete();
  if (lost > 0.08) warnings.push(`Some strokes are narrower than the ${lineWidth.toFixed(2)} mm line width (about ${Math.round(lost * 100)}% of the text) and may not print: make the text larger or use a bolder font.`);
  if (def.thickness < 2 * layerHeight) warnings.push(`${def.mode === "engrave" ? "The depth" : "The height"} of ${def.thickness} mm is under two ${layerHeight} mm layers: it may barely show.`);
  return { warnings, widthMm: b.max[0] - b.min[0], heightMm: b.max[1] - b.min[1] };
}

/** Standalone text: flat on z = 0, `thickness` tall, centred in XY. */
export function textSolid(k: Kernel, section: CrossSection, thickness: number): Manifold {
  return section.extrude(thickness);
}

/**
 * Text placed on a surface (metric or world frame): at `point`, facing along `normal`, with its
 * baseline along `tangent` turned by rotationDeg. Emboss: raised `thickness` above the surface and
 * sunk a little into it so they fuse. Engrave: cut `thickness` deep.
 */
export function placedText(k: Kernel, section: CrossSection, def: Pick<TextDefinition, "thickness" | "mode" | "rotationDeg">, point: Vec3, normal: Vec3, tangentHint: Vec3): Manifold {
  const nl = Math.hypot(...normal) || 1;
  const n: Vec3 = [normal[0] / nl, normal[1] / nl, normal[2] / nl];
  // Baseline: the hint projected onto the surface (fallback: any perpendicular).
  let t: Vec3 = [tangentHint[0], tangentHint[1], tangentHint[2]];
  const dot = t[0] * n[0] + t[1] * n[1] + t[2] * n[2];
  t = [t[0] - dot * n[0], t[1] - dot * n[1], t[2] - dot * n[2]];
  if (Math.hypot(...t) < 1e-6) t = Math.abs(n[0]) < 0.9 ? [1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]] : [-n[1] * n[0], 1 - n[1] * n[1], -n[1] * n[2]];
  const tl = Math.hypot(...t);
  t = [t[0] / tl, t[1] / tl, t[2] / tl];
  const a = (def.rotationDeg * Math.PI) / 180;
  const b: Vec3 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const x: Vec3 = [t[0] * Math.cos(a) + b[0] * Math.sin(a), t[1] * Math.cos(a) + b[1] * Math.sin(a), t[2] * Math.cos(a) + b[2] * Math.sin(a)];
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const z0 = def.mode === "engrave" ? -def.thickness : -0.4;
  const z1 = def.mode === "engrave" ? 0.6 : def.thickness;
  const local = section.extrude(z1 - z0);
  const shifted = local.translate([0, 0, z0]);
  local.delete();
  const lin = [x[0], y[0], n[0], x[1], y[1], n[1], x[2], y[2], n[2]];
  const placed = shifted.transform(mat4(lin, point));
  shifted.delete();
  return placed;
}

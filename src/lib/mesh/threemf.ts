import { MeshParseError } from "./stl";
import type { ParseResult, ParsedPart, SourceUnit } from "./types";
import { UNIT_TO_MM } from "./types";
import { ZipReader, safePath } from "./zip";

/**
 * 3MF, geometry only. Reads mesh objects, components (including the Production extension's
 * `p:path` references to other model files inside the package, as written by
 * OrcaSlicer/Bambu Studio/PrusaSlicer) and build items, and bakes item and component
 * transforms into one part per build item, in millimetres. Ignored, by design: slicer
 * project settings, colours/materials, textures, beam lattices, slices and anything outside
 * the package (no external references are ever fetched). The XML is scanned, not parsed
 * with a DOM, so entity-expansion tricks have nothing to expand.
 */
type M = number[]; // 3MF affine 3×4, row-vector convention: [m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32]
const IDENTITY: M = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

interface ObjDef {
  verts: Float64Array | null;
  tris: Uint32Array | null;
  components: { objectId: string; path: string | null; transform: M }[];
  name: string | null;
}

const MAX_DEPTH = 8;
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag) ?? new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`).exec(tag);
  return m ? m[1] : null;
};
const parseMatrix = (s: string | null): M => {
  if (!s) return IDENTITY;
  const v = s.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || v.some((x) => !Number.isFinite(x))) throw new MeshParseError("A 3MF transform is malformed.");
  return v;
};
// a then b (row vectors: p' = p·a·b)
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  a[9] * b[0] + a[10] * b[3] + a[11] * b[6] + b[9], a[9] * b[1] + a[10] * b[4] + a[11] * b[7] + b[10], a[9] * b[2] + a[10] * b[5] + a[11] * b[8] + b[11],
];

const UNITS: Record<string, SourceUnit> = { micron: "micron", millimeter: "mm", centimeter: "cm", inch: "inch", foot: "ft", meter: "m" };

function parseModel(xml: string): { unit: SourceUnit; objects: Map<string, ObjDef>; items: { objectId: string; transform: M }[] } {
  const modelTag = /<(?:\w+:)?model\b[^>]*>/.exec(xml)?.[0] ?? "";
  const unit = UNITS[attr(modelTag, "unit") ?? "millimeter"] ?? "mm";
  const objects = new Map<string, ObjDef>();
  const objRe = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g;
  let om: RegExpExecArray | null;
  while ((om = objRe.exec(xml))) {
    const head = ` ${om[1]}`;
    const id = attr(head, "id");
    if (!id) continue;
    const body = om[2];
    const def: ObjDef = { verts: null, tris: null, components: [], name: attr(head, "name") };
    const vStart = body.search(/<(?:\w+:)?vertices\b/);
    if (vStart >= 0) {
      const vs: number[] = [];
      const vRe = /<(?:\w+:)?vertex\b([^>]*)\/?>/g;
      vRe.lastIndex = vStart;
      let vm: RegExpExecArray | null;
      while ((vm = vRe.exec(body))) {
        const t = ` ${vm[1]}`;
        vs.push(Number(attr(t, "x")), Number(attr(t, "y")), Number(attr(t, "z")));
      }
      const ts: number[] = [];
      const tRe = /<(?:\w+:)?triangle\b([^>]*)\/?>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body))) {
        const t = ` ${tm[1]}`;
        ts.push(Number(attr(t, "v1")), Number(attr(t, "v2")), Number(attr(t, "v3")));
      }
      def.verts = Float64Array.from(vs);
      def.tris = Uint32Array.from(ts);
    }
    const cRe = /<(?:\w+:)?component\b([^>]*)\/?>/g;
    let cm: RegExpExecArray | null;
    while ((cm = cRe.exec(body))) {
      const t = ` ${cm[1]}`;
      const objectId = attr(t, "objectid");
      if (objectId) def.components.push({ objectId, path: attr(t, "p:path") ?? attr(t, "path"), transform: parseMatrix(attr(t, "transform")) });
    }
    objects.set(id, def);
  }
  const items: { objectId: string; transform: M }[] = [];
  const build = /<(?:\w+:)?build\b[^>]*>([\s\S]*?)<\/(?:\w+:)?build>/.exec(xml)?.[1] ?? "";
  const iRe = /<(?:\w+:)?item\b([^>]*)\/?>/g;
  let im: RegExpExecArray | null;
  while ((im = iRe.exec(build))) {
    const t = ` ${im[1]}`;
    const objectId = attr(t, "objectid");
    if (objectId) items.push({ objectId, transform: parseMatrix(attr(t, "transform")) });
  }
  return { unit, objects, items };
}

export function parse3mf(bytes: Uint8Array, name: string): ParseResult {
  const zip = new ZipReader(bytes);
  const warnings = new Set<string>();
  // Root model: from the package relationships, else the conventional path.
  let root = "3D/3dmodel.model";
  if (zip.has("_rels/.rels")) {
    const rels = new TextDecoder().decode(zip.read("_rels/.rels"));
    const target = /Target\s*=\s*"([^"]+)"[^>]*Type\s*=\s*"[^"]*3dmodel"/.exec(rels)?.[1] ?? /Type\s*=\s*"[^"]*3dmodel"[^>]*Target\s*=\s*"([^"]+)"/.exec(rels)?.[1];
    if (target && safePath(target.replace(/^\/+/, ""))) root = target.replace(/^\/+/, "");
  }
  if (!zip.has(root)) throw new MeshParseError("This 3MF package has no 3D model.");
  const models = new Map<string, ReturnType<typeof parseModel>>();
  const load = (path: string) => {
    const key = path.replace(/^\/+/, "").toLowerCase();
    let m = models.get(key);
    if (!m) {
      if (!safePath(key)) throw new MeshParseError("This 3MF package references an unsafe path.");
      m = parseModel(new TextDecoder().decode(zip.read(key)));
      models.set(key, m);
    }
    return m;
  };
  const main = load(root);
  const parts: ParsedPart[] = [];
  let skippedEmpty = 0;

  const collect = (modelPath: string, objectId: string, transform: M, depth: number, out: number[]) => {
    if (depth > MAX_DEPTH) throw new MeshParseError("This 3MF package nests components too deeply.");
    const model = load(modelPath);
    const obj = model.objects.get(objectId);
    if (!obj) {
      warnings.add("A build item references an object that isn't in the package; it was skipped.");
      return;
    }
    const scale = UNIT_TO_MM[model.unit === "unknown" ? "mm" : model.unit];
    if (obj.verts && obj.tris) {
      const v = obj.verts;
      const t = obj.tris;
      const nv = v.length / 3;
      for (let i = 0; i < t.length; i++) {
        const k = t[i];
        if (!(k < nv)) {
          warnings.add("Some triangles referenced missing vertices and were skipped.");
          out.length -= (i % 3) * 3;
          i += 2 - (i % 3);
          continue;
        }
        const x = v[k * 3], y = v[k * 3 + 1], z = v[k * 3 + 2];
        out.push(
          (x * transform[0] + y * transform[3] + z * transform[6] + transform[9]) * scale,
          (x * transform[1] + y * transform[4] + z * transform[7] + transform[10]) * scale,
          (x * transform[2] + y * transform[5] + z * transform[8] + transform[11]) * scale,
        );
      }
    }
    for (const c of obj.components) collect(c.path ? c.path.replace(/^\/+/, "") : modelPath, c.objectId, mul(c.transform, transform), depth + 1, out);
  };

  const items = main.items.length ? main.items : [...main.objects.keys()].map((objectId) => ({ objectId, transform: IDENTITY }));
  items.forEach((item, i) => {
    const out: number[] = [];
    collect(root, item.objectId, item.transform, 0, out);
    if (out.length < 9) {
      skippedEmpty++;
      return;
    }
    const obj = main.objects.get(item.objectId);
    parts.push({ name: obj?.name || (items.length > 1 ? `${name} ${i + 1}` : name), positions: Float32Array.from(out), unit: main.unit });
  });
  if (skippedEmpty) warnings.add(`${skippedEmpty} build item(s) had no geometry and were skipped.`);
  if (!parts.length) throw new MeshParseError("This 3MF package contains no printable geometry.");
  warnings.add("3MF is opened as geometry only: slicer settings, colours and plate layout in the project are not imported.");
  return { format: "3mf", parts, warnings: [...warnings] };
}

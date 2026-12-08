/**
 * Spoolroom project files (v2.5): `.spoolroom`, a ZIP (stored, no compression) holding
 *
 *   project.json            — the schema below (versioned)
 *   geometry/<n>.f32        — each mesh asset's triangles as little-endian Float32 (9 per triangle),
 *                             stored once however many objects use it
 *   gcode/<n>.gcode         — optional: slices, the comparison baseline
 *   paint/<n>.u8            — schema 2: painting, one byte per triangle of the object's geometry
 *
 * Everything read from a project is untrusted: sizes, paths, geometry, settings and embedded
 * G-code are checked here and again where they are used (settings validation, slice checks).
 * A project never contains account identifiers, household records or credentials.
 *
 * Schema 2 (v2.6) adds the model hierarchy and engine features: parts, negative volumes and
 * modifiers (roles), per-object / per-volume settings, height ranges, manual layer-height
 * profiles and support / seam painting. Schema-1 files open unchanged (they have none of these).
 * Schema 3 (v2.7.1) adds colour changes by height; schema 4 (v2.7.2) a plate's automatic materials
 * and purge settings, each object's / part's material slot and material painting. Schema 5 (v2.11)
 * adds geometry-tool metadata: each derived object's provenance (cut with connectors, boolean,
 * text, simplification) with its connector configuration, and editable text definitions.
 * `extensions` stays reserved and is written empty.
 */
import { ZipReader, type ZipLimits } from "@/lib/mesh/zip";
import { zipStore } from "@/lib/files/zip-write";
import { pickScoped } from "@/lib/slicing/scopes";
import { DEFAULT_PURGE, type MaterialSlot, type PurgeSettings } from "@/lib/slicing/multi-material";
import { cleanProvenance, cleanTextDefinition, type ProvenanceMeta } from "@/lib/solid/meta";
import type { TextDefinition } from "@/lib/solid/text";

export const PROJECT_FORMAT = "spoolroom-project";
export const PROJECT_SCHEMA = 5;
export const PROJECT_EXT = ".spoolroom";

type V3 = [number, number, number];
export interface ProjectTransform { position: V3; rotationDeg: V3; scale: V3 }

export interface ProjectObject {
  id: string;
  name: string;
  assetId: string;
  format: "stl" | "3mf" | "obj" | "generated";
  plateId: string;
  transform: ProjectTransform;
  visible: boolean;
  locked: boolean;
  role?: "support-enforcer" | "support-blocker" | "part" | "negative-volume" | "modifier";
  parentId?: string;
  /** Schema 2: Spoolroom settings for this object (object scope) or part / modifier (region scope). */
  overrides?: Record<string, string | number | boolean>;
  /** Schema 2, objects: settings by height (object Z, mm). */
  ranges?: { min: number; max: number; overrides: Record<string, string | number | boolean> }[];
  /** Schema 2, objects: manual layer heights (z, height pairs). */
  layerProfile?: number[];
  /** Schema 2, objects and parts: painting files (one byte per triangle). */
  paint?: { support?: string; seam?: string; material?: string };
  /** Schema 4, objects and printable parts: material slot (1-based; absent = 1). */
  slot?: number;
  /** Schema 5: how a Studio tool made this geometry. */
  provenance?: ProvenanceMeta;
  /** Schema 5: the editable text definition of a text object or embossed / engraved text. */
  text?: TextDefinition;
}

export interface ProjectPlateCalibration {
  kind: "temperature" | "flow" | "maxflow";
  params: { start: number; end: number; step: number };
  printer: { maxSpeed: number; layerMax: number; nozzle: number };
  baseFlow: number;
  objectId: string;
}
export interface ProjectPlate {
  id: string;
  name: string;
  calibration?: ProjectPlateCalibration;
  /** Schema 3 (v2.7.1): filament (colour) changes by height. */
  colors?: { start: string; startLabel?: string; changes: { z: number; color: string; label?: string }[] };
  /** Schema 4 (v2.7.2): automatic materials (one per tool / changer lane) and purge settings. */
  materials?: { slots: MaterialSlot[]; purge: PurgeSettings };
}

export interface ProjectAsset {
  id: string;
  name: string;
  format: ProjectObject["format"];
  fileName: string;
  sha256: string;
  unit: "mm" | "cm" | "m" | "inch" | "ft" | "micron" | "unknown";
  sourceOffset: V3;
  triangles: number;
  /** Path of its geometry inside the project. */
  path: string;
}

/** Which printer the project was set up for; never a household record. */
export type ProjectPrinter =
  | { kind: "default" }
  | { kind: "catalog"; id: string; process?: string; material?: string }
  | { kind: "custom"; id: string; name: string; profile?: unknown }
  | { kind: "household"; name: string };

export interface ProjectSlice {
  plateId: string;
  path: string;
  /** Everything that made this G-code (plate geometry, settings, printer): compared on opening. */
  fingerprint: string;
  engine: { id: string; version: string; build: string };
  settingsHash: string;
  slicedAt: string;
}

export interface ProjectV1 {
  format: typeof PROJECT_FORMAT;
  schema: typeof PROJECT_SCHEMA;
  app: string;
  name: string;
  created: string;
  modified: string;
  workspace: { plates: ProjectPlate[]; activePlate: string; objects: ProjectObject[] };
  assets: ProjectAsset[];
  printer: ProjectPrinter;
  /** Spoolroom settings: the quality preset and the person's changes (cleaned again when applied). */
  settings: { quality: string; overrides: Record<string, unknown> };
  budget?: Record<string, unknown>;
  slices?: ProjectSlice[];
  baseline?: { path: string; meta: Record<string, unknown> };
  lab?: Record<string, unknown>;
  extensions: Record<string, unknown>;
}

export class ProjectError extends Error {}

export const PROJECT_LIMITS: ZipLimits & { maxTriangles: number; maxObjects: number; maxPlates: number; maxGcodeBytes: number } = {
  maxEntries: 600, maxEntryBytes: 512 * 1048576, maxTotalBytes: 1536 * 1048576, maxRatio: 250,
  maxTriangles: 12_000_000, maxObjects: 1000, maxPlates: 100, maxGcodeBytes: 300 * 1048576,
};

// ---- validation -------------------------------------------------------------------------------

const isStr = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const vec3 = (v: unknown, lim = 1e6): V3 | null => (Array.isArray(v) && v.length === 3 && v.every((x) => isNum(x) && Math.abs(x) <= lim) ? (v as V3) : null);
const fail = (msg: string): never => { throw new ProjectError(msg); };
const PATH = /^(geometry|gcode|paint)\/[A-Za-z0-9_-]{1,80}\.(f32|gcode|u8)$/;
const ROLES = ["support-enforcer", "support-blocker", "part", "negative-volume", "modifier"];
/** Settings maps: scoped keys only, plain values (cleaned again when applied). */
const cleanOverrides = (v: unknown, scope: "object" | "region" | "range"): Record<string, string | number | boolean> | null => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = pickScoped(v as Record<string, unknown>, scope);
  for (const [k, x] of Object.entries(out)) if (!(typeof x === "string" && x.length <= 60) && !isNum(x) && typeof x !== "boolean") delete out[k];
  return out as Record<string, string | number | boolean>;
};

/**
 * Brings an older project up to the current schema. 1 → 2 → 3 → 4: nothing to convert (each only
 * adds optional fields: schema 2 the v2.6 model features, schema 3 colour changes by height,
 * schema 4 automatic materials), so older files open as they were.
 */
export function migrate(raw: unknown): unknown {
  const r = raw as { format?: unknown; schema?: unknown };
  if (!r || typeof r !== "object" || r.format !== PROJECT_FORMAT) fail("This isn't a Spoolroom project.");
  if (typeof r.schema !== "number" || !Number.isInteger(r.schema) || r.schema < 1) fail("The project's schema version is invalid.");
  if ((r.schema as number) > PROJECT_SCHEMA) fail(`This project was saved by a newer Spoolroom (schema ${r.schema}). Update Spoolroom to open it.`);
  return { ...(raw as object), schema: PROJECT_SCHEMA };
}

export function validateProject(raw: unknown): ProjectV1 {
  const r = migrate(raw) as Record<string, unknown>;
  const name = isStr(r.name, 120) ? r.name : "Untitled project";
  const ws = r.workspace as Record<string, unknown> | undefined;
  if (!ws || typeof ws !== "object") fail("The project has no workspace.");
  const plates: ProjectPlate[] = [];
  const plateIds = new Set<string>();
  if (!Array.isArray(ws!.plates) || ws!.plates.length === 0 || ws!.plates.length > PROJECT_LIMITS.maxPlates) fail("The project's plates are invalid.");
  for (const p of ws!.plates as unknown[]) {
    const q = p as Record<string, unknown>;
    if (!isStr(q?.id, 100) || plateIds.has(q.id)) fail("A plate has an invalid or repeated id.");
    plateIds.add(q.id as string);
    const plate: ProjectPlate = { id: q.id as string, name: isStr(q.name, 60) ? q.name : "Plate" };
    const c = q.calibration as Record<string, unknown> | undefined;
    if (c !== undefined) {
      const params = c?.params as Record<string, unknown>, pr = c?.printer as Record<string, unknown>;
      if (!["temperature", "flow", "maxflow"].includes(c?.kind as string) || !params || !pr || ![params.start, params.end, params.step, pr.maxSpeed, pr.layerMax, pr.nozzle, c.baseFlow].every(isNum) || !isStr(c.objectId, 100)) fail("A calibration plate is invalid.");
      plate.calibration = { kind: c.kind as ProjectPlateCalibration["kind"], params: { start: params.start as number, end: params.end as number, step: params.step as number }, printer: { maxSpeed: pr.maxSpeed as number, layerMax: pr.layerMax as number, nozzle: pr.nozzle as number }, baseFlow: c.baseFlow as number, objectId: c.objectId as string };
    }
    const col = q.colors as Record<string, unknown> | undefined;
    if (col !== undefined) {
      const hex = (x: unknown) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x);
      const ch = col?.changes as unknown[] | undefined;
      if (!hex(col?.start) || !Array.isArray(ch) || ch.length < 1 || ch.length > 14) fail("A plate's colour changes are invalid.");
      const changes: NonNullable<ProjectPlate["colors"]>["changes"] = [];
      let last = 0;
      for (const c of ch as Record<string, unknown>[]) {
        if (!isNum(c?.z) || (c.z as number) <= last || !hex(c.color) || (c.label !== undefined && !isStr(c.label, 60))) fail("A plate's colour changes are invalid.");
        last = c.z as number;
        changes.push({ z: c.z as number, color: c.color as string, ...(c.label ? { label: c.label as string } : {}) });
      }
      plate.colors = { start: col!.start as string, ...(isStr(col!.startLabel, 60) ? { startLabel: col!.startLabel as string } : {}), changes };
    }
    if (q.materials !== undefined) plate.materials = cleanMaterials(q.materials);
    plates.push(plate);
  }
  const activePlate = isStr(ws!.activePlate, 100) && plateIds.has(ws!.activePlate) ? ws!.activePlate : plates[0].id;

  const assets: ProjectAsset[] = [];
  const assetIds = new Set<string>();
  if (!Array.isArray(r.assets) || r.assets.length > PROJECT_LIMITS.maxObjects) fail("The project's models are invalid.");
  let tris = 0;
  for (const a of r.assets as unknown[]) {
    const q = a as Record<string, unknown>;
    const off = vec3(q?.sourceOffset);
    if (!isStr(q?.id, 100) || assetIds.has(q.id) || !isStr(q.path, 120) || !PATH.test(q.path) || !isNum(q.triangles) || q.triangles <= 0 || !Number.isInteger(q.triangles) || !off) fail("A model in the project is invalid.");
    tris += q.triangles as number;
    if (tris > PROJECT_LIMITS.maxTriangles) fail("The project's models are too detailed to open here.");
    assetIds.add(q.id as string);
    assets.push({
      id: q.id as string, name: isStr(q.name) ? q.name : "Model", fileName: isStr(q.fileName, 260) ? q.fileName : "model",
      format: ["stl", "3mf", "obj", "generated"].includes(q.format as string) ? (q.format as ProjectAsset["format"]) : "generated",
      sha256: typeof q.sha256 === "string" && q.sha256.length <= 128 ? q.sha256 : "", unit: ["mm", "cm", "m", "inch", "ft", "micron", "unknown"].includes(q.unit as string) ? (q.unit as ProjectAsset["unit"]) : "mm",
      sourceOffset: off!, triangles: q.triangles as number, path: q.path as string,
    });
  }

  const objects: ProjectObject[] = [];
  const objectIds = new Set<string>();
  if (!Array.isArray(ws!.objects) || ws!.objects.length > PROJECT_LIMITS.maxObjects) fail("The project's objects are invalid.");
  for (const o of ws!.objects as unknown[]) {
    const q = o as Record<string, unknown>;
    const t = q?.transform as Record<string, unknown>;
    const position = vec3(t?.position), rotationDeg = vec3(t?.rotationDeg, 1e5), scale = vec3(t?.scale, 1e4);
    if (!isStr(q?.id, 100) || objectIds.has(q.id) || !isStr(q.assetId, 100) || !assetIds.has(q.assetId) || !isStr(q.plateId, 100) || !plateIds.has(q.plateId) || !position || !rotationDeg || !scale || scale.some((s) => Math.abs(s) < 1e-6)) fail("An object in the project is invalid.");
    objectIds.add(q.id as string);
    const obj: ProjectObject = {
      id: q.id as string, name: isStr(q.name) ? q.name : "Object", assetId: q.assetId as string, plateId: q.plateId as string,
      format: ["stl", "3mf", "obj", "generated"].includes(q.format as string) ? (q.format as ProjectObject["format"]) : "generated",
      transform: { position: position!, rotationDeg: rotationDeg!, scale: scale! }, visible: q.visible !== false, locked: q.locked === true,
    };
    if (q.role !== undefined) {
      if (!ROLES.includes(q.role as string)) fail("An object has an unknown role.");
      obj.role = q.role as ProjectObject["role"];
      obj.parentId = isStr(q.parentId, 100) ? q.parentId : fail("A volume has no object.");
    }
    const scope = !obj.role ? "object" : obj.role === "part" || obj.role === "modifier" ? "region" : null;
    const ov = scope ? cleanOverrides(q.overrides, scope) : null;
    if (ov && Object.keys(ov).length) obj.overrides = ov;
    if (!obj.role && Array.isArray(q.ranges)) {
      const ranges = (q.ranges as unknown[]).slice(0, 100).map((x) => x as Record<string, unknown>)
        .filter((x) => isNum(x?.min) && isNum(x.max) && (x.min as number) >= 0 && (x.max as number) > (x.min as number) && (x.max as number) <= 10000)
        .map((x) => ({ min: x.min as number, max: x.max as number, overrides: cleanOverrides(x.overrides, "range") ?? {} }));
      if (ranges.length) obj.ranges = ranges;
    }
    if (!obj.role && Array.isArray(q.layerProfile)) {
      const lp = q.layerProfile as unknown[];
      if (lp.length >= 4 && lp.length <= 40000 && lp.length % 2 === 0 && lp.every((x) => isNum(x) && (x as number) >= 0 && (x as number) <= 10000)) obj.layerProfile = lp as number[];
    }
    const pt = q.paint as Record<string, unknown> | undefined;
    if (pt && typeof pt === "object" && (!obj.role || obj.role === "part")) {
      const paint: NonNullable<ProjectObject["paint"]> = {};
      for (const k of ["support", "seam", "material"] as const) if (isStr(pt[k], 120) && PATH.test(pt[k] as string) && (pt[k] as string).startsWith("paint/")) paint[k] = pt[k] as string;
      if (paint.support || paint.seam || paint.material) obj.paint = paint;
    }
    if (q.slot !== undefined && (!obj.role || obj.role === "part")) {
      if (!Number.isInteger(q.slot) || (q.slot as number) < 1 || (q.slot as number) > 15) fail("An object has an invalid material.");
      if ((q.slot as number) > 1) obj.slot = q.slot as number;
    }
    const prov = cleanProvenance(q.provenance);
    if (prov) obj.provenance = prov;
    const text = cleanTextDefinition(q.text);
    if (text) obj.text = text;
    objects.push(obj);
  }
  for (const o of objects) if (o.role && !objects.some((p) => p.id === o.parentId && !p.role)) fail("A volume belongs to no object.");
  for (const p of plates) if (p.calibration && !objects.some((o) => o.id === p.calibration!.objectId)) delete p.calibration;

  const pr = r.printer as Record<string, unknown> | undefined;
  let printer: ProjectPrinter = { kind: "default" };
  if (pr?.kind === "catalog" && isStr(pr.id)) printer = { kind: "catalog", id: pr.id, ...(isStr(pr.process) ? { process: pr.process } : {}), ...(isStr(pr.material, 20) ? { material: pr.material } : {}) };
  else if (pr?.kind === "custom" && isStr(pr.id) && isStr(pr.name, 120)) printer = { kind: "custom", id: pr.id, name: pr.name, ...(pr.profile && typeof pr.profile === "object" ? { profile: pr.profile } : {}) };
  else if (pr?.kind === "household" && isStr(pr.name, 120)) printer = { kind: "household", name: pr.name };

  const st = (r.settings ?? {}) as Record<string, unknown>;
  const settings = { quality: isStr(st.quality, 120) ? st.quality : "standard", overrides: st.overrides && typeof st.overrides === "object" && !Array.isArray(st.overrides) ? (st.overrides as Record<string, unknown>) : {} };

  const slices: ProjectSlice[] = [];
  if (Array.isArray(r.slices)) for (const s of (r.slices as unknown[]).slice(0, PROJECT_LIMITS.maxPlates)) {
    const q = s as Record<string, unknown>, e = q?.engine as Record<string, unknown>;
    if (isStr(q?.plateId, 100) && plateIds.has(q.plateId) && isStr(q.path, 120) && PATH.test(q.path) && typeof q.fingerprint === "string" && q.fingerprint.length < 2_000_000 && e && isStr(e.id) && isStr(e.version) && typeof e.build === "string" && typeof q.settingsHash === "string")
      slices.push({ plateId: q.plateId, path: q.path, fingerprint: q.fingerprint, engine: { id: e.id, version: e.version, build: e.build }, settingsHash: q.settingsHash, slicedAt: typeof q.slicedAt === "string" ? q.slicedAt.slice(0, 40) : "" });
  }
  const bl = r.baseline as Record<string, unknown> | undefined;
  const baseline = bl && isStr(bl.path, 120) && PATH.test(bl.path) && bl.meta && typeof bl.meta === "object" ? { path: bl.path, meta: bl.meta as Record<string, unknown> } : undefined;
  return {
    format: PROJECT_FORMAT, schema: PROJECT_SCHEMA, app: isStr(r.app, 40) ? r.app : "", name,
    created: typeof r.created === "string" ? r.created.slice(0, 40) : "", modified: typeof r.modified === "string" ? r.modified.slice(0, 40) : "",
    workspace: { plates, activePlate, objects }, assets, printer, settings,
    ...(r.budget && typeof r.budget === "object" ? { budget: r.budget as Record<string, unknown> } : {}),
    ...(slices.length ? { slices } : {}),
    ...(baseline ? { baseline } : {}),
    ...(r.lab && typeof r.lab === "object" ? { lab: r.lab as Record<string, unknown> } : {}),
    extensions: {},
  };
}

/** Checks one asset's geometry: whole triangles, the declared count, finite coordinates. */
export function readGeometry(bytes: Uint8Array, triangles: number): Float32Array {
  if (bytes.byteLength !== triangles * 36) throw new ProjectError("A model's geometry doesn't match its declared size.");
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const f = new Float32Array(copy.buffer);
  // Stored little-endian; convert on big-endian machines.
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    const dv = new DataView(copy.buffer);
    for (let i = 0; i < f.length; i++) f[i] = dv.getFloat32(i * 4, true);
  }
  for (let i = 0; i < f.length; i++) if (!Number.isFinite(f[i]) || Math.abs(f[i]) > 1e6) throw new ProjectError("A model's geometry has invalid coordinates.");
  return f;
}

const enc = new TextEncoder();
const le = (f: Float32Array): Uint8Array => {
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) return new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  const out = new Uint8Array(f.byteLength);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < f.length; i++) dv.setFloat32(i * 4, f[i], true);
  return out;
};

export interface PackInput {
  project: Omit<ProjectV1, "format" | "schema" | "extensions">;
  geometry: Map<string, Float32Array>;
  gcode?: Map<string, Uint8Array>;
  /** Schema 2: painting files by path. */
  paint?: Map<string, Uint8Array>;
}

/** Writes a project file. Geometry and G-code are stored as they are (no base64, no re-encoding). */
export function packProject(input: PackInput): Uint8Array {
  const project: ProjectV1 = { format: PROJECT_FORMAT, schema: PROJECT_SCHEMA, ...input.project, extensions: {} };
  const files: { name: string; data: Uint8Array }[] = [{ name: "project.json", data: enc.encode(JSON.stringify(project)) }];
  for (const a of project.assets) {
    const g = input.geometry.get(a.path);
    if (!g) throw new ProjectError(`Missing geometry for ${a.name}.`);
    files.push({ name: a.path, data: le(g) });
  }
  for (const [path, data] of input.gcode ?? []) files.push({ name: path, data });
  for (const [path, data] of input.paint ?? []) files.push({ name: path, data });
  return zipStore(files, { folders: true });
}

export interface UnpackedProject { project: ProjectV1; geometry: Map<string, Float32Array>; gcode: Map<string, Uint8Array>; paint: Map<string, Uint8Array> }

/** Reads and validates a project file (untrusted). */
export function unpackProject(bytes: Uint8Array): UnpackedProject {
  let zip: ZipReader;
  try {
    zip = new ZipReader(bytes, PROJECT_LIMITS);
  } catch (e) {
    throw new ProjectError(`This file isn't a readable Spoolroom project (${(e as Error).message.replace(/3MF package/g, "archive")}).`);
  }
  if (!zip.has("project.json")) throw new ProjectError("This file isn't a Spoolroom project (no project.json).");
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(zip.read("project.json")));
  } catch {
    throw new ProjectError("The project's description is damaged.");
  }
  const project = validateProject(raw);
  const geometry = new Map<string, Float32Array>();
  for (const a of project.assets) {
    if (!zip.has(a.path)) throw new ProjectError(`The geometry of ${a.name} is missing from the project.`);
    geometry.set(a.path, readGeometry(zip.read(a.path), a.triangles));
  }
  const gcode = new Map<string, Uint8Array>();
  for (const path of [...(project.slices ?? []).map((s) => s.path), ...(project.baseline ? [project.baseline.path] : [])]) {
    if (!zip.has(path)) continue;
    const g = zip.read(path);
    if (g.byteLength <= PROJECT_LIMITS.maxGcodeBytes) gcode.set(path, g);
  }
  // Painting: exactly one value (0–2) per triangle of the object's own geometry, or the file is damaged.
  const paint = new Map<string, Uint8Array>();
  for (const o of project.workspace.objects) {
    const tris = project.assets.find((a) => a.id === o.assetId)!.triangles;
    for (const path of [o.paint?.support, o.paint?.seam, o.paint?.material]) {
      if (!path) continue;
      if (!zip.has(path)) throw new ProjectError(`The painting of ${o.name} is missing from the project.`);
      const v = zip.read(path);
      // Support / seam: 0–2; material painting: 0 (the object's own) or a slot 1–15.
      if (v.byteLength !== tris || v.some((x) => x > (path === o.paint?.material ? 15 : 2))) throw new ProjectError(`The painting of ${o.name} doesn't match its model.`);
      paint.set(path, v.slice());
    }
  }
  // Drop slices whose G-code is missing.
  if (project.slices) project.slices = project.slices.filter((s) => gcode.has(s.path));
  if (project.baseline && !gcode.has(project.baseline.path)) delete project.baseline;
  return { project, geometry, gcode, paint };
}

/** Schema 4: a plate's automatic materials, checked field by field (anything invalid refuses the file). */
export function cleanMaterials(raw: unknown): { slots: MaterialSlot[]; purge: PurgeSettings } {
  const m = raw as Record<string, unknown> | null;
  const bad = (): never => fail("A plate's materials are invalid.");
  if (!m || typeof m !== "object" || !Array.isArray(m.slots) || m.slots.length < 1 || m.slots.length > 15) bad();
  const temp = (x: unknown) => isNum(x) && (x as number) >= 150 && (x as number) <= 500;
  const slots = (m!.slots as Record<string, unknown>[]).map((x): MaterialSlot => {
    if (!x || typeof x.color !== "string" || !/^#[0-9a-f]{6}$/i.test(x.color) || !isStr(x.material, 20) || !temp(x.nozzleTemp) || !temp(x.nozzleTempFirstLayer)) bad();
    const opt = (k: "flowRatio" | "maxVolumetricSpeed" | "retractionLength", lo: number, hi: number) => (x[k] === undefined ? {} : isNum(x[k]) && (x[k] as number) >= lo && (x[k] as number) <= hi ? { [k]: x[k] as number } : bad());
    return { color: x.color as string, material: x.material as string, nozzleTemp: x.nozzleTemp as number, nozzleTempFirstLayer: x.nozzleTempFirstLayer as number,
      ...(isStr(x.label, 40) && x.label ? { label: x.label as string } : {}), ...opt("flowRatio", 0.5, 1.5), ...opt("maxVolumetricSpeed", 0.5, 100), ...opt("retractionLength", 0, 20) };
  });
  const p = (m!.purge ?? {}) as Record<string, unknown>;
  const n = (k: string, lo: number, hi: number, d: number) => (p[k] === undefined ? d : isNum(p[k]) && (p[k] as number) >= lo && (p[k] as number) <= hi ? (p[k] as number) : bad());
  const t = p.tower as Record<string, unknown> | undefined;
  const tower: PurgeSettings["tower"] = t?.placement === "fixed" ? (isNum(t.x) && isNum(t.y) ? { placement: "fixed", x: t.x as number, y: t.y as number } : bad()) : { placement: "auto" };
  const flush = Array.isArray(p.flush) ? (p.flush as unknown[]).map((row) => (Array.isArray(row) && row.length === slots.length && row.every((v) => isNum(v) && (v as number) >= 0 && (v as number) <= 2000) ? (row as number[]) : bad())) : undefined;
  if (flush && flush.length !== slots.length) bad();
  return {
    slots,
    purge: {
      primeTower: p.primeTower === undefined ? DEFAULT_PURGE.primeTower : p.primeTower === true, towerWidth: n("towerWidth", 5, 200, DEFAULT_PURGE.towerWidth), flushMultiplier: n("flushMultiplier", 0.1, 3, DEFAULT_PURGE.flushMultiplier),
      flushIntoInfill: p.flushIntoInfill === true, flushIntoSupport: p.flushIntoSupport === true, tower, ...(flush ? { flush } : {}), ...(p.primeVolume !== undefined ? { primeVolume: n("primeVolume", 5, 300, 45) } : {}),
    },
  };
}

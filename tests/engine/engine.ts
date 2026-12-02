/**
 * Loads the locally fetched OrcaWasm engine (npm run engine:fetch) into the same OrcaHost the
 * browser worker uses, after checking every pinned SHA-256. Tests skip when the engine isn't
 * present (it is never committed: docs/SLICER_LICENSING.md).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { analyzeText } from "@/lib/gcode/analyzer";
import { importModel } from "@/lib/mesh/import";
import type { MeshAsset } from "@/lib/mesh/types";
import { sliceObjectFrom, SLICING_CONTRACT_VERSION, type SliceRequest } from "@/lib/slicing/contract";
import { ORCAWASM } from "@/lib/slicing/engines/orcawasm/manifest";
import { OrcaHost, verifyProfiles, type OsArtifact, type ProfileBundle } from "@/lib/slicing/engines/orcawasm/host";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import type { Transform } from "@/lib/mesh/transform";

const dir = join(process.cwd(), "public", ORCAWASM.basePath);
export const ENGINE_PRESENT = existsSync(join(dir, ORCAWASM.artifacts.wasm.file)) && existsSync(join(dir, ORCAWASM.profiles.file));
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

let host: Promise<OrcaHost> | null = null;
export function engineHost(): Promise<OrcaHost> {
  host ??= (async () => {
    const jsPath = join(dir, ORCAWASM.artifacts.js.file);
    const js = readFileSync(jsPath);
    const wasm = readFileSync(join(dir, ORCAWASM.artifacts.wasm.file));
    if (sha(js) !== ORCAWASM.artifacts.js.sha256 || sha(wasm) !== ORCAWASM.artifacts.wasm.sha256) throw new Error("engine artifacts fail their pinned SHA-256");
    const profiles = JSON.parse(readFileSync(join(dir, ORCAWASM.profiles.file), "utf8")) as ProfileBundle;
    const bad = verifyProfiles(profiles, sha);
    if (bad) throw new Error(bad);
    const artifact = (createRequire(import.meta.url)(jsPath) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
    return OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: jsPath, printErr: () => {} }, profiles, "node");
  })();
  return host;
}

const models = new Map<string, MeshAsset>();
export function model(file: string): MeshAsset {
  let a = models.get(file);
  if (!a) {
    const r = importModel(new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures/models", file))), file, { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 1e9 });
    a = { id: file, fileName: file, sha256: r.sha256, ...r.parts[0] } as MeshAsset;
    models.set(file, a);
  }
  return a;
}

/** An object standing on the plate at (x, y), optionally rotated/scaled. */
export function onPlate(asset: MeshAsset, x: number, y: number, extra: Partial<Transform> = {}, id = "o1") {
  const t: Transform = { position: [x, y, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1], ...extra };
  // The mesh is centred on its bounding box: lift by half its (scaled, rotated) height.
  const z0 = sliceObjectFrom(asset, t, id, id);
  const m = z0.matrix;
  let minZ = Infinity;
  for (let i = 0; i < asset.hull.length; i += 3) {
    const [px, py, pz] = [asset.hull[i], asset.hull[i + 1], asset.hull[i + 2]];
    minZ = Math.min(minZ, m[2] * px + m[6] * py + m[10] * pz + m[14]);
  }
  return sliceObjectFrom(asset, { ...t, position: [x, y, -minZ] }, id, id);
}

export function request(objects: SliceRequest["objects"], over: Partial<PrintSettings> = {}): SliceRequest {
  return { contractVersion: SLICING_CONTRACT_VERSION, printer: SV06_SLICING, settings: { ...defaultSettings("PLA", "standard", { material: "PLA", diameterMm: 1.75, density: 1.24 }), ...over }, objects };
}

export async function slice(objects: SliceRequest["objects"], over: Partial<PrintSettings> = {}) {
  const h = await engineHost();
  const r = await h.slice(request(objects, over));
  const text = new TextDecoder().decode(r.gcode);
  return { result: r, text, analysis: analyzeText(text), config: configBlock(text) };
}

/** The `; key = value` config block OrcaSlicer appends to its G-code. */
export function configBlock(text: string): Map<string, string> {
  const m = new Map<string, string>();
  const i = text.lastIndexOf("; CONFIG_BLOCK_START");
  const block = i >= 0 ? text.slice(i) : text;
  for (const line of block.split("\n")) {
    const g = /^; ([a-z0-9_]+) = (.*)$/.exec(line);
    if (g) m.set(g[1], g[2]);
  }
  return m;
}

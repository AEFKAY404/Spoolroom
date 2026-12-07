/**
 * Engine model contract 1 (docs/ENGINE_CONTRACT.md): real-engine checks of every v2.6 capability,
 * measured from the generated toolpaths — not from the request.
 *
 *   ENGINE_DIR=<dir with slicer-mt.js/.wasm/profiles.json> npx tsx scripts/slicer/model-contract-check.ts
 *
 * Each case slices small fixtures on the reviewed SV06 profile and compares against a control
 * slice. Exit code 1 if any check fails. Also confirms that invalid input is refused with a
 * reason (never ignored).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { Matrix4 } from "three";
import { box, cylinder } from "../../src/lib/mesh/primitives";
import { importModel } from "../../src/lib/mesh/import";
import { SLICING_CONTRACT_VERSION, type SliceObject, type SliceRequest } from "../../src/lib/slicing/contract";
import { OrcaHost, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { orcaProject } from "../../src/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "../../src/lib/slicing/settings/presets";
import type { PrintSettings } from "../../src/lib/slicing/settings/schema";
import { validateGeneratedGcode } from "../../src/lib/slicing/gcode-validate";

const dir = resolve(process.env.ENGINE_DIR ?? join(process.cwd(), "public", ORCAWASM.basePath));
const printer = SV06_SLICING as SlicingPrinterProfile;
const base: PrintSettings = { ...defaultSettings("PLA"), infillDensity: 15, supportEnabled: false };
const C = [110, 110];

type Seg = { z: number; type: string; x0: number; y0: number; x1: number; y1: number; e: number; first: boolean };
/** Extrusion moves with their feature type (relative E as the SV06 profile writes it). */
function parse(g: string) {
  const segs: Seg[] = [];
  const zs: number[] = [];
  let x = 0, y = 0, z = 0, type = "", newType = false;
  for (const line of g.split("\n")) {
    if (line.startsWith(";TYPE:")) { type = line.slice(6).trim(); newType = true; continue; }
    if (line.startsWith(";Z:")) { z = +line.slice(3); zs.push(z); continue; }
    if (!/^G[0-3]\s/.test(line)) continue;
    const v = (k: string) => { const m = line.match(new RegExp(`${k}(-?[\\d.]+)`)); return m ? +m[1] : null; };
    const nx = v(" X") ?? x, ny = v(" Y") ?? y, e = v(" E") ?? 0;
    if (e > 0 && (nx !== x || ny !== y)) { segs.push({ z, type, x0: x, y0: y, x1: nx, y1: ny, e, first: newType }); newType = false; }
    x = nx; y = ny;
  }
  return { segs, zs };
}
const sumE = (s: Seg[], f: (s: Seg) => boolean) => s.filter(f).reduce((a, b) => a + b.e, 0);
const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z).toArray();

function obj(id: string, positions: Float32Array, matrix: number[], extra: Partial<SliceObject> = {}): SliceObject {
  return { id, name: id, assetId: `${id}-asset`, positions, triangleCount: positions.length / 9, sourceSha256: id, matrix, ...extra };
}

async function main() {
  const js = join(dir, ORCAWASM.artifacts.js.file);
  const wasm = readFileSync(join(dir, ORCAWASM.artifacts.wasm.file));
  const profiles = JSON.parse(readFileSync(join(dir, ORCAWASM.profiles.file), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const host = await OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} }, profiles, "node");
  const caps = (await artifact.createEngine({ runtime: { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} } })).capabilities as { features: Record<string, string> };
  const req = (objects: SliceObject[], s: Partial<PrintSettings> = {}): SliceRequest => ({ contractVersion: SLICING_CONTRACT_VERSION, printer, settings: { ...base, ...s }, objects });
  const slice = async (objects: SliceObject[], s: Partial<PrintSettings> = {}) => {
    const r = req(objects, s);
    const out = await host.slice(r);
    const text = new TextDecoder().decode(out.gcode);
    const v = validateGeneratedGcode(text, printer, r.settings);
    if (v.blocking) throw new Error(`G-code checks failed: ${v.checks.filter((c) => c.status === "fail").map((c) => `${c.label}: ${c.detail}`).join("; ")}`);
    return parse(text);
  };
  const results: [string, boolean, string][] = [];
  const check = async (name: string, f: () => Promise<[boolean, string]>) => {
    try {
      const [ok, detail] = await f();
      results.push([name, ok, detail]);
    } catch (e) {
      results.push([name, false, (e as Error).message]);
    }
    console.log(`${results.at(-1)![1] ? "PASS" : "FAIL"}  ${name}: ${results.at(-1)![2]}`);
  };
  console.log(`engine features: spoolroom.model.v1=${caps.features["spoolroom.model.v1"]}, project.faceAttributes=${caps.features["project.faceAttributes"]}`);

  const cube = obj("cube", box(20, 20, 20), at(C[0], C[1], 10));
  const control = await slice([cube]);
  const controlE = sumE(control.segs, () => true);

  await check("ordinary model unchanged path", async () => [controlE > 0, `control E ${controlE.toFixed(1)} mm`]);

  await check("negative volume cuts a hole", async () => {
    const hole = obj("hole", cylinder(5, 30), at(C[0], C[1], 10), { role: "negative-volume", parentId: "cube" });
    const r = await slice([cube, hole]);
    const mid = r.segs.filter((s) => Math.abs(s.z - 10) < 0.3 && /wall/i.test(s.type));
    const inner = mid.filter((s) => Math.hypot(s.x1 - C[0], s.y1 - C[1]) < 6).length;
    const centreInfill = r.segs.filter((s) => s.z > 2 && s.z < 18 && Math.hypot(s.x1 - C[0], s.y1 - C[1]) < 4).length;
    const controlCentre = control.segs.filter((s) => s.z > 2 && s.z < 18 && Math.hypot(s.x1 - C[0], s.y1 - C[1]) < 4).length;
    return [inner > 0 && centreInfill === 0 && controlCentre > 0, `walls around the hole ${inner}, extrusion inside it ${centreInfill} (without the volume: ${controlCentre})`];
  });

  await check("modifier changes infill only inside it", async () => {
    const mod = obj("mod", box(10, 20, 20), at(C[0] - 5, C[1], 10), { role: "modifier", parentId: "cube", overrides: { infillDensity: 80 } });
    const r = await slice([cube, mod]);
    const inf = (f: (x: number) => boolean) => sumE(r.segs, (s) => /sparse infill/i.test(s.type) && f((s.x0 + s.x1) / 2));
    const left = inf((x) => x < C[0] - 1), right = inf((x) => x > C[0] + 1);
    const cl = sumE(control.segs, (s) => /sparse infill/i.test(s.type) && (s.x0 + s.x1) / 2 < C[0] - 1);
    return [left > 2.5 * right && left > 2.5 * cl, `sparse infill E inside ${left.toFixed(1)}, outside ${right.toFixed(1)}, control inside ${cl.toFixed(1)}`];
  });

  await check("per-object settings in one G-code", async () => {
    const a = obj("a", box(20, 20, 10), at(70, C[1], 5), { overrides: { wallLoops: 2 } });
    const b = obj("b", box(20, 20, 10), at(150, C[1], 5), { overrides: { wallLoops: 5 } });
    const r = await slice([a, b]);
    const walls = (f: (x: number) => boolean) => sumE(r.segs, (s) => /inner wall/i.test(s.type) && f(s.x1));
    const wa = walls((x) => x < C[0]), wb = walls((x) => x > C[0]);
    return [wb > 2.5 * wa, `inner wall E: 2 walls ${wa.toFixed(1)}, 5 walls ${wb.toFixed(1)}`];
  });

  await check("height range changes infill above 10 mm", async () => {
    const r = await slice([{ ...cube, ranges: [{ min: 10, max: 20, overrides: { infillDensity: 60 } }] }]);
    const inf = (f: (z: number) => boolean) => sumE(r.segs, (s) => /sparse infill/i.test(s.type) && f(s.z));
    const lo = inf((z) => z > 3 && z < 9), hi = inf((z) => z > 11 && z < 17);
    return [hi > 2.5 * lo, `sparse infill E 3–9 mm ${lo.toFixed(1)}, 11–17 mm ${hi.toFixed(1)}`];
  });

  await check("manual layer-height profile sets the Z steps", async () => {
    const p = [0, base.firstLayerHeight, base.firstLayerHeight, 0.12, 9.99, 0.12, 10, 0.24, 20, 0.24];
    const r = await slice([{ ...cube, layerProfile: p }]);
    const steps = r.zs.slice(1).map((z, i) => +(z - r.zs[i]).toFixed(3));
    const low = steps.filter((_, i) => r.zs[i + 1] > 1 && r.zs[i + 1] < 9), high = steps.filter((_, i) => r.zs[i + 1] > 11 && r.zs[i + 1] < 19);
    const ok = low.every((s) => Math.abs(s - 0.12) < 0.02) && high.every((s) => Math.abs(s - 0.24) < 0.02) && Math.abs(r.zs.at(-1)! - 20) < 0.15;
    return [ok && low.length > 50 && high.length > 20, `${r.zs.length} layers; 1–9 mm steps ${[...new Set(low)].join("/")}, 11–19 mm steps ${[...new Set(high)].join("/")}, top ${r.zs.at(-1)}`];
  });

  const tee = importModel(new Uint8Array(readFileSync("tests/fixtures/models/tee_overhang.stl")), "tee.stl", { displayTriangles: 1e7, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0];
  const tb = tee.analysis.bounds;
  const teeM = at(C[0] - (tb.min[0] + tb.max[0]) / 2, C[1] - (tb.min[1] + tb.max[1]) / 2, -tb.min[2]);
  const downward = (pos: Float32Array) => {
    const v = new Uint8Array(pos.length / 9);
    for (let t = 0; t < v.length; t++) {
      const o = t * 9;
      const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1];
      const nz = ax * by - ay * bx;
      const zmin = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]);
      v[t] = nz < 0 && zmin > tb.min[2] + 0.5 ? 1 : 0;
    }
    return v;
  };
  const teeObj = (extra: Partial<SliceObject> = {}) => obj("tee", tee.positions, teeM, extra);
  const supportE = (r: Awaited<ReturnType<typeof slice>>) => sumE(r.segs, (s) => /support/i.test(s.type));

  await check("support painting: enforce, with supports only where enforced", async () => {
    const manual = { supportEnabled: true, supportPlacement: "enforcers" as const };
    const none = await slice([teeObj()], manual);
    const painted = await slice([teeObj({ paint: { support: downward(tee.positions) } })], manual);
    return [supportE(none) === 0 && supportE(painted) > 0, `support E: unpainted ${supportE(none).toFixed(1)}, enforced ${supportE(painted).toFixed(1)}`];
  });

  await check("support painting: block removes auto supports", async () => {
    const auto = await slice([teeObj()], { supportEnabled: true });
    const block = downward(tee.positions).map((x) => (x ? 2 : 0));
    const blocked = await slice([teeObj({ paint: { support: block } })], { supportEnabled: true });
    return [supportE(auto) > 0 && supportE(blocked) < supportE(auto) * 0.1, `support E: automatic ${supportE(auto).toFixed(1)}, blocked ${supportE(blocked).toFixed(1)}`];
  });

  await check("seam painting moves the seam", async () => {
    const cyl = cylinder(10, 10, 96);
    const strip = (angle: number) => {
      const v = new Uint8Array(cyl.length / 9);
      for (let t = 0; t < v.length; t++) {
        const o = t * 9;
        const cx = (cyl[o] + cyl[o + 3] + cyl[o + 6]) / 3, cy = (cyl[o + 1] + cyl[o + 4] + cyl[o + 7]) / 3;
        const a = Math.atan2(cy, cx), r = Math.hypot(cx, cy);
        v[t] = r > 9 && Math.abs(Math.atan2(Math.sin(a - angle), Math.cos(a - angle))) < 0.15 ? 1 : 0;
      }
      return v;
    };
    const seamAngles = (r: Awaited<ReturnType<typeof slice>>) => r.segs.filter((s) => s.first && /outer wall/i.test(s.type) && s.z > 1).map((s) => Math.atan2(s.y0 - C[1], s.x0 - C[0]));
    const near = (as: number[], target: number) => as.filter((a) => Math.abs(Math.atan2(Math.sin(a - target), Math.cos(a - target))) < 0.35).length / Math.max(1, as.length);
    const out: string[] = [];
    let ok = true;
    for (const target of [Math.PI / 2, -Math.PI / 2]) {
      const r = await slice([obj("cyl", cyl, at(C[0], C[1], 5), { paint: { seam: strip(target) } })]);
      const f = near(seamAngles(r), target);
      out.push(`${Math.round((target * 180) / Math.PI)}°: ${(f * 100).toFixed(0)}% of layers`);
      ok &&= f > 0.8;
    }
    return [ok, `seams on the painted strip — ${out.join(", ")}`];
  });

  await check("several parts form one printed object", async () => {
    const part = obj("part", box(10, 10, 20), at(C[0] + 15, C[1], 10), { role: "part", parentId: "cube" });
    const r = await slice([cube, part]);
    const xs = r.segs.filter((s) => s.z > 5 && /wall/i.test(s.type)).map((s) => s.x1);
    return [Math.max(...xs) > C[0] + 19 && Math.min(...xs) < C[0] - 9, `walls span x ${Math.min(...xs).toFixed(1)}–${Math.max(...xs).toFixed(1)} mm`];
  });

  // ---- refusals: straight to the engine, bypassing the app's own checks ----
  const engine = await artifact.createEngine({ runtime: { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} } }) as unknown as { createSession(): Promise<{ applyProfile(f: string, d: Uint8Array): Promise<void>; setObjects(b: Uint8Array, m: unknown): Promise<void>; slice(r: unknown): Promise<unknown>; dispose(): Promise<void> }> };
  const refused = async (name: string, mutate: (m: Record<string, unknown>) => void, expect: RegExp) => check(`refuses ${name}`, async () => {
    const s = await engine.createSession();
    try {
      for (const f of await host.fragments(req([cube]))) await s.applyProfile(f.format, new TextEncoder().encode(JSON.stringify(f.data)));
      const { blob, manifest } = orcaProject([cube], { settings: base, printer });
      mutate(manifest as unknown as Record<string, unknown>);
      await s.setObjects(blob, manifest);
      await s.slice({ schemaVersion: "0.7.0", plateSelection: "all", includeGcode: true, includeStatistics: true });
      return [false, "accepted"];
    } catch (e) {
      const m = (e as Error).message;
      return [expect.test(m), m];
    } finally {
      await s.dispose().catch(() => {});
    }
  });
  const o0 = (m: Record<string, unknown>) => (m.objects as Record<string, unknown>[])[0];
  await refused("a machine setting on an object", (m) => { o0(m).config = { nozzle_temperature: "250" }; }, /can't be set at this scope/);
  await refused("overlapping height ranges", (m) => { o0(m).layerRanges = [{ min: 0, max: 10, config: {} }, { min: 5, max: 15, config: {} }]; }, /overlap/);
  await refused("a layer profile that stops short", (m) => { o0(m).layerHeightProfile = [0, base.firstLayerHeight, 10, 0.2]; }, /layer height profile .* can't be used/);
  await refused("an unknown volume role", (m) => { (m.modifierVolumes as unknown[]).push({ id: "v", meshId: "mesh-0", role: "paint-bucket", objectId: "object-0", plateId: "plate-0", transform: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }); }, /modifierVolume.role/);

  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

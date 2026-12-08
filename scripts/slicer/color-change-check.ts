/**
 * v2.7.1 colour changes by height through the app's own slicing path (OrcaHost → engine → G-code
 * → validator → per-colour use), on the reviewed SV06 profile (manual M600 changes).
 *
 *   npx tsx scripts/slicer/color-change-check.ts
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Matrix4 } from "three";
import { box } from "../../src/lib/mesh/primitives";
import { SLICING_CONTRACT_VERSION, validateSliceRequest, type SliceObject, type SliceRequest } from "../../src/lib/slicing/contract";
import { OrcaHost, type OsArtifact, type ProfileBundle } from "../../src/lib/slicing/engines/orcawasm/host";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { validateGeneratedGcode } from "../../src/lib/slicing/gcode-validate";
import { filamentSegments, materialCapability } from "../../src/lib/slicing/multi-material";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "../../src/lib/slicing/settings/presets";
import { file as catalogFile, printerFor } from "../profiles/harness";
import type { ImportResult } from "../profiles/import";
import { displayNames } from "../profiles/lib/naming";

const dir = join(process.cwd(), "public", ORCAWASM.basePath);
const obj = (id: string, p: Float32Array, x: number, y: number, z: number): SliceObject => ({ id, name: id, assetId: `${id}-a`, positions: p, triangleCount: p.length / 9, sourceSha256: id, matrix: new Matrix4().makeTranslation(x, y, z).toArray() });

async function main() {
  const js = join(dir, "slicer-mt.js"), wasm = readFileSync(join(dir, "slicer-mt.wasm"));
  const profiles = JSON.parse(readFileSync(join(dir, "profiles.json"), "utf8")) as ProfileBundle;
  const artifact = (createRequire(import.meta.url)(js) as { OneSlicerEngine: OsArtifact }).OneSlicerEngine;
  const host = await OrcaHost.create(artifact, { wasmBinary: wasm, mainScriptUrlOrBlob: js, printErr: () => {} }, profiles, "node");
  const printer = SV06_SLICING as SlicingPrinterProfile;
  const settings = defaultSettings("PLA");
  let failed = 0;
  const check = (name: string, ok: boolean, detail: string) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`); };
  check("SV06 is a manual-change printer", materialCapability(printer).mode === "manual", materialCapability(printer).summary);

  const zs = [5.04, 12.04];
  const req: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer, settings, objects: [obj("a", box(20, 20, 20), 110, 110, 10)], colors: { start: "#e5484d", changes: [{ z: zs[0], color: "#2f80ed" }, { z: zs[1], color: "#22a55e" }] } };
  const issues = validateSliceRequest(req, host.capabilities(), { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  check("request accepted", !issues.length, issues.map((i) => i.message).join("; ") || "no issues");
  const r = await host.slice(req);
  const g = new TextDecoder().decode(r.gcode);
  const v = validateGeneratedGcode(g, printer, settings, undefined, { zs });
  const tc = v.checks.find((c) => c.id === "tool-changes")!;
  check("validator: pauses exactly at the planned layers", tc.status === "pass", tc.detail);
  check("no other validator failure", !v.checks.some((c) => c.status === "fail"), v.checks.filter((c) => c.status === "fail").map((c) => c.detail).join("; ") || "none");
  const seg = filamentSegments(g, "M600");
  check("three colours, no T commands", seg.segments.length === 3 && seg.tLines === 0 && seg.pauses === 2, seg.segments.map((s) => `from ${s.fromZ} mm: ${s.lengthMm.toFixed(0)} mm`).join("; "));
  const total = seg.segments.reduce((a, s) => a + s.lengthMm, 0);
  check("per-colour use adds up to the engine's total (±1%)", Math.abs(total - (r.engineReported.filamentLengthMm ?? 0)) / total < 0.01, `${total.toFixed(0)} mm parsed, ${r.engineReported.filamentLengthMm?.toFixed(0)} mm reported`);

  // The plan must match the output: the same G-code against another plan fails.
  const wrong = validateGeneratedGcode(g, printer, settings, undefined, { zs: [5.04] }).checks.find((c) => c.id === "tool-changes")!;
  check("a pause that wasn't planned fails", wrong.status === "fail", wrong.detail);
  // A printer without a manual change: refused before slicing.
  const none = validateSliceRequest({ ...req, printer: { ...printer, filamentChange: undefined } }, host.capabilities(), { crossOriginIsolated: true }).filter((i) => i.severity === "error");
  check("printer without a filament-change command refused", none.some((i) => i.code === "color_changes"), none.map((i) => i.message).join("; "));
  // Catalog printers: the change command comes from each printer's own profile.
  h2: {
    const imp = JSON.parse(readFileSync("profiles/catalog/import.json", "utf8")) as ImportResult;
    const names = displayNames(imp.variants);
    host.useCatalog(async (s) => catalogFile(s));
    // Qualified (experimental) printers only: two whose change command is Klipper PAUSE, two M600.
    for (const id of ["creality-ender-3-v3-0.4-nozzle", "e3ng-v1.2s-0.4-nozzle", "creality-cr-10-se-0.4-nozzle", "prusa-mk4-0.4-nozzle"]) {
      const v = imp.variants.find((x) => x.id === id);
      if (!v?.candidate) { check(`${id} in the catalog`, false, "not a candidate"); continue; }
      const { printer: p, base } = printerFor(imp, v, "PLA", names);
      const cap = materialCapability(p);
      const cz = [base.firstLayerHeight + base.layerHeight * 30];
      const rq: SliceRequest = { contractVersion: SLICING_CONTRACT_VERSION, printer: p, settings: base, objects: [obj("a", box(20, 20, 20), (p.bedMin?.[0] ?? 0) + p.bedX / 2, (p.bedMin?.[1] ?? 0) + p.bedY / 2, 10)], colors: { start: "#e5484d", changes: [{ z: +cz[0].toFixed(2), color: "#2f80ed" }] } };
      const errs = validateSliceRequest(rq, host.capabilities(), { crossOriginIsolated: true }).filter((i) => i.severity === "error");
      if (errs.length) { check(`${p.name}: request`, false, errs.map((e) => e.message).join("; ")); continue; }
      const out = new TextDecoder().decode((await host.slice(rq)).gcode);
      const val = validateGeneratedGcode(out, p, base, undefined, { zs: rq.colors!.changes.map((c) => c.z) });
      const t = val.checks.find((c) => c.id === "tool-changes")!;
      const fails = val.checks.filter((c) => c.status === "fail");
      check(`${p.name} (${p.flavor}, ${cap.command}): one change at its layer, every check passes`, cap.mode === "manual" && t.status === "pass" && !fails.length, fails.map((f) => f.detail).join("; ") || t.detail);
    }
  }
  // Without colour changes nothing changes: the ordinary path.
  const plain = await host.slice({ ...req, colors: undefined });
  const pg = new TextDecoder().decode(plain.gcode);
  check("ordinary slice: no pause, no extra filaments", !/^M600/m.test(pg) && !/MANUAL_TOOL_CHANGE T1/.test(pg), "no M600");
  await host.dispose();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

/**
 * v2.1 support control on the real engine: enforcer and blocker volumes change where supports
 * are generated (through Spoolroom's own request path), volumes are never printed, and the tree
 * and normal support settings change the support toolpaths.
 */
import { describe, expect, it } from "vitest";
import { analyzeMesh } from "@/lib/mesh/analysis";
import { box } from "@/lib/mesh/primitives";
import { sliceObjectFrom, type SliceObject } from "@/lib/slicing/contract";
import type { MeshAsset } from "@/lib/mesh/types";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { ENGINE_PRESENT, engineHost, model, onPlate, request } from "./engine";
import { analyzeText } from "@/lib/gcode/analyzer";

const supportE = (text: string) => {
  let role = "", e = 0;
  for (const l of text.split("\n")) {
    if (l.startsWith(";TYPE:")) role = l.slice(6);
    const m = /^G1 .*E([-\d.]+)/.exec(l);
    if (m && Number(m[1]) > 0 && role.startsWith("Support")) e += Number(m[1]);
  }
  return e;
};
/** A 30 × 30 × 40 mm box volume at (x, y, z) on the plate. */
const volume = (role: "support-enforcer" | "support-blocker", at: [number, number, number], parentId = "o1"): SliceObject => {
  const positions = box(30, 30, 40);
  const { analysis, hull } = analyzeMesh(positions);
  const asset = { id: `vol-${role}`, positions, hull, analysis, sha256: "volume" } as unknown as MeshAsset;
  return { ...sliceObjectFrom(asset, { position: at, rotationDeg: [0, 0, 0], scale: [1, 1, 1] }, `v-${role}`, role), role, parentId };
};
async function run(objects: SliceObject[], over: Partial<PrintSettings>) {
  const h = await engineHost();
  const r = await h.slice(request(objects, { supportEnabled: true, ...over }));
  const text = new TextDecoder().decode(r.gcode);
  return { text, support: supportE(text), analysis: analyzeText(text) };
}

describe.skipIf(!ENGINE_PRESENT)("OrcaWasm: support volumes and support settings", () => {
  const tee = () => onPlate(model("tee_overhang.stl"), 110, 110);
  // The tee's arms reach ±25 mm in X at the top; a volume over the +X arm covers half its overhang.
  it("an enforcer limits supports to where it is; a blocker removes them there; neither is printed", async () => {
    const all = await run([tee()], {});
    const onlyEnforced = await run([tee(), volume("support-enforcer", [125, 110, 20])], { supportPlacement: "enforcers" });
    const noneEnforced = await run([tee()], { supportPlacement: "enforcers" });
    const blocked = await run([tee(), volume("support-blocker", [125, 110, 20])], {});
    expect(all.support).toBeGreaterThan(100);
    expect(noneEnforced.support).toBe(0);
    expect(onlyEnforced.support).toBeGreaterThan(all.support * 0.3);
    expect(onlyEnforced.support).toBeLessThan(all.support * 0.7);
    expect(blocked.support).toBeLessThan(all.support * 0.7);
    // A volume is never printed: with supports off, the G-code is the object alone.
    const plain = await run([tee()], { supportEnabled: false });
    const withVol = await run([tee(), volume("support-enforcer", [140, 140, 20])], { supportEnabled: false });
    expect(withVol.analysis.filamentLengthMm).toBeCloseTo(plain.analysis.filamentLengthMm!, 1);
    expect(withVol.analysis.dimensionsMm).toEqual(plain.analysis.dimensionsMm);
  });

  it("tree and normal support settings change the support toolpaths", async () => {
    const base = await run([tee()], {});
    const snug = await run([tee()], { normalSupportStyle: "snug" });
    const expanded = await run([tee()], { supportExpansion: 2 });
    expect(snug.support).toBeLessThan(base.support * 0.9);
    expect(expanded.support).toBeGreaterThan(base.support * 1.05);
    const tree = await run([tee()], { supportType: "tree" });
    const thick = await run([tee()], { supportType: "tree", treeSupportStyle: "organic", treeBranchDiameter: 8, treeDiameterGrowth: 10 });
    expect(tree.support).toBeGreaterThan(0);
    expect(thick.support).not.toBeCloseTo(tree.support, 0);
  });
});

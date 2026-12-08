import { describe, expect, it } from "vitest";
import { INTENTS, planIntent } from "./intent";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";

const p = SV06_SLICING as SlicingPrinterProfile;
const intent = (id: string) => INTENTS.find((i) => i.id === id)!;

describe("Print intent", () => {
  it("is deterministic, stays within the printer's limits and lists what changes and what doesn't", () => {
    const s = defaultSettings("PLA");
    const a = planIntent(intent("decorative"), s, p, ORCA_SETTINGS_SUPPORT);
    const b = planIntent(intent("decorative"), s, p, ORCA_SETTINGS_SUPPORT);
    expect(a.changes).toEqual(b.changes);
    expect(a.next.layerHeight).toBeGreaterThanOrEqual(p.layerHeight.min);
    expect(a.next.layerHeight).toBeLessThanOrEqual(p.layerHeight.max);
    expect(a.changes.every((c) => c.why.length > 0)).toBe(true);
    expect(a.unchanged.map((u) => u.id)).toContain("materialType");
    expect(a.issues.filter((i) => i.severity === "error")).toEqual([]);
    for (const i of INTENTS) {
      const pl = planIntent(i, s, p, ORCA_SETTINGS_SUPPORT);
      if (!pl.unavailable) expect(pl.issues.filter((x) => x.severity === "error"), i.id).toEqual([]);
    }
  });
  it("never forces what a printer doesn't have, and leaves settings already at the goal alone", () => {
    const noTpu = { ...p, materials: p.materials.filter((m) => m !== "TPU") };
    expect(planIntent(intent("flexible"), defaultSettings("PLA"), noTpu, ORCA_SETTINGS_SUPPORT).unavailable).toMatch(/TPU/);
    const s = { ...defaultSettings("PLA"), wallLoops: 6, infillDensity: 40 };
    const f = planIntent(intent("functional"), s, p, ORCA_SETTINGS_SUPPORT);
    expect(f.changes.find((c) => c.id === "wallLoops")).toBeUndefined();
    expect(f.next.wallLoops).toBe(6);
  });
});

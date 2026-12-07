import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeChain, type Config } from "@/lib/printers/registry/derive";
import type { CatalogIndex, CatalogVariantDetail, PresetNames } from "@/lib/printers/registry/types";
import { CATALOG_PIN } from "@/lib/printers/registry/pinned";
import { importProfile, profileFromCatalog, type ImportDeps } from "./orca-import";
import { applyFields, checkProfile, fieldsOf, profileAsCatalog } from "./profile";
import { cleanProfile, exportProfile } from "./store";

// The real pinned catalog, read from disk.
const file = (sha: string) => JSON.parse(readFileSync(`public/profiles/orca-2.4.2/f/${sha}.json`, "utf8"));
const index = file(CATALOG_PIN.sha256) as CatalogIndex;
const deps: ImportDeps = {
  index: async () => index,
  names: async () => file(index.presets!) as PresetNames,
  chain: async (shas) => mergeChain(shas.map((s) => file(s) as Config)),
  detail: async (sha) => file(sha) as CatalogVariantDetail,
  file: async (sha) => file(sha),
};
const fixture = (n: string) => ({ name: n, bytes: new Uint8Array(readFileSync(`tests/fixtures/orca/${n}`)) });

describe("OrcaSlicer import", () => {
  it("resolves inheritance against the pinned catalog, strips scripts and network upload, reports unsupported materials", async () => {
    const r = await importProfile([fixture("my-ender.json"), fixture("my-pla.json"), fixture("my-pva.json")], deps);
    expect(r.issues).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(r.usable).toBe(true);
    const p = r.profile!;
    expect(p.machine.printable_height).toBe("240");
    expect(p.machine.retraction_length).toEqual(["0.9"]);
    expect(p.machine.printable_area).toBeDefined(); // inherited from the catalog
    expect(p.machine.post_process).toBeUndefined();
    expect(p.machine.print_host).toBeUndefined();
    expect(r.unsupported.join("\n")).toMatch(/post_process, print_host removed/);
    expect(r.unsupported.join("\n")).toMatch(/My PVA.*PVA/);
    const pla = p.filaments.find((f) => f.material === "PLA")!;
    expect(pla.name).toBe("My PLA");
    expect(pla.config.nozzle_temperature).toEqual(["215"]);
    // Print profile and other materials come from the catalog printer it's built on.
    expect(r.imported.join("\n")).toMatch(/from the catalog/);
    expect(p.filaments.map((f) => f.material)).toContain("PETG");
    expect(p.source).toMatchObject({ kind: "imported", vendor: "Creality" });
    const cat = profileAsCatalog(p)!;
    expect(cat.entry.status).toBe("experimental");
    expect(cat.detail.bed).toEqual({ x0: 0, y0: 0, x1: 220, y1: 220 });
    expect(cat.detail.maxZ).toBe(240);
  });

  it("reports a parent that doesn't exist and refuses non-presets", async () => {
    const bad = { name: "x.json", bytes: new TextEncoder().encode(JSON.stringify({ type: "machine", name: "Mystery", inherits: "No Such Printer" })) };
    const r = await importProfile([bad], deps);
    expect(r.usable).toBe(false);
    expect(r.missing.join()).toMatch(/No Such Printer/);
    const junk = await importProfile([{ name: "a.json", bytes: new TextEncoder().encode("{not json") }], deps);
    expect(junk.profile).toBeNull();
    expect(junk.issues.join()).toMatch(/isn't valid JSON/);
  });

  it("round-trips a Spoolroom export, re-checked on import with a new id", async () => {
    const p = await profileFromCatalog("creality-ender-3-v3-se-0.4-nozzle", deps);
    const back = await importProfile([{ name: "p.json", bytes: new TextEncoder().encode(exportProfile(p)) }], deps);
    expect(back.usable).toBe(true);
    expect(back.profile!.id).not.toBe(p.id);
    expect(back.profile!.machine).toEqual(p.machine);
    expect(cleanProfile({ ...p, v: 2 })).toBeNull();
  });
});

describe("custom profile checks", () => {
  it("blocks unsafe templates, temperatures above limits and oversized layers; accepts centre-origin beds (v2.7)", async () => {
    const base = await profileFromCatalog("creality-ender-3-v3-se-0.4-nozzle", deps);
    expect(checkProfile(base).errors).toEqual([]);
    const f = fieldsOf(base);
    const edit = (n: Partial<typeof f>) => checkProfile(applyFields(base, f, { ...f, ...n })).errors.join("\n");
    expect(edit({ startGcode: "G28\nM500" })).toMatch(/M500/);
    // v2.7: the engine places objects on centre-origin and offset beds (model contract 2).
    expect(edit({ originX: -110 })).toBe("");
    expect(edit({ nozzle: 0.2 })).toMatch(/80 %/);
    expect(edit({ width: 5 })).toMatch(/20–2000/);
    expect(checkProfile({ ...base, limits: { nozzleC: 190 } }).errors.join()).toMatch(/above the 190 °C limit/);
    const hot = { ...base, filaments: base.filaments.map((x) => ({ ...x, config: { ...x.config, nozzle_temperature: ["320"] } })) };
    expect(checkProfile(hot).errors.join()).toMatch(/above the 300 °C limit/);
  });
});

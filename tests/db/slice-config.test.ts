/**
 * Phase 2D: print settings stored with prints made from Spoolroom-generated G-code
 * (migration 20261204000100_slice_config.sql). Settings only; strictly validated; optional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSliceConfig, parseSliceConfig } from "@/lib/slicing/slice-config";
import { defaultSettings } from "@/lib/slicing/settings/presets";
import { TestDb, expectError, submitPrint } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

const engine = { id: "orcawasm", name: "OrcaSlicer (OrcaWasm)", version: "2.4.2", build: "wasm-v2.4.2-patch29-multithreaded", license: "AGPL-3.0", source: "" };

describe("print settings stored with a print", () => {
  it("stores valid settings with the artifact, reads them back identically, and keeps the first record per file", async () => {
    const h = await db.household("Slice", ["B"]);
    const spool = await db.spool(h.householdId, h.owner);
    const { config, hash } = buildSliceConfig({ ...defaultSettings("PETG", "fine"), infillDensity: 30 }, "fine", engine, "sovol-sv06");
    const content = "; sliced in spoolroom";
    const job = await submitPrint(db, h.members.B, h.householdId, spool, { content, artifact: { slice_config: config, slice_config_hash: hash } });
    const [row] = await db.sql<{ slice_config: unknown; slice_config_hash: string }>(`select slice_config, slice_config_hash from public.print_artifacts where id = $1`, [job.artifact_id]);
    expect(row.slice_config_hash).toBe(hash);
    const parsed = parseSliceConfig(row.slice_config);
    expect(parsed?.settings.infillDensity).toBe(30);
    expect(parsed?.settings.materialType).toBe("PETG");
    expect(parsed?.config.quality).toBe("fine");
    // Same file registered again with different settings: the first record stays.
    const other = buildSliceConfig(defaultSettings(), "standard", engine, "sovol-sv06");
    const again = await submitPrint(db, h.members.B, h.householdId, spool, { content, artifact: { slice_config: other.config, slice_config_hash: other.hash } });
    expect(again.artifact_id).toBe(job.artifact_id);
    const [row2] = await db.sql<{ slice_config_hash: string }>(`select slice_config_hash from public.print_artifacts where id = $1`, [job.artifact_id]);
    expect(row2.slice_config_hash).toBe(hash);
    await db.assertInvariants(spool);
  });

  it("is optional, and rejects malformed, oversized or unhashed records without writing anything", async () => {
    const h = await db.household("SliceBad", ["B"]);
    const spool = await db.spool(h.householdId, h.owner);
    await submitPrint(db, h.members.B, h.householdId, spool, {}); // no settings: fine
    const { config, hash } = buildSliceConfig(defaultSettings(), "standard", engine, "sovol-sv06");
    const before = await db.sql(`select id from public.print_artifacts where household_id = $1`, [h.householdId]);
    await expectError(submitPrint(db, h.members.B, h.householdId, spool, { artifact: { slice_config: { ...config, schema: "other" }, slice_config_hash: hash } }), "slice_config.schema");
    await expectError(submitPrint(db, h.members.B, h.householdId, spool, { artifact: { slice_config: { ...config, model: "geometry" }, slice_config_hash: hash } }), "unknown field slice_config.model");
    await expectError(submitPrint(db, h.members.B, h.householdId, spool, { artifact: { slice_config: config, slice_config_hash: "abc" } }), "64 hexadecimal");
    await expectError(submitPrint(db, h.members.B, h.householdId, spool, { artifact: { slice_config: { ...config, settings: { blob: "x".repeat(20_000) } }, slice_config_hash: hash } }), "too large");
    await expectError(submitPrint(db, h.members.B, h.householdId, spool, { artifact: { slice_config: { ...config, settings: "nope" }, slice_config_hash: hash } }), "settings object");
    expect(await db.sql(`select id from public.print_artifacts where household_id = $1`, [h.householdId])).toHaveLength(before.length);
  });

  it("reading back refuses records that don't validate", () => {
    const { config } = buildSliceConfig(defaultSettings(), "standard", engine, "sovol-sv06");
    expect(parseSliceConfig({ ...config, version: 99 })).toBeNull();
    expect(parseSliceConfig({ ...config, settings: { ...config.settings, infillDensity: 500 } })).toBeNull();
    expect(parseSliceConfig({ ...config, settings: { ...config.settings, infillPattern: "evil" } })).toBeNull();
    expect(parseSliceConfig(null)).toBeNull();
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, analysisPayload, expectError, g, sha256, submitPrint } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

async function setup() {
  const h = await db.household("A", ["B"]);
  const spool = await db.spool(h.householdId, h.owner);
  return { ...h, spool };
}

describe("metadata-only submission: validation", () => {
  it("rejects unknown fields, wrong types and out-of-range values", async () => {
    const { householdId, members, spool } = await setup();
    const bad: [Record<string, unknown>, string | RegExp][] = [
      [{ estimated_mass_mg: 1 }, "unknown field analysis.estimated_mass_mg"],
      [{ filament_length_mm: "4157" }, "filament_length_mm must be a number"],
      [{ filament_length_mm: -5 }, "filament_length_mm must be between"],
      [{ reported_density_g_cm3: 7.9 }, "reported_density_g_cm3 must be between"],
      [{ reported_diameter_mm: 9 }, "reported_diameter_mm must be between"],
      [{ layer_height_mm: 0 }, "layer_height_mm must be between"],
      [{ nozzle_temp_c: 900 }, "nozzle_temp_c must be between"],
      [{ reported_mass_g: 25000 }, "reported_mass_g must be between"],
      [{ parser_version: "evil/9" }, "parser_version"],
      [{ method: "trust_me" }, "unsupported value"],
      [{ reported_mass_g: null }, "metadata_mass needs reported_mass_g"],
      [{ method: "metadata_length", length_source: "extrusion", reported_mass_g: null }, "needs a slicer filament length"],
      [{ warnings: Array.from({ length: 51 }, () => ({ code: "x", severity: "info", message: "y" })) }, "at most 50"],
      [{ requires_review: "no" }, "true or false"],
      [{ dimensions_mm: { x: 10, y: 10, z: 10, units: "inch" } }, "unknown field dimensions_mm.units"],
    ];
    for (const [analysis, err] of bad) {
      await expectError(submitPrint(db, members.B, householdId, spool, { analysis }), err);
    }
    await expectError(submitPrint(db, members.B, householdId, spool, { artifact: { sha256: "abc" } }), "64 hexadecimal");
    await expectError(submitPrint(db, members.B, householdId, spool, { artifact: { format: "stl" } }), "unsupported value");
    await expectError(submitPrint(db, members.B, householdId, spool, { job: { estimate_mg: 1 } }), "unknown field job.estimate_mg");
    await expectError(submitPrint(db, members.B, householdId, spool, { job: { manual_weight_g: -1 } }), "manual_weight_g must be between");
    // Nothing was written by any rejected submission.
    expect(await db.sql(`select 1 from public.print_artifacts where household_id = $1`, [householdId])).toHaveLength(0);
    await db.assertInvariants(spool);
  });

  it("sanitises text and only accepts safe, small raster thumbnails", async () => {
    const { householdId, members, spool } = await setup();
    const job = await submitPrint(db, members.B, householdId, spool, {
      analysis: { slicer_name: "Cura\u0007 5.7" },
      job: { name: "Hook\u001b[31m", description: "  Printed for the hallway  " },
    });
    expect(job.name).toBe("Hook[31m");
    expect(job.description).toBe("Printed for the hallway");
    const [an] = await db.sql<{ slicer_name: string }>(`select slicer_name from public.print_analysis where id = $1`, [job.analysis_id]);
    expect(an.slicer_name).toBe("Cura 5.7");

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]).toString("base64");
    const ok = await submitPrint(db, members.B, householdId, spool, { artifact: { thumbnail: { mime: "image/png", base64: png } } });
    const [art] = await db.sql<{ thumbnail_mime: string }>(`select thumbnail_mime from public.print_artifacts where id = $1`, [ok.artifact_id]);
    expect(art.thumbnail_mime).toBe("image/png");
    const svg = Buffer.from('<svg onload="alert(1)"/>').toString("base64");
    await expectError(submitPrint(db, members.B, householdId, spool, { artifact: { thumbnail: { mime: "image/svg+xml", base64: svg } } }), "unsupported value");
    await expectError(submitPrint(db, members.B, householdId, spool, { artifact: { thumbnail: { mime: "image/png", base64: svg } } }), "PNG, JPEG or WebP");
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(30_000)]).toString("base64");
    await expectError(submitPrint(db, members.B, householdId, spool, { artifact: { thumbnail: { mime: "image/png", base64: big } } }), /32768|under 24 KB/);
  });
});

describe("backend recalculation", () => {
  it("computes mass from submitted length/volume and the spool's real diameter and density", async () => {
    const { householdId, owner, members } = await setup();
    const petg = await db.spool(householdId, owner, { name: "PETG", material_name: "PETG", density_g_cm3: 1.27 });
    const thick = await db.spool(householdId, owner, { name: "2.85", diameter_mm: 2.85, density_g_cm3: 1.24 });
    const len = { method: "extrusion", length_source: "extrusion", reported_mass_g: null, filament_length_mm: 1000 };
    const a = await submitPrint(db, members.B, householdId, petg, { analysis: len });
    expect(a.estimate_mg).toBe(Math.round(3.14159265358979 * 0.875 ** 2 * 1000 * 1.27));
    const b = await submitPrint(db, members.B, householdId, thick, { analysis: len });
    expect(b.estimate_mg).toBe(Math.round(3.14159265358979 * 1.425 ** 2 * 1000 * 1.24));
    const vol = await submitPrint(db, members.B, householdId, petg, { analysis: { method: "metadata_volume", reported_mass_g: null, filament_length_mm: null, length_source: null, filament_volume_mm3: 10000 } });
    expect(vol.estimate_mg).toBe(12700);
    // A browser can't make a print cheaper by lying about the slicer weight: it is
    // ignored when it disagrees with the submitted length × the spool's density.
    const lie = await submitPrint(db, members.B, householdId, petg, { analysis: { reported_mass_g: 1 } });
    expect(lie.estimate_mg).toBe(Math.round(3.14159265358979 * 0.875 ** 2 * 4157.4 * 1.27));
    expect(lie.estimate_flags).toEqual(["slicer_mass_mismatch"]);
  });
});

describe("identity, idempotency, sources and repeats", () => {
  it("identical files share one artifact but every print is its own job and reservation", async () => {
    const { householdId, members, spool } = await setup();
    const one = await submitPrint(db, members.B, householdId, spool, { content: "same-bytes" });
    const two = await submitPrint(db, members.B, householdId, spool, { content: "same-bytes" });
    const other = await submitPrint(db, members.B, householdId, spool, { content: "different-bytes" });
    expect(two.artifact_id).toBe(one.artifact_id);
    expect(two.id).not.toBe(one.id);
    expect(other.artifact_id).not.toBe(one.artifact_id);
    expect((await db.quotas(spool))[members.B].reserved_mg).toBe(3 * 12400);
    const [{ n }] = await db.sql<{ n: number }>(`select count(*)::int as n from public.print_analysis where household_id = $1`, [householdId]);
    expect(n).toBe(2);
    await db.assertInvariants(spool);
  });

  it("retries with the same idempotency key create one print and one reservation", async () => {
    const { householdId, members, spool } = await setup();
    const key = `submit-${randomUUID()}`;
    const results = await Promise.all([1, 2, 3].map(() => submitPrint(db, members.B, householdId, spool, { content: "retry", key })));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect((await db.quotas(spool))[members.B].reserved_mg).toBe(12400);
  });

  it("identifies the source platform and rejects unsafe URLs", async () => {
    const { householdId, members, spool } = await setup();
    const cases: [string, string][] = [
      ["https://www.printables.com/model/3161-3d-benchy", "printables"],
      ["https://www.thingiverse.com/thing:763622", "thingiverse"],
      ["https://makerworld.com/en/models/12345", "makerworld"],
      ["https://thangs.com/designer/x/3d-model/y", "thangs"],
      ["https://cults3d.com/en/3d-model/home/hook", "cults3d"],
      ["https://www.myminifactory.com/object/3d-print-x", "myminifactory"],
      ["https://example.org/my-design", "other"],
    ];
    for (const [url, platform] of cases) {
      const job = await submitPrint(db, members.B, householdId, spool, { job: { source_url: url, status: "draft" } });
      expect(job).toMatchObject({ source_url: url, source_platform: platform });
    }
    const none = await submitPrint(db, members.B, householdId, spool, { job: { status: "draft" } });
    expect(none.source_url).toBeNull();
    for (const bad of ["javascript:alert(1)", "ftp://x.org/a", "https://user:pw@printables.com/x", "printables.com/model/1", `https://x.org/${"a".repeat(2100)}`]) {
      await expectError(submitPrint(db, members.B, householdId, spool, { job: { source_url: bad } }), /source URL/);
    }
  });

  it("repeats with previous settings, recalculating for a different spool", async () => {
    const { householdId, owner, members, spool } = await setup();
    const first = await submitPrint(db, members.B, householdId, spool, {
      analysis: { method: "metadata_length", reported_mass_g: null },
      job: { status: "completed", source_url: "https://www.printables.com/model/1", description: "Hallway hook" },
    });
    const petg = await db.spool(householdId, owner, { name: "PETG", density_g_cm3: 1.27 });
    const again = await db.rpc<{ id: string; repeat_of: string; estimate_mg: number; source_platform: string; description: string; artifact_id: string; status: string }>(
      members.B, "repeat_print_job", { p_job: first.id, p_status: "queued", p_spool: petg },
    );
    expect(again).toMatchObject({ repeat_of: first.id, source_platform: "printables", description: "Hallway hook", artifact_id: first.artifact_id, status: "queued" });
    expect(again.estimate_mg).toBe(Math.round(3.14159265358979 * 0.875 ** 2 * 4157.4 * 1.27));
    expect(again.estimate_mg).not.toBe(first.estimate_mg);

    const manual = await submitPrint(db, members.B, householdId, spool, { analysis: null, artifact: {}, job: { manual_weight_g: 7, status: "completed", actual_weight_g: 8 } });
    const manualAgain = await db.rpc<{ estimate_mg: number; estimate_method: string }>(members.B, "repeat_print_job", { p_job: manual.id });
    expect(manualAgain).toMatchObject({ estimate_mg: g(8), estimate_method: "manual" });
    await db.assertInvariants(spool);
    await db.assertInvariants(petg);
  });

  it("keeps analysis snapshots immutable", async () => {
    const { householdId, members, spool } = await setup();
    const job = await submitPrint(db, members.B, householdId, spool);
    await expectError(db.sql(`update public.print_analysis set reported_mass_mg = 1 where id = $1`, [job.analysis_id]), "immutable");
  });
});

describe("migration from stored files", () => {
  it("converts existing file-based prints without losing history or ledger entries", async () => {
    const adminUrl = process.env.SPOOLROOM_TEST_DATABASE_URL ?? "postgres://postgres@127.0.0.1:54329/postgres";
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const name = `spoolroom_mig_${randomUUID().slice(0, 8)}`;
    await admin.query(`create database ${name}`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
    try {
      const root = new URL("../../", import.meta.url);
      await c.query(readFileSync(new URL("tests/db/supabase-shim.sql", root), "utf8"));
      const files = readdirSync(new URL("supabase/migrations/", root)).filter((f) => f.endsWith(".sql")).sort();
      const target = "20261202000100_metadata_only.sql";
      for (const f of files.filter((f) => f < target)) await c.query(readFileSync(new URL(`supabase/migrations/${f}`, root), "utf8"));

      // Old world: a stored file, its server analysis and a completed print with ledger entries.
      const user = (await c.query(`insert into auth.users (email, raw_user_meta_data) values ('old@example.test', '{"display_name":"Old"}') returning id`)).rows[0].id;
      await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: user })]);
      const hh = (await c.query(`select public.create_household('Old flat') as id`)).rows[0].id;
      const spool = (await c.query(`select (public.create_spool($1, '{"name":"Old PLA","net_weight_g":1000,"density_g_cm3":1.24}') ->> 'spool_id')::uuid as id`, [hh])).rows[0].id;
      const sha = sha256("old file");
      const file = (await c.query(
        `insert into public.print_files (household_id, uploaded_by, storage_path, original_name, safe_name, size_bytes, status, sha256)
         values ($1::uuid, $2, $1::text || '/f/old.gcode', 'Old Benchy.gcode', 'old-benchy.gcode', 1234, 'analyzed', $3) returning id`, [hh, user, sha])).rows[0].id;
      await c.query(`insert into public.print_analysis (file_id, household_id, parser_version, method, confidence, reported_mass_mg, filament_length_mm, length_source)
                     values ($1, $2, 'spoolroom-gcode/1.0.0', 'metadata_mass', 'high', 12400, 4157.4, 'metadata')`, [file, hh]);
      const job = (await c.query(`select (public.create_print_job($1, jsonb_build_object('file_id', $2::uuid, 'spool_id', $3::uuid, 'status', 'completed')) ->> 'id')::uuid as id`, [hh, file, spool])).rows[0].id;
      const ledgerBefore = (await c.query(`select count(*)::int as n, sum(amount_mg)::bigint as s from public.filament_ledger`)).rows[0];

      await c.query(readFileSync(new URL(`supabase/migrations/${target}`, root), "utf8"));
      for (const f of files.filter((f) => f > target)) await c.query(readFileSync(new URL(`supabase/migrations/${f}`, root), "utf8"));

      const after = (await c.query(
        `select j.status, j.settled_mg, j.estimate_origin, a.original_filename, a.content_sha256, an.analysis_origin
         from public.print_jobs j join public.print_artifacts a on a.id = j.artifact_id join public.print_analysis an on an.id = j.analysis_id
         where j.id = $1`, [job])).rows[0];
      expect(after).toMatchObject({ status: "completed", settled_mg: 12400, estimate_origin: "server_analysis", original_filename: "Old Benchy.gcode", content_sha256: sha, analysis_origin: "server" });
      const ledgerAfter = (await c.query(`select count(*)::int as n, sum(amount_mg)::bigint as s from public.filament_ledger`)).rows[0];
      expect(ledgerAfter).toEqual(ledgerBefore);
      expect((await c.query(`select private.verify_spool($1) ->> 'ok' as ok`, [spool])).rows[0].ok).toBe("true");
    } finally {
      await c.end();
      await admin.query(`drop database ${name} with (force)`);
      await admin.end();
    }
  });
});

void analysisPayload;

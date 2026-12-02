import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, submitPrint } from "./helpers";

let db: TestDb;
let h1: Awaited<ReturnType<TestDb["household"]>>;
let h2: Awaited<ReturnType<TestDb["household"]>>;
let spool1: string;
let job1: { id: string };
let artifact1: string;

beforeAll(async () => {
  db = await TestDb.create();
  h1 = await db.household("Ada", ["Ben"]);
  h2 = await db.household("Mallory", ["Trent"]);
  spool1 = await db.spool(h1.householdId, h1.owner);
  job1 = await db.printQueued(h1.householdId, h1.members.Ben, spool1, 20);
  const submitted = await submitPrint(db, h1.members.Ben, h1.householdId, spool1, { content: "secret", job: { status: "draft" } });
  artifact1 = submitted.artifact_id;
});
afterAll(async () => {
  await db.destroy();
});

const tables = [
  "households", "household_members", "household_invitations", "activity_log", "filament_spools", "filament_ledger",
  "spool_balances", "print_jobs", "print_artifacts", "print_analysis", "filament_reservations", "quota_transfers",
  "reconciliation_records", "expenses", "expense_splits", "printers", "allocation_reviews", "member_spool_quotas",
];

describe("household isolation", () => {
  it("members of another household see none of its rows", async () => {
    for (const t of tables) {
      const rows = await db.select<{ household_id?: string }>(h2.owner, `select * from public.${t}`);
      for (const r of rows) expect(r.household_id ?? h2.householdId).not.toBe(h1.householdId);
    }
    const profiles = await db.select<{ id: string }>(h2.owner, `select id from public.profiles`);
    expect(profiles.map((p) => p.id)).not.toContain(h1.owner);
  });

  it("anonymous users see nothing and can call nothing", async () => {
    for (const t of ["households", "filament_spools", "filament_ledger", "print_jobs", "profiles"]) {
      await expectError(db.select(null, `select * from public.${t}`), "permission denied");
    }
    await expectError(db.rpc(null, "create_household", { p_name: "x" }), "permission denied");
    await expectError(db.rpc(null, "get_invitation", { p_token: "x" }), "permission denied");
  });

  it("RPCs reject cross-household targets", async () => {
    const m = h2.owner;
    await expectError(db.rpc(m, "create_spool", { p_household: h1.householdId, p_spool: { name: "x", net_weight_g: 1 } }), "Not a member");
    await expectError(db.rpc(m, "transfer_quota", { p_spool: spool1, p_to: m, p_amount_mg: 1 }), "Not a member");
    await expectError(db.rpc(m, "queue_print_job", { p_job: job1.id }), "Not a member");
    await expectError(db.rpc(m, "cancel_print_job", { p_job: job1.id }), "Not a member");
    await expectError(db.rpc(m, "complete_print_job", { p_job: job1.id }), "Not a member");
    await expectError(db.rpc(m, "preview_allocation", { p_spool: spool1, p_mode: "equal" }), "Not a member");
    await expectError(db.rpc(m, "reconcile_spool", { p_spool: spool1, p_measured_net_g: 1, p_measured_gross_g: null, p_strategy: "proportional" }), "Administrator permission");
    await expectError(submitPrint(db, m, h1.householdId, spool1), "Not a member");
    // Using one's own household with another household's artifact is rejected.
    await expectError(
      db.rpc(m, "create_print_job", { p_household: h2.householdId, p_job: { artifact_id: artifact1, spool_id: spool1, manual_weight_g: 1, status: "draft" } }),
      /not found/,
    );
    await expectError(db.rpc(m, "remove_member", { p_household: h1.householdId, p_user: h1.members.Ben }), "Administrator permission");
    await expectError(db.rpc(m, "verify_spool_ledger", { p_spool: spool1 }), "Not a member");
    // Using one's own household with another household's spool is rejected too.
    await expectError(
      db.rpc(m, "create_print_job", { p_household: h2.householdId, p_job: { spool_id: spool1, manual_weight_g: 1, status: "draft" } }),
      "Spool not found",
    );
    // Transferring quota to an outsider is rejected.
    await expectError(db.rpc(h1.members.Ben, "transfer_quota", { p_spool: spool1, p_to: m, p_amount_mg: 1 }), "not eligible");
  });

  it("no print files are stored anywhere", async () => {
    expect(await db.sql(`select 1 from storage.buckets where id = 'print-files'`)).toHaveLength(0);
    expect(await db.sql(`select 1 from information_schema.tables where table_schema = 'public' and table_name = 'print_files'`)).toHaveLength(0);
    // Clients can't write artifacts or analyses directly; only through submit_print.
    await expectError(db.as(h1.owner, (c) => c.query(`insert into public.print_artifacts (household_id, created_by, original_filename) values ($1, $2, 'x.gcode')`, [h1.householdId, h1.owner])), "permission denied");
    await expectError(db.as(h1.owner, (c) => c.query(`update public.print_analysis set reported_mass_mg = 1`)), "permission denied");
  });
});

describe("authoritative accounting cannot be bypassed", () => {
  it("clients cannot write the ledger or balances directly", async () => {
    const u = h1.owner;
    await expectError(
      db.as(u, (c) => c.query(
        `insert into public.filament_ledger (household_id, spool_id, operation_id, entry_type, from_account, to_account, to_user, amount_mg)
         values ($1, $2, gen_random_uuid(), 'quota_transfer', 'unallocated', 'available', $3, 1000000)`,
        [h1.householdId, spool1, u])),
      "permission denied",
    );
    await expectError(db.as(u, (c) => c.query(`update public.spool_balances set balance_mg = 999999999`)), "permission denied");
    await expectError(db.as(u, (c) => c.query(`delete from public.filament_ledger`)), "permission denied");
    await expectError(db.as(u, (c) => c.query(`update public.filament_spools set remaining_mg = 5000000 where id = $1`, [spool1])), "permission denied");
    await expectError(db.as(u, (c) => c.query(`update public.print_jobs set status = 'completed', settled_mg = 0 where id = $1`, [job1.id])), "permission denied");
    await expectError(db.as(u, (c) => c.query(`select private.post(gen_random_uuid(), $1, 'quota_transfer', 'unallocated', null, 'available', $2, 1)`, [spool1, u])), "permission denied");
  });

  it("members cannot escalate their own role or rewrite membership", async () => {
    const ben = h1.members.Ben;
    await expectError(
      db.as(ben, (c) => c.query(`update public.household_members set role = 'admin' where user_id = $1`, [ben])),
      "permission denied",
    );
    await expectError(db.as(ben, (c) => c.query(`insert into public.household_members (household_id, user_id) values ($1, $2)`, [h2.householdId, ben])), "permission denied");
    await expectError(db.as(ben, (c) => c.query(`update public.households set owner_id = $1`, [ben])), "permission denied");
    // Invitations (and token hashes) are hidden from non-admins.
    expect(await db.select(ben, `select * from public.household_invitations`)).toHaveLength(0);
  });

  it("the ledger is append-only even for privileged roles", async () => {
    await expectError(db.sql(`update public.filament_ledger set amount_mg = 1`), "append-only");
    await expectError(db.sql(`delete from public.filament_ledger`), "append-only");
  });

  it("metadata edits are limited to admins or the spool's creator", async () => {
    const res = await db.as(h1.members.Ben, (c) => c.query(`update public.filament_spools set name = 'hacked' where id = $1`, [spool1]));
    expect(res.rowCount).toBe(0);
    const ok = await db.as(h1.owner, (c) => c.query(`update public.filament_spools set name = 'Renamed' where id = $1`, [spool1]));
    expect(ok.rowCount).toBe(1);
  });

describe("authentication data", () => {
  it("no application table stores passwords or password hashes", async () => {
    const rows = await db.sql(`select table_schema, table_name, column_name from information_schema.columns
      where table_schema in ('public', 'private') and column_name ~* '(pass(word)?|pwd|secret|hash)' and column_name <> 'token_hash' and column_name !~ '_sha256$|config_hash$'`);
    expect(rows).toEqual([]);
  });

  it("profiles expose no email address to other members", async () => {
    const rows = await db.sql<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles'`);
    expect(rows.map((r) => r.column_name)).not.toContain("email");
  });
});
});

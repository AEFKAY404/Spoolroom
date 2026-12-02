import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, submitPrint } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("invitations", () => {
  it("enforce expiry, use counts and revocation, including under concurrency", async () => {
    const { householdId, owner } = await db.household("A");
    const twice = await db.rpc<{ token: string; invitation_id: string }>(owner, "create_invitation", { p_household: householdId, p_max_uses: 2 });
    const [x, y, z] = [await db.createUser("X"), await db.createUser("Y"), await db.createUser("Z")];
    await db.rpc(x, "accept_invitation", { p_token: twice.token });
    await db.rpc(y, "accept_invitation", { p_token: twice.token });
    await expectError(db.rpc(z, "accept_invitation", { p_token: twice.token }), "INVITATION_INVALID");

    const expiring = await db.rpc<{ token: string; invitation_id: string }>(owner, "create_invitation", { p_household: householdId });
    await db.sql(`update public.household_invitations set expires_at = now() - interval '1 second' where id = $1`, [expiring.invitation_id]);
    const info = await db.rpc<{ valid: boolean; reason: string }>(z, "get_invitation", { p_token: expiring.token });
    expect(info).toMatchObject({ valid: false, reason: "expired" });
    await expectError(db.rpc(z, "accept_invitation", { p_token: expiring.token }), "INVITATION_INVALID");

    // Two people racing for a single-use link: exactly one gets in.
    const single = await db.rpc<{ token: string }>(owner, "create_invitation", { p_household: householdId });
    const racers = await Promise.all([db.createUser("R1"), db.createUser("R2"), db.createUser("R3")]);
    const results = await Promise.allSettled(racers.map((r) => db.rpc(r, "accept_invitation", { p_token: single.token })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [{ use_count }] = await db.sql<{ use_count: number }>(`select use_count from public.household_invitations where token_hash = sha256(convert_to($1, 'UTF8'))`, [single.token]);
    expect(use_count).toBe(1);
  });
});

describe("removal takes effect immediately", () => {
  it("blocks data, files and RPCs for the next request", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    await submitPrint(db, members.B, householdId, spool, { job: { status: "draft" } });
    expect(await db.select(members.B, `select 1 from public.print_artifacts`)).toHaveLength(1);

    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B });
    expect(await db.select(members.B, `select 1 from public.print_artifacts`)).toHaveLength(0);
    expect(await db.select(members.B, `select 1 from public.filament_ledger`)).toHaveLength(0);
    await expectError(db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: owner, p_amount_mg: 1 }), "Not a member");
    await expectError(submitPrint(db, members.B, householdId, spool), "Not a member");
  });
});

describe("private avatars", () => {
  it("are readable only by people who share a household", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const outsider = (await db.household("Z")).owner;
    await db.sql(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${owner}/avatar-1.png`]);
    const q = `select name from storage.objects where bucket_id = 'avatars'`;
    expect(await db.select(owner, q)).toHaveLength(1);
    expect(await db.select(members.B, q)).toHaveLength(1);
    expect(await db.select(outsider, q)).toHaveLength(0);
    expect(await db.select(null, q)).toHaveLength(0); // anon: no policy grants avatars any more
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B });
    expect(await db.select(members.B, q)).toHaveLength(0);
    // Users can only write into their own folder.
    await expectError(db.as(members.B, (c) => c.query(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${owner}/evil.png`])), "row-level security");
    const [{ public: isPublic }] = await db.sql<{ public: boolean }>(`select public from storage.buckets where id = 'avatars'`);
    expect(isPublic).toBe(false);
  });
});

describe("direct API calls cannot bypass rules", () => {
  it("rejects negative or absurd weights and overdrafts", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    await expectError(db.rpc(members.B, "create_print_job", { p_household: householdId, p_job: { spool_id: spool, manual_weight_g: -50, status: "completed" } }), "between 0 and 20 kg");
    await expectError(db.rpc(members.B, "create_print_job", { p_household: householdId, p_job: { spool_id: spool, manual_weight_g: 501, status: "queued" } }), "INSUFFICIENT_QUOTA");
    await expectError(db.rpc(members.B, "create_print_job", { p_household: householdId, p_job: { spool_id: spool, manual_weight_g: 1, status: "printing" } }), "draft, queued or completed");
    const job = await db.printQueued(householdId, members.B, spool, 10);
    await expectError(db.rpc(members.B, "complete_print_job", { p_job: job.id, p_actual_weight_g: -5 }), "zero or positive");
    await expectError(db.rpc(members.B, "complete_print_job", { p_job: job.id, p_actual_weight_g: 600, p_overage_strategy: "inventory_gain" }), "Only an administrator");
    await db.assertInvariants(spool);
  });
});

describe("settlement requests", () => {
  it("let an admin settle a print that used more than its owner has", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    const job = await db.printQueued(householdId, members.B, spool, 400);
    await expectError(db.rpc(members.B, "complete_print_job", { p_job: job.id, p_actual_weight_g: 560 }), "INSUFFICIENT_QUOTA_FOR_OVERAGE");
    const req = await db.rpc<string>(members.B, "create_quota_request", { p_spool: spool, p_kind: "settlement", p_amount_mg: 560_000, p_print_job: job.id });
    await expectError(db.rpc(members.B, "resolve_quota_request", { p_request: req, p_approve: true }), "Administrator permission");
    await db.rpc(owner, "resolve_quota_request", { p_request: req, p_approve: true });
    const q = await db.quotas(spool);
    expect(q[members.B]).toMatchObject({ consumed_mg: 560_000, available_mg: 0, reserved_mg: 0 });
    expect(q[owner].available_mg).toBe(500_000 - 60_000);
    await db.assertInvariants(spool);
  });
});

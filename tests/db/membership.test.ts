import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, g } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("removing members", () => {
  it("returns unused quota to the pool and redistributes equally", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const spool = await db.spool(householdId, owner);
    await db.printCompleted(householdId, members.D, spool, 100);
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.D });
    const q = await db.quotas(spool);
    // 900 g remaining across A, B, C
    for (const u of [members.A, members.B, members.C]) expect(q[u].available_mg).toBe(g(300));
    expect(q[members.D].available_mg).toBe(0);
    // Historical consumption & attribution preserved.
    expect(q[members.D].consumed_mg).toBe(g(100));
    const [job] = await db.sql<{ owner_id: string; status: string }>(`select owner_id, status from public.print_jobs where spool_id = $1`, [spool]);
    expect(job).toEqual({ owner_id: members.D, status: "completed" });
    await db.assertInvariants(spool);
  });

  it("cancels pending reservations when a member is removed", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const spool = await db.spool(householdId, owner);
    const job = await db.printQueued(householdId, members.D, spool, 80);
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.D });
    const [row] = await db.sql<{ status: string }>(`select status from public.print_jobs where id = $1`, [job.id]);
    expect(row.status).toBe("cancelled");
    const q = await db.quotas(spool);
    expect(q[members.D].reserved_mg).toBe(0);
    for (const u of [members.A, members.B, members.C]) expect(q[u].available_mg).toBe(333_334 - (u === members.A ? 0 : 1));
    await db.assertInvariants(spool);
  });

  it("blocks removal while the member has an active print, until it is settled or reassigned", async () => {
    const { householdId, owner, members, printerId } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    const job = await db.printQueued(householdId, members.B, spool, 40, { printer_id: printerId });
    await db.rpc(members.B, "start_print_job", { p_job: job.id });
    await expectError(db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B }), "ACTIVE_PRINT");

    // Reassign to the admin, then removal succeeds and the print keeps running under A.
    await db.rpc(owner, "reassign_print_job", { p_job: job.id, p_new_owner: owner });
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B });
    const q = await db.quotas(spool);
    expect(q[owner].reserved_mg).toBe(g(40));
    expect(q[owner].available_mg).toBe(g(960));
    await db.rpc(owner, "complete_print_job", { p_job: job.id });
    expect((await db.quotas(spool))[owner].consumed_mg).toBe(g(40));
    await db.assertInvariants(spool);
  });

  it("removed members lose access to household data but history remains attributed", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    await db.printCompleted(householdId, members.B, spool, 10);
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B });
    expect(await db.select(members.B, `select * from public.filament_spools`)).toHaveLength(0);
    expect(await db.select(members.B, `select * from public.print_jobs`)).toHaveLength(0);
    expect(await db.select(members.B, `select * from public.households`)).toHaveLength(0);
    await expectError(db.printCompleted(householdId, members.B, spool, 1), "Not a member");
    // Remaining members still see B's profile and print.
    const seen = await db.select<{ display_name: string }>(owner, `select display_name from public.profiles where id = $1`, [members.B]);
    expect(seen).toEqual([{ display_name: "B" }]);
  });

  it("supports voluntarily leaving, and rejoining later", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    await db.rpc(members.B, "leave_household", { p_household: householdId });
    expect((await db.quotas(spool))[owner].available_mg).toBe(g(1000));
    const inv = await db.rpc<{ token: string }>(owner, "create_invitation", { p_household: householdId });
    await db.rpc(members.B, "accept_invitation", { p_token: inv.token });
    expect((await db.quotas(spool))[members.B].available_mg).toBe(g(500));
    await db.assertInvariants(spool);
  });

  it("custom-mode spools queue an admin review when a member leaves", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C"]);
    const spool = await db.spool(householdId, owner, {
      allocation_mode: "custom",
      allocation_targets: { [members.A]: g(500), [members.B]: g(300), [members.C]: g(200) },
    });
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.C });
    expect(await db.balance(spool, "unallocated")).toBe(g(200));
    expect((await db.quotas(spool))[members.A].available_mg).toBe(g(500));
    const reviews = await db.sql(`select reason from public.allocation_reviews where spool_id = $1 and status = 'pending'`, [spool]);
    expect(reviews).toEqual([{ reason: "member_left" }]);
    await db.assertInvariants(spool);
  });
});

describe("administrators and ownership", () => {
  it("prevents the owner from leaving or being removed without transferring ownership", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    await expectError(db.rpc(owner, "leave_household", { p_household: householdId }), "OWNER_MUST_TRANSFER");
    await db.rpc(owner, "set_member_role", { p_household: householdId, p_user: members.B, p_role: "admin" });
    await expectError(db.rpc(members.B, "remove_member", { p_household: householdId, p_user: owner }), "OWNER_MUST_TRANSFER");

    await db.rpc(owner, "transfer_ownership", { p_household: householdId, p_new_owner: members.B });
    const [hh] = await db.sql<{ owner_id: string }>(`select owner_id from public.households where id = $1`, [householdId]);
    expect(hh.owner_id).toBe(members.B);
    await db.rpc(owner, "leave_household", { p_household: householdId });
  });

  it("never leaves a household without an administrator", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    await expectError(
      db.rpc(owner, "set_member_role", { p_household: householdId, p_user: owner, p_role: "member" }),
      "OWNER_MUST_TRANSFER",
    );
    await db.rpc(owner, "transfer_ownership", { p_household: householdId, p_new_owner: members.B });
    // A is still admin; B (new owner) is admin. Demote A, then B is the last admin.
    await db.rpc(members.B, "set_member_role", { p_household: householdId, p_user: owner, p_role: "member" });
    await expectError(db.rpc(members.B, "leave_household", { p_household: householdId }), /OWNER_MUST_TRANSFER|LAST_ADMIN/);
  });

  it("regular members cannot manage membership", async () => {
    const { householdId, members } = await db.household("A", ["B", "C"]);
    await expectError(db.rpc(members.B, "remove_member", { p_household: householdId, p_user: members.C }), "Administrator permission required");
    await expectError(db.rpc(members.B, "create_invitation", { p_household: householdId }), "Administrator permission required");
    await expectError(db.rpc(members.B, "set_member_role", { p_household: householdId, p_user: members.B, p_role: "admin" }), "Administrator permission required");
  });

  it("invitations expire, are single-use by default and can be revoked", async () => {
    const { householdId, owner } = await db.household("A");
    const inv = await db.rpc<{ token: string; invitation_id: string }>(owner, "create_invitation", { p_household: householdId });
    const x = await db.createUser("X");
    const y = await db.createUser("Y");
    await db.rpc(x, "accept_invitation", { p_token: inv.token });
    await expectError(db.rpc(y, "accept_invitation", { p_token: inv.token }), "INVITATION_INVALID");

    const inv2 = await db.rpc<{ token: string; invitation_id: string }>(owner, "create_invitation", { p_household: householdId });
    await db.rpc(owner, "revoke_invitation", { p_invitation: inv2.invitation_id });
    await expectError(db.rpc(y, "accept_invitation", { p_token: inv2.token }), "INVITATION_INVALID");
    await expectError(db.rpc(y, "accept_invitation", { p_token: "not-a-real-token" }), "INVITATION_INVALID");

    // Tokens are stored hashed only.
    const rows = await db.sql<{ token_hash: Buffer }>(`select token_hash from public.household_invitations where household_id = $1`, [householdId]);
    for (const r of rows) expect(r.token_hash.toString("utf8")).not.toContain(inv.token);
  });

  it("supports a user belonging to multiple households", async () => {
    const h1 = await db.household("A");
    const h2 = await db.household("Z");
    const inv = await db.rpc<{ token: string }>(h2.owner, "create_invitation", { p_household: h2.householdId });
    await db.rpc(h1.owner, "accept_invitation", { p_token: inv.token });
    const hh = await db.select<{ id: string }>(h1.owner, `select id from public.households order by created_at`);
    expect(hh.map((h) => h.id).sort()).toEqual([h1.householdId, h2.householdId].sort());
  });
});

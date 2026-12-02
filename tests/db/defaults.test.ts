import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, g } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("household allocation defaults", () => {
  it("apply to new spools — percentages, exclusions and redistribution policy", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    await db.rpc(owner, "set_household_allocation_defaults", {
      p_household: householdId,
      p_mode: "percentage",
      p_policy: "preserve_transfers",
      p_excluded_user_ids: [members.D],
      p_percentages: { [members.A]: 5000, [members.B]: 3000, [members.C]: 2000 },
    });
    // A regular member adds a spool: defaults still apply (they were set by an admin).
    const spool = await db.spool(householdId, members.B);
    const q = await db.quotas(spool);
    expect([members.A, members.B, members.C, members.D].map((u) => q[u].available_mg)).toEqual([g(500), g(300), g(200), 0]);
    expect(await db.sql(`select 1 from public.spool_member_exclusions where spool_id = $1 and user_id = $2`, [spool, members.D])).toHaveLength(1);
    const [p] = await db.sql<{ mode: string; redistribution_policy: string }>(`select mode, redistribution_policy from public.spool_allocation_policies where spool_id = $1`, [spool]);
    expect(p).toEqual({ mode: "percentage", redistribution_policy: "preserve_transfers" });
    await db.assertInvariants(spool);
  });

  it("can be overridden per spool by an administrator", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    await db.rpc(owner, "set_household_allocation_defaults", {
      p_household: householdId, p_mode: "percentage", p_policy: "reset", p_excluded_user_ids: [], p_percentages: { [members.A]: 9000, [members.B]: 1000 },
    });
    const spool = await db.spool(householdId, owner, { allocation_mode: "equal" });
    const q = await db.quotas(spool);
    expect(q[members.B].available_mg).toBe(g(500));
  });

  it("never change existing spools and skip members who left", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C"]);
    const before = await db.spool(householdId, owner);
    await db.rpc(owner, "set_household_allocation_defaults", {
      p_household: householdId, p_mode: "percentage", p_policy: "reset", p_excluded_user_ids: [], p_percentages: { [members.A]: 4000, [members.B]: 3000, [members.C]: 3000 },
    });
    const q0 = await db.quotas(before);
    expect(q0[members.A].available_mg).toBe(333_334);
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.C });
    const after = await db.spool(householdId, owner);
    const q = await db.quotas(after);
    expect(q[members.A].available_mg).toBe(g(400));
    expect(q[members.B].available_mg).toBe(g(300));
    expect(await db.balance(after, "unallocated")).toBe(g(300)); // C's 30% stays unallocated for review
  });

  it("validate input and require an administrator", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const outsider = await db.createUser("Z");
    await expectError(db.rpc(members.B, "set_household_allocation_defaults", { p_household: householdId, p_mode: "equal", p_policy: "reset", p_excluded_user_ids: [], p_percentages: {} }), "Administrator permission");
    await expectError(db.rpc(owner, "set_household_allocation_defaults", { p_household: householdId, p_mode: "percentage", p_policy: "reset", p_excluded_user_ids: [], p_percentages: { [members.A]: 8000, [members.B]: 3000 } }), "PERCENTAGES_EXCEED_100");
    await expectError(db.rpc(owner, "set_household_allocation_defaults", { p_household: householdId, p_mode: "custom", p_policy: "reset", p_excluded_user_ids: [], p_percentages: {} }), "equal or percentage");
    await expectError(db.rpc(owner, "set_household_allocation_defaults", { p_household: householdId, p_mode: "equal", p_policy: "reset", p_excluded_user_ids: [outsider], p_percentages: {} }), "household members");
    await expectError(db.as(owner, (c) => c.query(`update public.household_allocation_defaults set allocation_mode = 'equal'`)), "permission denied");
  });
});

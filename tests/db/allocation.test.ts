import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, g } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

describe("equal distribution", () => {
  it("four members share a 1 kg spool at 250 g each", async () => {
    const { householdId, owner, members } = await db.household("Ada", ["Ben", "Cleo", "Dev"]);
    const spool = await db.spool(householdId, owner);
    const q = await db.quotas(spool);
    for (const id of Object.values(members)) expect(q[id].available_mg).toBe(g(250));
    expect(await db.balance(spool, "unallocated")).toBe(0);
    await db.assertInvariants(spool);
  });

  it("adding a fifth member before any consumption gives 200 g each", async () => {
    const { householdId, owner, members } = await db.household("Ada", ["Ben", "Cleo", "Dev"]);
    const spool = await db.spool(householdId, owner);
    const eve = await db.join(householdId, owner, "Eve");
    const q = await db.quotas(spool);
    for (const id of [...Object.values(members), eve]) expect(q[id].available_mg).toBe(g(200));
    await db.assertInvariants(spool);
  });

  it("adding a fifth member after partial consumption redistributes only the 825 g remaining", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const { A, B, C, D } = members;
    const spool = await db.spool(householdId, owner);
    await db.printCompleted(householdId, A, spool, 100);
    await db.printCompleted(householdId, B, spool, 50);
    await db.printCompleted(householdId, C, spool, 25);

    let q = await db.quotas(spool);
    expect([A, B, C, D].map((u) => q[u].available_mg)).toEqual([g(150), g(200), g(225), g(250)]);
    expect((await db.spoolRow(spool)).remaining_mg).toBe(g(825));

    const E = await db.join(householdId, owner, "E");
    q = await db.quotas(spool);
    for (const u of [A, B, C, D, E]) expect(q[u].available_mg).toBe(g(165));
    // Historical consumption is untouched.
    expect([A, B, C, D, E].map((u) => q[u].consumed_mg)).toEqual([g(100), g(50), g(25), 0, 0]);
    // Lifetime allowance differs: consumed + available.
    expect(q[A].consumed_mg + q[A].available_mg).toBe(g(265));
    expect(q[E].consumed_mg + q[E].available_mg).toBe(g(165));
    await db.assertInvariants(spool);
  });

  it("protects active reservations during redistribution", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const spool = await db.spool(householdId, owner);
    await db.printQueued(householdId, members.B, spool, 100);
    const E = await db.join(householdId, owner, "E");
    const q = await db.quotas(spool);
    expect(q[members.B].reserved_mg).toBe(g(100));
    // 900 g unreserved / 5 = 180 g each
    for (const u of [...Object.values(members), E]) expect(q[u].available_mg).toBe(g(180));
    await db.assertInvariants(spool);
  });

  it("distributes rounding residuals deterministically by join order", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C"]);
    const spool = await db.spool(householdId, owner, { net_weight_g: 1000 });
    const q = await db.quotas(spool);
    // 1,000,000 mg / 3 = 333,333 r1 → first member by join order gets the extra milligram.
    expect(q[owner].available_mg).toBe(333_334);
    expect(q[members.B].available_mg).toBe(333_333);
    expect(q[members.C].available_mg).toBe(333_333);
    await db.assertInvariants(spool);
  });

  it("750 g spool across 3 members is 250 g each", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C"]);
    const spool = await db.spool(householdId, owner, { net_weight_g: 750 });
    const q = await db.quotas(spool);
    for (const u of Object.values(members)) expect(q[u].available_mg).toBe(g(250));
  });
});

describe("custom and percentage allocations", () => {
  it("assigns exact gram allocations", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const { A, B, C, D } = members;
    const spool = await db.spool(householdId, owner, {
      allocation_mode: "custom",
      allocation_targets: { [A]: g(400), [B]: g(300), [C]: g(200), [D]: g(100) },
    });
    const q = await db.quotas(spool);
    expect([A, B, C, D].map((u) => q[u].available_mg)).toEqual([g(400), g(300), g(200), g(100)]);
    await db.assertInvariants(spool);
  });

  it("rejects custom allocations that exceed the unspent pool", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    await expectError(
      db.spool(householdId, owner, { allocation_mode: "custom", allocation_targets: { [members.A]: g(800), [members.B]: g(300) } }),
      "ALLOCATION_EXCEEDS_POOL",
    );
  });

  it("assigns percentage allocations", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const { A, B, C, D } = members;
    const spool = await db.spool(householdId, owner, {
      allocation_mode: "percentage",
      allocation_targets: { [A]: 4000, [B]: 3000, [C]: 2000, [D]: 1000 },
    });
    const q = await db.quotas(spool);
    expect([A, B, C, D].map((u) => q[u].available_mg)).toEqual([g(400), g(300), g(200), g(100)]);
    await db.assertInvariants(spool);
  });

  it("leaves the remainder unallocated when percentages total under 100%", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner, {
      allocation_mode: "percentage",
      allocation_targets: { [members.A]: 5000, [members.B]: 2500 },
    });
    expect(await db.balance(spool, "unallocated")).toBe(g(250));
    await expectError(
      db.spool(householdId, owner, { allocation_mode: "percentage", allocation_targets: { [members.A]: 6000, [members.B]: 5000 } }),
      "PERCENTAGES_EXCEED_100",
    );
  });

  it("only admins may create custom allocations", async () => {
    const { householdId, members } = await db.household("A", ["B"]);
    await expectError(
      db.spool(householdId, members.B, { allocation_mode: "custom", allocation_targets: { [members.B]: g(500) } }),
      "Only administrators",
    );
  });

  it("new member on a custom spool creates an admin review instead of auto-redistributing", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner, {
      allocation_mode: "custom",
      allocation_targets: { [members.A]: g(600), [members.B]: g(400) },
    });
    const C = await db.join(householdId, owner, "C");
    const q = await db.quotas(spool);
    expect(q[members.A].available_mg).toBe(g(600));
    expect(q[C].available_mg).toBe(0);
    const reviews = await db.select<{ reason: string; subject_user_id: string }>(
      owner,
      `select reason, subject_user_id from public.allocation_reviews where spool_id = $1 and status = 'pending'`,
      [spool],
    );
    expect(reviews).toEqual([{ reason: "member_joined", subject_user_id: C }]);

    // Admin previews an equal split and approves it.
    const preview = await db.rpc<{ ledger_version: number; members: { user_id: string; proposed_mg: number }[] }>(owner, "preview_allocation", {
      p_spool: spool,
      p_mode: "custom",
      p_targets: { [members.A]: g(400), [members.B]: g(300), [C]: g(300) },
    });
    await db.rpc(owner, "apply_allocation", {
      p_spool: spool,
      p_mode: "custom",
      p_targets: { [members.A]: g(400), [members.B]: g(300), [C]: g(300) },
      p_holdback_mg: 0,
      p_expected_version: preview.ledger_version,
    });
    const after = await db.quotas(spool);
    expect(after[C].available_mg).toBe(g(300));
    const pending = await db.sql(`select 1 from public.allocation_reviews where spool_id = $1 and status = 'pending'`, [spool]);
    expect(pending).toHaveLength(0);
    await db.assertInvariants(spool);
  });
});

describe("switching allocation modes", () => {
  it("previews current vs proposed balances and applies with optimistic concurrency", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const { A, B, C, D } = members;
    const spool = await db.spool(householdId, owner);
    await db.printCompleted(householdId, A, spool, 100);
    await db.printQueued(householdId, B, spool, 50);

    const preview = await db.rpc<{
      ledger_version: number;
      pool_mg: number;
      reserved_mg: number;
      unallocated_after_mg: number;
      members: { user_id: string; current_mg: number; proposed_mg: number; difference_mg: number; consumed_mg: number; reserved_mg: number }[];
    }>(owner, "preview_allocation", {
      p_spool: spool,
      p_mode: "percentage",
      p_targets: { [A]: 2500, [B]: 2500, [C]: 2500, [D]: 2000 },
    });
    expect(preview.pool_mg).toBe(g(850));
    expect(preview.reserved_mg).toBe(g(50));
    const rowA = preview.members.find((m) => m.user_id === A)!;
    expect(rowA).toMatchObject({ current_mg: g(150), consumed_mg: g(100) });
    // 95% of 850 g = 807.5 g allocated, 42.5 g unallocated
    expect(preview.unallocated_after_mg).toBe(g(42.5));
    const rowB = preview.members.find((m) => m.user_id === B)!;
    expect(rowB.reserved_mg).toBe(g(50));
    expect(rowB.difference_mg).toBe(rowB.proposed_mg - rowB.current_mg);

    // A stale preview is rejected.
    await db.printCompleted(householdId, C, spool, 1);
    await expectError(
      db.rpc(owner, "apply_allocation", {
        p_spool: spool, p_mode: "percentage", p_targets: { [A]: 2500, [B]: 2500, [C]: 2500, [D]: 2000 },
        p_holdback_mg: 0, p_expected_version: preview.ledger_version,
      }),
      "STALE_PREVIEW",
    );
    const fresh = await db.rpc<{ ledger_version: number }>(owner, "preview_allocation", {
      p_spool: spool, p_mode: "percentage", p_targets: { [A]: 2500, [B]: 2500, [C]: 2500, [D]: 2000 },
    });
    await db.rpc(owner, "apply_allocation", {
      p_spool: spool, p_mode: "percentage", p_targets: { [A]: 2500, [B]: 2500, [C]: 2500, [D]: 2000 },
      p_holdback_mg: 0, p_expected_version: fresh.ledger_version,
    });
    const q = await db.quotas(spool);
    expect(q[B].reserved_mg).toBe(g(50)); // reservation protected
    expect(q[A].consumed_mg).toBe(g(100)); // history untouched
    await db.assertInvariants(spool);

    // ...and back to equal.
    await db.rpc(owner, "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: null });
    const eq = await db.quotas(spool);
    const avail = [A, B, C, D].map((u) => eq[u].available_mg);
    expect(Math.max(...avail) - Math.min(...avail)).toBeLessThanOrEqual(1);
    expect(await db.balance(spool, "unallocated")).toBe(0);
    await db.assertInvariants(spool);
  });

  it("non-admins cannot change allocations", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner);
    await expectError(
      db.rpc(members.B, "apply_allocation", { p_spool: spool, p_mode: "custom", p_targets: { [members.B]: g(1000) }, p_holdback_mg: 0, p_expected_version: null }),
      "Administrator permission required",
    );
  });
});

describe("member-specific spools and multiple spools", () => {
  it("excludes members from a spool and redistributes among the rest", async () => {
    const { householdId, owner, members } = await db.household("A", ["B", "C", "D"]);
    const spool = await db.spool(householdId, owner, { excluded_user_ids: [members.D] });
    let q = await db.quotas(spool);
    expect(q[members.D].available_mg).toBe(0);
    expect(q[members.A].available_mg).toBe(333_334);

    // Re-include D → equal redistribution across four.
    await db.rpc(owner, "set_spool_eligibility", { p_spool: spool, p_user: members.D, p_eligible: true });
    q = await db.quotas(spool);
    expect(q[members.D].available_mg).toBe(g(250));

    // Exclude B → their quota returns to the pool and is shared by A, C, D.
    await db.rpc(owner, "set_spool_eligibility", { p_spool: spool, p_user: members.B, p_eligible: false });
    q = await db.quotas(spool);
    expect(q[members.B].available_mg).toBe(0);
    expect(q[members.C].available_mg).toBe(333_333);
    await expectError(db.printQueued(householdId, members.B, spool, 1), "NOT_ELIGIBLE");
    await db.assertInvariants(spool);
  });

  it("invitation can exclude the new member from existing spools", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const shared = await db.spool(householdId, owner, { name: "Shared PLA" });
    const privateSpool = await db.spool(householdId, owner, { name: "A+B PETG", material_name: "PETG" });
    const C = await db.join(householdId, owner, "C", { excluded: [privateSpool] });
    expect((await db.quotas(shared))[C].available_mg).toBe(333_333);
    expect((await db.quotas(privateSpool))[C].available_mg).toBe(0);
    expect((await db.quotas(privateSpool))[members.B].available_mg).toBe(g(500));
  });

  it("keeps multiple active spools independent", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const s1 = await db.spool(householdId, owner, { name: "Black" });
    const s2 = await db.spool(householdId, owner, { name: "White", net_weight_g: 500 });
    await db.printCompleted(householdId, members.B, s1, 200);
    expect((await db.quotas(s1))[members.B].available_mg).toBe(g(300));
    expect((await db.quotas(s2))[members.B].available_mg).toBe(g(250));
    await db.assertInvariants(s1);
    await db.assertInvariants(s2);
  });

  it("partially used spools start with their measured remaining weight", async () => {
    const { householdId, owner } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner, { net_weight_g: 1000, remaining_weight_g: 420 });
    const row = await db.spoolRow(spool);
    expect(row.remaining_mg).toBe(g(420));
    expect(row.status).toBe("partially_used");
  });

  it("duplicates a spool with the same configuration and a fresh ledger", async () => {
    const { householdId, owner, members } = await db.household("A", ["B"]);
    const spool = await db.spool(householdId, owner, { brand: "Sunlu", excluded_user_ids: [members.B] });
    await db.printCompleted(householdId, owner, spool, 300);
    const dup = await db.rpc<{ spool_id: string }>(owner, "duplicate_spool", { p_spool: spool });
    const [row] = await db.sql<{ brand: string; remaining_mg: number }>(`select brand, remaining_mg from public.filament_spools where id = $1`, [dup.spool_id]);
    expect(row).toEqual({ brand: "Sunlu", remaining_mg: g(1000) });
    expect((await db.quotas(dup.spool_id))[members.B].available_mg).toBe(0);
  });
});

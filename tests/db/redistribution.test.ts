import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, g } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

async function preserveSetup(names = ["B", "C", "D"]) {
  const h = await db.household("A", names);
  const spool = await db.spool(h.householdId, h.owner);
  await db.rpc(h.owner, "set_redistribution_policy", { p_spool: spool, p_policy: "preserve_transfers" });
  return { ...h, spool };
}

const avail = async (spool: string, users: string[]) => {
  const q = await db.quotas(spool);
  return users.map((u) => q[u]?.available_mg ?? 0);
};

describe("Policy A — reset (default) keeps the original behaviour", () => {
  it("levels voluntary transfers when a member joins", async () => {
    const { householdId, owner, members, spool } = await (async () => {
      const h = await db.household("A", ["B", "C", "D"]);
      return { ...h, spool: await db.spool(h.householdId, h.owner) };
    })();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    const E = await db.join(householdId, owner, "E");
    expect(await avail(spool, [members.A, members.B, members.C, members.D, E])).toEqual(Array(5).fill(g(200)));
    expect(await db.sql(`select 1 from public.spool_transfer_credits where spool_id = $1`, [spool])).toHaveLength(0);
    await db.assertInvariants(spool);
  });
});

describe("Policy B — preserve voluntary transfers", () => {
  it("matches the specified example: 300/100/200/200/200", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    expect(await avail(spool, [members.A, members.B, members.C, members.D])).toEqual([g(350), g(150), g(250), g(250)]);
    const E = await db.join(householdId, owner, "E");
    expect(await avail(spool, [members.A, members.B, members.C, members.D, E])).toEqual([g(300), g(100), g(200), g(200), g(200)]);
    expect((await db.spoolRow(spool)).remaining_mg).toBe(g(1000));
    await db.assertInvariants(spool);
  });

  it("keeps preserving across repeated membership changes", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    const E = await db.join(householdId, owner, "E");
    const F = await db.join(householdId, owner, "F");
    // 1000 g / 6 = 166.667; A +100, B −100
    const [a, b, c, d, e, f] = await avail(spool, [members.A, members.B, members.C, members.D, E, F]);
    expect(a - c).toBe(g(100));
    expect(c - b).toBe(g(100));
    expect([c, d, e, f].every((x) => Math.abs(x - 166_667) <= 1)).toBe(true);
    expect(a + b + c + d + e + f).toBe(g(1000));
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: F });
    const after = await avail(spool, [members.A, members.B, members.C]);
    expect(after[0] - after[2]).toBe(g(100));
    expect(after[2] - after[1]).toBe(g(100));
    await db.assertInvariants(spool);
  });

  it("extinguishes credit the recipient has already printed with", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.printCompleted(householdId, members.A, spool, 60); // gift used first → 40 g of credit left
    const [{ outstanding_mg }] = await db.sql<{ outstanding_mg: number }>(`select outstanding_mg from public.spool_transfer_credits where spool_id = $1`, [spool]);
    expect(outstanding_mg).toBe(g(40));
    const E = await db.join(householdId, owner, "E");
    // Pool 940 g → base 188 g; A +40, B −40.
    expect(await avail(spool, [members.A, members.B, members.C, members.D, E])).toEqual([g(228), g(148), g(188), g(188), g(188)]);
    await db.assertInvariants(spool);
  });

  it("treats a fully consumed gift like a reset", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.printCompleted(householdId, members.A, spool, 150);
    expect(await db.sql(`select 1 from public.spool_transfer_credits where spool_id = $1`, [spool])).toHaveLength(0);
    const E = await db.join(householdId, owner, "E");
    expect(await avail(spool, [members.A, members.B, members.C, members.D, E])).toEqual(Array(5).fill(g(170)));
  });

  it("lets the recipient keep a gift when the giver leaves", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.rpc(owner, "set_member_role", { p_household: householdId, p_user: members.B, p_role: "member" });
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.B });
    // B's remaining 150 g returns to the pool; A keeps the 100 g gift.
    expect(await avail(spool, [members.A, members.C, members.D])).toEqual([g(400), g(300), g(300)]);
    await db.assertInvariants(spool);
  });

  it("returns an unspent gift to everyone when the recipient leaves", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: g(100) });
    await db.rpc(owner, "remove_member", { p_household: householdId, p_user: members.C });
    expect(await avail(spool, [members.A, members.B, members.D])).toEqual([333_334, 333_333, 333_333]);
    expect(await db.sql(`select 1 from public.spool_transfer_credits where spool_id = $1`, [spool])).toHaveLength(0);
  });

  it("nets multiple and reverse transfers between the same people", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.rpc(members.A, "transfer_quota", { p_spool: spool, p_to: members.B, p_amount_mg: g(30) });
    await db.rpc(members.C, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(20) });
    await db.rpc(members.A, "transfer_quota", { p_spool: spool, p_to: members.D, p_amount_mg: g(50) });
    const credits = await db.sql<{ giver_id: string; receiver_id: string; outstanding_mg: number }>(
      `select giver_id, receiver_id, outstanding_mg from public.spool_transfer_credits where spool_id = $1`, [spool]);
    expect(credits.find((c) => c.giver_id === members.B && c.receiver_id === members.A)?.outstanding_mg).toBe(g(70));
    expect(credits.some((c) => c.giver_id === members.A && c.receiver_id === members.B)).toBe(false);
    const E = await db.join(householdId, owner, "E");
    // Net credits: A +40, B −70, C −20, D +50 → base 200.
    expect(await avail(spool, [members.A, members.B, members.C, members.D, E])).toEqual([g(240), g(130), g(180), g(250), g(200)]);
    await db.assertInvariants(spool);
  });

  it("does not double count a gift held in a reservation", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.printQueued(householdId, members.A, spool, 100); // reserved from the gift
    const E = await db.join(householdId, owner, "E");
    // Pool 900 g (100 g reserved). A's credit is inside the reservation → effective 0; B −100.
    const [a, b, c] = await avail(spool, [members.A, members.B, members.C]);
    expect(c).toBe(g(200));
    expect(a).toBe(g(200));
    expect(b).toBe(g(100));
    expect((await db.quotas(spool))[members.A].reserved_mg).toBe(g(100));
    expect((await avail(spool, [E]))[0]).toBe(g(200));
    await db.assertInvariants(spool);
  });

  it("asks an administrator instead of making a balance negative", async () => {
    const { householdId, owner, members, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(240) });
    const before = await avail(spool, [members.A, members.B, members.C, members.D]);
    const E = await db.join(householdId, owner, "E");
    // Strict preservation needs B = 200 − 240 < 0 → nothing moves, review created.
    expect(await avail(spool, [members.A, members.B, members.C, members.D])).toEqual(before);
    expect((await avail(spool, [E]))[0]).toBe(0);
    const [review] = await db.sql<{ reason: string; details: { conflicts: { user_id: string; credit_mg: number }[] } }>(
      `select reason, details from public.allocation_reviews where spool_id = $1 and status = 'pending'`, [spool]);
    expect(review.reason).toBe("transfers_conflict");
    expect(review.details.conflicts[0]).toMatchObject({ user_id: members.B, credit_mg: g(-240) });

    const preview = await db.rpc<{ feasible: boolean; conflicts: unknown[]; ledger_version: number }>(owner, "preview_allocation", {
      p_spool: spool, p_mode: "equal", p_policy: "preserve",
    });
    expect(preview.feasible).toBe(false);
    expect(preview.conflicts).toHaveLength(1);
    await expectError(
      db.rpc(owner, "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: preview.ledger_version, p_policy: "preserve" }),
      "TRANSFER_PRESERVATION_INFEASIBLE",
    );

    // Best effort: scale credits so nobody goes below zero.
    const best = await db.rpc<{ feasible: boolean; preserved_fraction: number; ledger_version: number }>(owner, "preview_allocation", {
      p_spool: spool, p_mode: "equal", p_policy: "preserve_best_effort",
    });
    expect(best.feasible).toBe(true);
    expect(best.preserved_fraction).toBeGreaterThan(0.8);
    expect(best.preserved_fraction).toBeLessThan(1);
    await db.rpc(owner, "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: best.ledger_version, p_policy: "preserve_best_effort" });
    const after = await avail(spool, [members.A, members.B, members.C, members.D, E]);
    expect(Math.min(...after)).toBeGreaterThanOrEqual(0);
    expect(after.reduce((x, y) => x + y, 0)).toBe(g(1000));
    expect(after[1]).toBeLessThan(g(5)); // B ends close to zero
    expect(await db.sql(`select 1 from public.allocation_reviews where spool_id = $1 and status = 'pending'`, [spool])).toHaveLength(0);
    await db.assertInvariants(spool);
  });

  it("clears credits when an administrator resets or sets an explicit allocation", async () => {
    const { members, owner, spool } = await preserveSetup();
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.A, p_amount_mg: g(100) });
    await db.rpc(owner, "apply_allocation", { p_spool: spool, p_mode: "equal", p_targets: null, p_holdback_mg: 0, p_expected_version: null, p_policy: "reset" });
    expect(await db.sql(`select 1 from public.spool_transfer_credits where spool_id = $1`, [spool])).toHaveLength(0);
    expect(await avail(spool, [members.A, members.B])).toEqual([g(250), g(250)]);
  });

  it("only administrators may change the policy and members cannot write credits", async () => {
    const { members, spool } = await preserveSetup();
    await expectError(db.rpc(members.B, "set_redistribution_policy", { p_spool: spool, p_policy: "reset" }), "Administrator permission");
    await expectError(
      db.as(members.B, (c) => c.query(`insert into public.spool_transfer_credits (spool_id, giver_id, receiver_id, outstanding_mg) values ($1, $2, $3, 1)`, [spool, members.C, members.B])),
      "permission denied",
    );
  });
});

describe("Policy B invariants under random sequences", () => {
  it("never breaks the ledger, never goes negative, and keeps credits well-formed", async () => {
    type Op = { k: "transfer"; from: number; to: number; grams: number } | { k: "join" } | { k: "remove"; who: number } | { k: "print"; who: number; grams: number } | { k: "queue"; who: number; grams: number } | { k: "exclude"; who: number; eligible: boolean };
    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({ k: fc.constant("transfer" as const), from: fc.nat(6), to: fc.nat(6), grams: fc.integer({ min: 1, max: 200 }) }),
      fc.constant({ k: "join" as const }),
      fc.record({ k: fc.constant("remove" as const), who: fc.nat(6) }),
      fc.record({ k: fc.constant("print" as const), who: fc.nat(6), grams: fc.integer({ min: 1, max: 120 }) }),
      fc.record({ k: fc.constant("queue" as const), who: fc.nat(6), grams: fc.integer({ min: 1, max: 80 }) }),
      fc.record({ k: fc.constant("exclude" as const), who: fc.nat(6), eligible: fc.boolean() }),
    );
    const OK = /INSUFFICIENT|NOT_ELIGIBLE|not eligible|yourself|OWNER_MUST|LAST_ADMIN|ACTIVE_PRINT|Not an active|Not a member|SPOOL_UNAVAILABLE/;
    let run = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 8, maxLength: 22 }), async (ops) => {
        run++;
        const h = await preserveSetup(["M1", "M2", "M3"]);
        const active = async () => (await db.sql<{ user_id: string }>(`select user_id from public.household_members where household_id = $1 and status = 'active' order by joined_at`, [h.householdId])).map((r) => r.user_id);
        for (const op of ops) {
          const m = await active();
          const pick = (i: number) => m[i % m.length];
          try {
            if (op.k === "transfer") await db.rpc(pick(op.from), "transfer_quota", { p_spool: h.spool, p_to: pick(op.to), p_amount_mg: g(op.grams) });
            if (op.k === "join" && m.length < 7) await db.join(h.householdId, h.owner, `R${run}-${m.length}`);
            if (op.k === "remove" && pick(op.who) !== h.owner) await db.rpc(h.owner, "remove_member", { p_household: h.householdId, p_user: pick(op.who) });
            if (op.k === "print") await db.printCompleted(h.householdId, pick(op.who), h.spool, op.grams);
            if (op.k === "queue") await db.printQueued(h.householdId, pick(op.who), h.spool, op.grams);
            if (op.k === "exclude") await db.rpc(h.owner, "set_spool_eligibility", { p_spool: h.spool, p_user: pick(op.who), p_eligible: op.eligible });
          } catch (e) {
            if (!OK.test((e as Error).message)) throw e;
          }
          await db.assertInvariants(h.spool);
          const bad = await db.sql(`select 1 from public.spool_transfer_credits where spool_id = $1 and (outstanding_mg <= 0 or giver_id = receiver_id)`, [h.spool]);
          expect(bad).toHaveLength(0);
          // No pending review may coexist with a silently changed balance: reviews are only for conflicts.
          const reviews = await db.sql<{ reason: string }>(`select reason from public.allocation_reviews where spool_id = $1 and status = 'pending'`, [h.spool]);
          for (const r of reviews) expect(r.reason).toBe("transfers_conflict");
        }
      }),
      { numRuns: 10, seed: 20261201 },
    );
  }, 300_000);
});

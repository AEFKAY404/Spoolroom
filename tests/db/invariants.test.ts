import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, g } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

/**
 * Random sequences of legitimate (and some illegitimate) operations must never
 * create or destroy filament outside the ledger, nor leave a negative held balance.
 * Business-rule rejections are expected and ignored; invariant violations fail.
 */
type Op =
  | { k: "join" }
  | { k: "remove"; who: number }
  | { k: "transfer"; from: number; to: number; grams: number }
  | { k: "queue"; who: number; grams: number }
  | { k: "complete"; job: number; delta: number; admin: boolean }
  | { k: "fail"; job: number; pct: number }
  | { k: "cancel"; job: number; grams: number }
  | { k: "start"; job: number }
  | { k: "retro"; who: number; grams: number }
  | { k: "reconcile"; loss: number; strategy: "proportional" | "household_waste" | "unallocated_gain" }
  | { k: "mode"; mode: "equal" | "percentage"; seed: number }
  | { k: "exclude"; who: number; eligible: boolean };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.constant({ k: "join" as const }),
  fc.record({ k: fc.constant("remove" as const), who: fc.nat(6) }),
  fc.record({ k: fc.constant("transfer" as const), from: fc.nat(6), to: fc.nat(6), grams: fc.integer({ min: 1, max: 120 }) }),
  fc.record({ k: fc.constant("queue" as const), who: fc.nat(6), grams: fc.integer({ min: 1, max: 150 }) }),
  fc.record({ k: fc.constant("complete" as const), job: fc.nat(10), delta: fc.integer({ min: -30, max: 60 }), admin: fc.boolean() }),
  fc.record({ k: fc.constant("fail" as const), job: fc.nat(10), pct: fc.integer({ min: 0, max: 100 }) }),
  fc.record({ k: fc.constant("cancel" as const), job: fc.nat(10), grams: fc.integer({ min: 0, max: 40 }) }),
  fc.record({ k: fc.constant("start" as const), job: fc.nat(10) }),
  fc.record({ k: fc.constant("retro" as const), who: fc.nat(6), grams: fc.integer({ min: 1, max: 80 }) }),
  fc.record({
    k: fc.constant("reconcile" as const),
    loss: fc.integer({ min: -50, max: 50 }),
    strategy: fc.constantFrom("proportional" as const, "household_waste" as const, "unallocated_gain" as const),
  }),
  fc.record({ k: fc.constant("mode" as const), mode: fc.constantFrom("equal" as const, "percentage" as const), seed: fc.nat(1000) }),
  fc.record({ k: fc.constant("exclude" as const), who: fc.nat(6), eligible: fc.boolean() }),
);

const BUSINESS = /INSUFFICIENT|INVALID_TRANSITION|NOT_ELIGIBLE|PRINTER_BUSY|SETTLEMENT_REQUIRED|LOSS_EXCEEDS|ACTIVE_PRINT|LAST_ADMIN|OWNER_MUST|Not an active|not eligible|yourself|Not a member|SPOOL_UNAVAILABLE|unallocated pool|Choose|PERCENTAGES|ALLOCATION_EXCEEDS|Only the print owner|Use "leave/;

describe("ledger invariants under random operation sequences", () => {
  it("conserves filament and never produces negative held balances", async () => {
    let run = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 10, maxLength: 30 }), async (ops) => {
        run++;
        const h = await db.household(`Owner${run}`, ["M1", "M2", "M3"]);
        const users = Object.values(h.members);
        const spool = await db.spool(h.householdId, h.owner, { net_weight_g: 1000 });
        const jobs: string[] = [];
        const pick = <T,>(arr: T[], i: number) => arr[i % arr.length];
        const active = async () =>
          (await db.sql<{ user_id: string }>(`select user_id from public.household_members where household_id = $1 and status = 'active' order by joined_at`, [h.householdId])).map((r) => r.user_id);

        for (const op of ops) {
          const members = await active();
          try {
            switch (op.k) {
              case "join":
                if (members.length < 7) users.push(await db.join(h.householdId, h.owner, `J${users.length}`));
                break;
              case "remove": {
                const who = pick(members, op.who);
                if (who !== h.owner) await db.rpc(h.owner, "remove_member", { p_household: h.householdId, p_user: who });
                break;
              }
              case "transfer":
                await db.rpc(pick(members, op.from), "transfer_quota", { p_spool: spool, p_to: pick(members, op.to), p_amount_mg: g(op.grams) });
                break;
              case "queue":
                jobs.push((await db.printQueued(h.householdId, pick(members, op.who), spool, op.grams, { printer_id: h.printerId })).id);
                break;
              case "start":
                if (jobs.length) await db.rpc(h.owner, "start_print_job", { p_job: pick(jobs, op.job) });
                break;
              case "complete":
                if (jobs.length) {
                  const [j] = await db.sql<{ estimate_mg: number }>(`select estimate_mg from public.print_jobs where id = $1`, [pick(jobs, op.job)]);
                  await db.rpc(h.owner, "complete_print_job", {
                    p_job: pick(jobs, op.job),
                    p_actual_weight_g: Math.max(0, j.estimate_mg / 1000 + op.delta),
                    p_overage_strategy: op.admin ? "household" : "quota",
                  });
                }
                break;
              case "fail":
                if (jobs.length) await db.rpc(h.owner, "fail_print_job", { p_job: pick(jobs, op.job), p_mode: "percentage", p_percent: op.pct });
                break;
              case "cancel":
                if (jobs.length) await db.rpc(h.owner, "cancel_print_job", { p_job: pick(jobs, op.job), p_consumed_weight_g: op.grams });
                break;
              case "retro":
                await db.printCompleted(h.householdId, pick(members, op.who), spool, op.grams);
                break;
              case "reconcile": {
                const row = await db.spoolRow(spool);
                await db.rpc(h.owner, "reconcile_spool", {
                  p_spool: spool,
                  p_measured_net_g: Math.max(0, row.remaining_mg / 1000 - op.loss),
                  p_measured_gross_g: null,
                  p_strategy: op.loss < 0 ? "unallocated_gain" : op.strategy === "unallocated_gain" ? "proportional" : op.strategy,
                });
                break;
              }
              case "mode": {
                let targets: Record<string, number> | null = null;
                if (op.mode === "percentage") {
                  const eligible = (await db.sql<{ user_id: string }>(`select user_id from private.eligible_members($1)`, [spool])).map((r) => r.user_id);
                  targets = Object.fromEntries(eligible.map((u, i) => [u, Math.floor(10000 / eligible.length) - ((op.seed + i) % 3)]));
                }
                await db.rpc(h.owner, "apply_allocation", { p_spool: spool, p_mode: op.mode, p_targets: targets, p_holdback_mg: 0, p_expected_version: null });
                break;
              }
              case "exclude": {
                const who = pick(members, op.who);
                await db.rpc(h.owner, "set_spool_eligibility", { p_spool: spool, p_user: who, p_eligible: op.eligible });
                break;
              }
            }
          } catch (e) {
            if (!BUSINESS.test((e as Error).message)) throw e;
          }
          await db.assertInvariants(spool);
        }

        // Physical conservation: inventory in = remaining + consumed + waste + loss.
        const [t] = await db.sql<{ inflow: number; out: number; remaining: number }>(
          `select (select coalesce(sum(amount_mg),0) from public.filament_ledger where spool_id = $1 and from_account = 'supply')::bigint as inflow,
                  (select coalesce(sum(balance_mg),0) from public.spool_balances where spool_id = $1 and account in ('consumed','waste','loss'))::bigint as out,
                  (select remaining_mg from public.filament_spools where id = $1) as remaining`,
          [spool],
        );
        expect(t.inflow).toBe(t.remaining + t.out);
        // Settled jobs equal ledger outflows for those jobs.
        const [j] = await db.sql<{ settled: number; ledger: number }>(
          `select (select coalesce(sum(settled_mg),0) from public.print_jobs where spool_id = $1 and status in ('completed','failed','cancelled'))::bigint as settled,
                  (select coalesce(sum(amount_mg),0) from public.filament_ledger where spool_id = $1 and to_account in ('consumed','waste'))::bigint as ledger`,
          [spool],
        );
        expect(j.ledger).toBe(j.settled);
      }),
      { numRuns: 12, seed: 20261130 },
    );
  }, 300_000);
});

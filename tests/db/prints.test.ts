import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, expectError, g, submitPrint } from "./helpers";

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.destroy();
});

async function setup() {
  const h = await db.household("A", ["B", "C", "D"]);
  const spool = await db.spool(h.householdId, h.owner);
  return { ...h, spool };
}

describe("quota transfers", () => {
  it("moves available quota between members without changing physical weight", async () => {
    const { members, spool } = await setup();
    const before = await db.spoolRow(spool);
    const res = await db.rpc<{ transfer_id: string }>(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: g(50), p_note: "for the vase" });
    const q = await db.quotas(spool);
    expect(q[members.B].available_mg).toBe(g(200));
    expect(q[members.C].available_mg).toBe(g(300));
    expect((await db.spoolRow(spool)).remaining_mg).toBe(before.remaining_mg);
    const [t] = await db.sql<{ from_user: string; to_user: string; amount_mg: number }>(
      `select from_user, to_user, amount_mg from public.quota_transfers where id = $1`, [res.transfer_id]);
    expect(t).toEqual({ from_user: members.B, to_user: members.C, amount_mg: g(50) });
    const ledger = await db.sql(`select entry_type, from_user, to_user from public.filament_ledger where reference_id = $1`, [res.transfer_id]);
    expect(ledger).toEqual([{ entry_type: "quota_transfer", from_user: members.B, to_user: members.C }]);
    await db.assertInvariants(spool);
  });

  it("cannot exceed available quota or spend reserved filament", async () => {
    const { householdId, members, spool } = await setup();
    await db.printQueued(householdId, members.B, spool, 200);
    await expectError(db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: g(51) }), "INSUFFICIENT_QUOTA");
    await db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: g(50) });
    await expectError(db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: 1 }), "INSUFFICIENT_QUOTA");
    await expectError(db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.B, p_amount_mg: 1 }), "yourself");
    await expectError(db.rpc(members.B, "transfer_quota", { p_spool: spool, p_to: members.C, p_amount_mg: -5 }), "positive");
  });

  it("transfer requests are executed only when the giver approves", async () => {
    const { members, spool } = await setup();
    const reqId = await db.rpc<string>(members.B, "create_quota_request", { p_spool: spool, p_kind: "transfer", p_amount_mg: g(30), p_recipient: members.C });
    await expectError(db.rpc(members.D, "resolve_quota_request", { p_request: reqId, p_approve: true }), "Only the person asked");
    await db.rpc(members.C, "resolve_quota_request", { p_request: reqId, p_approve: true });
    const q = await db.quotas(spool);
    expect(q[members.B].available_mg).toBe(g(280));
    expect(q[members.C].available_mg).toBe(g(220));
  });
});

describe("print lifecycle", () => {
  it("reserves on queue, keeps the reservation while printing and consumes on completion", async () => {
    const { householdId, members, spool, printerId } = await setup();
    const job = await db.rpc<{ id: string; status: string }>(members.B, "create_print_job", {
      p_household: householdId, p_job: { name: "Planter", spool_id: spool, manual_weight_g: 42.6, status: "draft", printer_id: printerId },
    });
    expect(job.status).toBe("draft");
    expect((await db.quotas(spool))[members.B].reserved_mg).toBe(0);

    await db.rpc(members.B, "queue_print_job", { p_job: job.id });
    let q = await db.quotas(spool);
    expect(q[members.B]).toMatchObject({ available_mg: g(207.4), reserved_mg: g(42.6) });

    const started = await db.rpc<{ status: string; started_at: string }>(members.B, "start_print_job", { p_job: job.id });
    expect(started.status).toBe("printing");
    expect(started.started_at).toBeTruthy();

    const done = await db.rpc<{ status: string; settled_mg: number; settlement_method: string }>(members.B, "complete_print_job", {
      p_job: job.id, p_actual_weight_g: 40, p_settlement_method: "measured",
    });
    expect(done).toMatchObject({ status: "completed", settled_mg: g(40), settlement_method: "measured" });
    q = await db.quotas(spool);
    expect(q[members.B]).toMatchObject({ available_mg: g(210), reserved_mg: 0, consumed_mg: g(40) });
    expect((await db.spoolRow(spool)).remaining_mg).toBe(g(960));
    await db.assertInvariants(spool);
  });

  it("refuses queueing without enough quota and never overdrafts", async () => {
    const { householdId, members, spool } = await setup();
    await expectError(db.printQueued(householdId, members.B, spool, 250.001), "INSUFFICIENT_QUOTA");
    await db.printQueued(householdId, members.B, spool, 250);
    expect((await db.quotas(spool))[members.B].available_mg).toBe(0);
    await expectError(db.printCompleted(householdId, members.B, spool, 1), "INSUFFICIENT_QUOTA");
  });

  it("serialises simultaneous reservations so the quota is never over-committed", async () => {
    const { householdId, members, spool } = await setup();
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () => db.printQueued(householdId, members.B, spool, 60)),
    );
    const ok = attempts.filter((a) => a.status === "fulfilled").length;
    expect(ok).toBe(4); // 4 × 60 g = 240 g ≤ 250 g; the 5th would exceed
    const q = await db.quotas(spool);
    expect(q[members.B]).toMatchObject({ reserved_mg: g(240), available_mg: g(10) });
    await db.assertInvariants(spool);
  });

  it("cannot complete twice, and idempotent retries return the original result", async () => {
    const { householdId, members, spool } = await setup();
    const job = await db.printQueued(householdId, members.B, spool, 50);
    const key = "complete-" + job.id;
    const first = await db.rpc<{ settled_mg: number }>(members.B, "complete_print_job", { p_job: job.id, p_idempotency_key: key });
    const retry = await db.rpc<{ settled_mg: number }>(members.B, "complete_print_job", { p_job: job.id, p_idempotency_key: key });
    expect(retry).toEqual(first);
    await expectError(db.rpc(members.B, "complete_print_job", { p_job: job.id }), "INVALID_TRANSITION");

    // Concurrent duplicate completions: exactly one succeeds.
    const job2 = await db.printQueued(householdId, members.B, spool, 50);
    const results = await Promise.allSettled([
      db.rpc(members.B, "complete_print_job", { p_job: job2.id }),
      db.rpc(members.B, "complete_print_job", { p_job: job2.id }),
      db.rpc(members.B, "complete_print_job", { p_job: job2.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db.quotas(spool))[members.B].consumed_mg).toBe(g(100));
    await db.assertInvariants(spool);
  });

  it("settles failed prints as waste and releases the unused reservation", async () => {
    const { householdId, members, spool, printerId } = await setup();
    const job = await db.printQueued(householdId, members.C, spool, 80, { printer_id: printerId });
    await db.rpc(members.C, "start_print_job", { p_job: job.id });
    const failed = await db.rpc<{ status: string; settled_mg: number; settlement_method: string; failure_percent: string }>(members.C, "fail_print_job", {
      p_job: job.id, p_mode: "percentage", p_percent: 25, p_reason: "Spaghetti",
    });
    expect(failed).toMatchObject({ status: "failed", settled_mg: g(20), settlement_method: "percentage" });
    const q = await db.quotas(spool);
    expect(q[members.C]).toMatchObject({ waste_mg: g(20), consumed_mg: 0, reserved_mg: 0, available_mg: g(230) });
    await db.assertInvariants(spool);

    const job2 = await db.printQueued(householdId, members.C, spool, 30, { printer_id: printerId });
    await db.rpc(members.C, "start_print_job", { p_job: job2.id });
    await db.rpc(members.C, "fail_print_job", { p_job: job2.id, p_mode: "measured", p_consumed_weight_g: 12.3 });
    expect((await db.quotas(spool))[members.C].waste_mg).toBe(g(32.3));
    await expectError(db.rpc(members.C, "fail_print_job", { p_job: job2.id, p_mode: "measured", p_consumed_weight_g: 1 }), "INVALID_TRANSITION");
  });

  it("cancels before printing by releasing everything, and requires settlement after starting", async () => {
    const { householdId, members, spool, printerId } = await setup();
    const job = await db.printQueued(householdId, members.D, spool, 70, { printer_id: printerId });
    await db.rpc(members.D, "cancel_print_job", { p_job: job.id });
    expect((await db.quotas(spool))[members.D]).toMatchObject({ available_mg: g(250), reserved_mg: 0 });

    const job2 = await db.printQueued(householdId, members.D, spool, 70, { printer_id: printerId });
    await db.rpc(members.D, "start_print_job", { p_job: job2.id });
    await expectError(db.rpc(members.D, "cancel_print_job", { p_job: job2.id }), "SETTLEMENT_REQUIRED");
    await db.rpc(members.D, "cancel_print_job", { p_job: job2.id, p_consumed_weight_g: 5 });
    expect((await db.quotas(spool))[members.D]).toMatchObject({ available_mg: g(245), reserved_mg: 0, waste_mg: g(5) });
    await db.assertInvariants(spool);
  });

  it("prevents two simultaneous prints on the same printer", async () => {
    const { householdId, members, spool, printerId } = await setup();
    const j1 = await db.printQueued(householdId, members.B, spool, 10, { printer_id: printerId });
    const j2 = await db.printQueued(householdId, members.C, spool, 10, { printer_id: printerId });
    await db.rpc(members.B, "start_print_job", { p_job: j1.id });
    await expectError(db.rpc(members.C, "start_print_job", { p_job: j2.id }), "PRINTER_BUSY");
    await db.rpc(members.B, "complete_print_job", { p_job: j1.id });
    await db.rpc(members.C, "start_print_job", { p_job: j2.id });
  });

  it("requires explicit handling when actual usage exceeds the estimate", async () => {
    const { householdId, owner, members, spool } = await setup();
    const job = await db.printQueued(householdId, members.B, spool, 200);
    // 300 g actual: 200 reserved + 50 available < 300 → own quota cannot cover it.
    await expectError(
      db.rpc(members.B, "complete_print_job", { p_job: job.id, p_actual_weight_g: 300 }),
      "INSUFFICIENT_QUOTA_FOR_OVERAGE",
    );
    await expectError(
      db.rpc(members.B, "complete_print_job", { p_job: job.id, p_actual_weight_g: 300, p_overage_strategy: "household" }),
      "Only an administrator",
    );
    // Admin settles it, sharing the 50 g shortfall across the household proportionally.
    await db.rpc(owner, "complete_print_job", { p_job: job.id, p_actual_weight_g: 300, p_settlement_method: "measured", p_overage_strategy: "household" });
    const q = await db.quotas(spool);
    expect(q[members.B]).toMatchObject({ consumed_mg: g(300), available_mg: 0 });
    // A, C, D each funded a third of 50 g (largest remainder ⇒ 16,667 / 16,667 / 16,666 mg).
    const funded = [members.A, members.C, members.D].map((u) => g(250) - q[u].available_mg).sort();
    expect(funded.reduce((a, b) => a + b, 0)).toBe(g(50));
    expect((await db.spoolRow(spool)).remaining_mg).toBe(g(700));
    await db.assertInvariants(spool);

    // Within own quota, an overage is just deducted.
    const job2 = await db.printQueued(householdId, members.C, spool, 20);
    await db.rpc(members.C, "complete_print_job", { p_job: job2.id, p_actual_weight_g: 25 });
    expect((await db.quotas(spool))[members.C].consumed_mg).toBe(g(25));
  });

  it("records retrospective prints directly and supports inventory-gain reconciliation", async () => {
    const { householdId, owner, members, spool } = await setup();
    const job = await db.printCompleted(householdId, members.B, spool, 60);
    expect(job).toMatchObject({ status: "completed", retrospective: true, settled_mg: g(60) });
    // An admin can record a print that used more than the books say exists.
    await db.rpc(owner, "create_print_job", {
      p_household: householdId,
      p_job: { name: "Big helmet", spool_id: spool, manual_weight_g: 100, status: "completed", actual_weight_g: 300, overage_strategy: "inventory_gain" },
    });
    const q = await db.quotas(spool);
    expect(q[owner]).toMatchObject({ consumed_mg: g(300), available_mg: 0 });
    const adj = await db.sql<{ amount_mg: number }>(`select amount_mg from public.filament_ledger where spool_id = $1 and entry_type = 'inventory_adjustment'`, [spool]);
    expect(adj).toEqual([{ amount_mg: g(50) }]);
    await db.assertInvariants(spool);
  });

  it("repeats a historical print as a new job with its own reservation", async () => {
    const { householdId, members, spool } = await setup();
    const original = await db.printCompleted(householdId, members.B, spool, 30, "Hook") as { id: string };
    const repeat = await db.rpc<{ id: string; status: string; repeat_of: string; estimate_mg: number }>(members.C, "repeat_print_job", { p_job: original.id });
    expect(repeat).toMatchObject({ status: "queued", repeat_of: original.id, estimate_mg: g(30) });
    expect(repeat.id).not.toBe(original.id);
    const q = await db.quotas(spool);
    expect(q[members.C].reserved_mg).toBe(g(30));
    expect(q[members.B].consumed_mg).toBe(g(30));
  });

  it("only the owner or an admin can drive a print", async () => {
    const { householdId, owner, members, spool } = await setup();
    const job = await db.printQueued(householdId, members.B, spool, 10);
    await expectError(db.rpc(members.C, "cancel_print_job", { p_job: job.id }), "Only the print owner");
    await db.rpc(owner, "cancel_print_job", { p_job: job.id });
  });
});

describe("analysis-backed estimates (metadata submitted by the browser)", () => {
  it("recalculates mass for the selected spool and flags slicer mismatches", async () => {
    const { householdId, members, spool } = await setup();
    // Slicer reported 12.4 g for 4,157.4 mm of 1.75 mm filament (PLA @ 1.24): consistent → slicer mass used.
    const job = await submitPrint(db, members.B, householdId, spool, { content: "benchy-v1" });
    expect(job).toMatchObject({ estimate_mg: 12400, estimate_method: "metadata_mass", estimate_origin: "browser_analysis", estimate_confidence: "high" });

    // Same metadata on a much denser spool: the database recalculates from length × density.
    const dense = await db.spool(householdId, members.A, { name: "Dense", density_g_cm3: 1.5 });
    const j2 = await submitPrint(db, members.C, householdId, dense, { content: "benchy-v1" });
    expect(j2.estimate_method).toBe("metadata_length");
    expect(j2.estimate_flags).toEqual(["slicer_mass_mismatch"]);
    expect(j2.estimate_mg).toBe(Math.round(3.14159265358979 * 0.875 ** 2 * 4157.4 * 1.5));
    // Identical file → one artifact and one analysis snapshot, two print jobs.
    expect(j2.artifact_id).toBe(job.artifact_id);
    expect(j2.analysis_id).toBe(job.analysis_id);
  });

  it("requires a manual weight for files flagged for review (e.g. multi-material)", async () => {
    const { householdId, members, spool } = await setup();
    await expectError(
      submitPrint(db, members.B, householdId, spool, { analysis: { method: "extrusion", length_source: "extrusion", reported_mass_g: null, tool_count: 2, requires_review: true } }),
      "MANUAL_ESTIMATE_REQUIRED",
    );
    // Even if a client claims requires_review = false, two tools force review.
    await expectError(
      submitPrint(db, members.B, householdId, spool, { analysis: { tool_count: 2, requires_review: false } }),
      "MANUAL_ESTIMATE_REQUIRED",
    );
    const job = await submitPrint(db, members.B, householdId, spool, { analysis: { tool_count: 2 }, job: { manual_weight_g: 15 } });
    expect(job).toMatchObject({ estimate_method: "manual", estimate_origin: "manual", estimate_mg: 15000 });
  });
});

describe("physical weight reconciliation", () => {
  it("shows a discrepancy and distributes unexplained loss proportionally", async () => {
    const { householdId, owner, members, spool } = await setup();
    await db.printQueued(householdId, members.B, spool, 100);
    // Records say 1000 g; scale says 960 g net. 40 g unexplained, reserved 100 g protected.
    const res = await db.rpc<{ discrepancy_mg: number }>(owner, "reconcile_spool", {
      p_spool: spool, p_measured_net_g: 960, p_measured_gross_g: null, p_strategy: "proportional",
    });
    expect(res.discrepancy_mg).toBe(g(-40));
    const q = await db.quotas(spool);
    expect(q[members.B].reserved_mg).toBe(g(100));
    const lost = Object.values(q).reduce((a, r) => a + r.loss_mg, 0);
    expect(lost).toBe(g(40));
    expect((await db.spoolRow(spool)).remaining_mg).toBe(g(960));
    await db.assertInvariants(spool);
  });

  it("supports gross weight minus empty spool, member assignment, and recovered filament", async () => {
    const { householdId, owner, members } = await setup();
    const spool = await db.spool(householdId, owner, { empty_spool_weight_g: 180 });
    await db.rpc(owner, "reconcile_spool", {
      p_spool: spool, p_measured_net_g: null, p_measured_gross_g: 1170, p_strategy: "assign_member", p_member: members.C,
    });
    let q = await db.quotas(spool);
    expect(q[members.C]).toMatchObject({ available_mg: g(240), loss_mg: g(10) });

    await expectError(
      db.rpc(owner, "reconcile_spool", { p_spool: spool, p_measured_net_g: 1000, p_measured_gross_g: null, p_strategy: "proportional" }),
      "unallocated pool",
    );
    await db.rpc(owner, "reconcile_spool", { p_spool: spool, p_measured_net_g: 1000, p_measured_gross_g: null, p_strategy: "unallocated_gain" });
    expect(await db.balance(spool, "unallocated")).toBe(g(10));
    q = await db.quotas(spool);
    expect(q[members.C].loss_mg).toBe(g(10)); // history not rewritten
    const recs = await db.sql(`select strategy, discrepancy_mg from public.reconciliation_records where spool_id = $1 order by created_at`, [spool]);
    expect(recs).toEqual([
      { strategy: "assign_member", discrepancy_mg: g(-10) },
      { strategy: "unallocated_gain", discrepancy_mg: g(10) },
    ]);
    await db.assertInvariants(spool);
  });

  it("refuses losses larger than the unreserved pool and non-admin reconciliation", async () => {
    const { householdId, owner, members, spool } = await setup();
    await db.printQueued(householdId, members.B, spool, 200);
    await expectError(
      db.rpc(owner, "reconcile_spool", { p_spool: spool, p_measured_net_g: 100, p_measured_gross_g: null, p_strategy: "proportional" }),
      "LOSS_EXCEEDS_UNRESERVED",
    );
    await expectError(
      db.rpc(members.B, "reconcile_spool", { p_spool: spool, p_measured_net_g: 990, p_measured_gross_g: null, p_strategy: "proportional" }),
      "Administrator permission required",
    );
  });
});

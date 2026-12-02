"use server";

import type { ActionResult } from "@/lib/errors";
import type { SubmittedAnalysis } from "@/lib/gcode/submission";
import { callRpc } from "@/lib/rpc";
import { supabaseServer } from "@/lib/supabase/server";

export interface PrintSubmission {
  householdId: string;
  /** File identity only — the file itself never leaves the device. */
  artifact: {
    sha256: string; original_filename: string; size_bytes: number; format: "gcode"; thumbnail?: { mime: string; base64: string };
    /** Print settings of Spoolroom-generated G-code (settings only). */
    slice_config?: unknown; slice_config_hash?: string;
  } | null;
  analysis: SubmittedAnalysis | null;
  job: {
    name: string;
    description?: string | null;
    source_url?: string | null;
    notes?: string | null;
    spool_id: string;
    printer_id?: string | null;
    status: "draft" | "queued" | "completed";
    manual_weight_g?: number | null;
    actual_weight_g?: number | null;
    settlement_method?: "measured" | "corrected" | "manual";
    overage_strategy?: string;
    repeat_of?: string | null;
  };
  idempotencyKey: string;
}

/**
 * Sends structured print metadata to the database. The database validates every field,
 * recalculates filament mass for the chosen spool and does all accounting.
 */
export async function submitPrint(input: PrintSubmission): Promise<ActionResult<{ id: string }>> {
  const job = Object.fromEntries(Object.entries(input.job).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const submission: Record<string, unknown> = { job };
  if (input.artifact) submission.artifact = input.artifact;
  if (input.analysis) submission.analysis = input.analysis;
  // Guard against accidentally sending large payloads (e.g. file contents) from the client.
  if (JSON.stringify(submission).length > 100_000) return { ok: false, error: "Print details are unexpectedly large." };
  let res = await callRpc("submit_print", { p_household: input.householdId, p_submission: submission as never, p_idempotency_key: input.idempotencyKey });
  // A database without the slice_config migration rejects the field: register without it
  // rather than fail (the print and its accounting don't depend on the stored settings).
  if (!res.ok && input.artifact?.slice_config && /unknown field artifact\.slice_config/.test(res.error)) {
    const { slice_config: _c, slice_config_hash: _h, ...artifact } = input.artifact;
    void _c; void _h;
    res = await callRpc("submit_print", { p_household: input.householdId, p_submission: { ...submission, artifact } as never, p_idempotency_key: input.idempotencyKey });
  }
  if (!res.ok) return res;
  return { ok: true, data: { id: (res.data as { id: string }).id } };
}

export async function queuePrint(jobId: string) {
  return callRpc("queue_print_job", { p_job: jobId }, { idempotent: true });
}
export async function unqueuePrint(jobId: string) {
  return callRpc("unqueue_print_job", { p_job: jobId }, { idempotent: true });
}
export async function startPrint(jobId: string, printerId: string | null) {
  return callRpc("start_print_job", { p_job: jobId, p_printer: printerId ?? undefined }, { idempotent: true });
}
export async function completePrint(jobId: string, actualG: number | null, method: "measured" | "corrected" | "manual" | null, strategy: string, key: string) {
  return callRpc("complete_print_job", {
    p_job: jobId,
    p_actual_weight_g: actualG as number,
    p_settlement_method: method ?? undefined,
    p_overage_strategy: strategy,
    p_idempotency_key: key,
  });
}
export async function failPrint(jobId: string, mode: "percentage" | "estimated" | "measured", percent: number | null, grams: number | null, reason: string | null, strategy: string, key: string) {
  return callRpc("fail_print_job", {
    p_job: jobId,
    p_mode: mode,
    p_percent: percent as number,
    p_consumed_weight_g: grams as number,
    p_reason: reason ?? undefined,
    p_overage_strategy: strategy,
    p_idempotency_key: key,
  });
}
export async function cancelPrint(jobId: string, grams: number | null, reason: string | null, key: string) {
  return callRpc("cancel_print_job", { p_job: jobId, p_consumed_weight_g: grams as number, p_reason: reason ?? undefined, p_idempotency_key: key });
}
export async function repeatPrint(jobId: string, status: "draft" | "queued", spoolId: string | null) {
  return callRpc("repeat_print_job", { p_job: jobId, p_status: status, p_spool: spoolId ?? undefined }, { idempotent: true });
}
export async function reassignPrint(jobId: string, owner: string) {
  return callRpc("reassign_print_job", { p_job: jobId, p_new_owner: owner }, { idempotent: true });
}
export async function renamePrint(jobId: string, name: string, description: string | null) {
  const supabase = await supabaseServer();
  const { error } = await supabase.from("print_jobs").update({ name, description }).eq("id", jobId);
  if (error) return { ok: false as const, error: error.message };
  return { ok: true as const };
}

/** Previous prints of the same G-code (matched by content hash only — the hash, never the file, is sent). */
export async function findPreviousPrints(householdId: string, sha256: string) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return [];
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("print_jobs")
    .select("id, name, owner_id, status, created_at, print_artifacts!inner(content_sha256)")
    .eq("household_id", householdId)
    .eq("print_artifacts.content_sha256", sha256)
    .order("created_at", { ascending: false })
    .limit(5);
  return (data ?? []).map((j) => ({ id: j.id, name: j.name, owner_id: j.owner_id, status: j.status, created_at: j.created_at }));
}

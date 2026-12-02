"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/lib/errors";
import { callRpc, num, str } from "@/lib/rpc";
import { supabaseServer } from "@/lib/supabase/server";

export async function createSpool(householdId: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  const net = num(form, "net_weight_g");
  const name = str(form, "name");
  if (!name) return { ok: false, error: "Give the spool a name." };
  if (!net || net <= 0) return { ok: false, error: "Enter the net filament weight." };
  const remaining = num(form, "remaining_weight_g");
  const price = num(form, "purchase_price");
  const override = form.get("sharing") === "override";
  const excluded = form.getAll("excluded").map(String);
  const payload: Record<string, unknown> = {
    name,
    brand: str(form, "brand"),
    material_id: str(form, "material_id"),
    material_name: str(form, "material_name"),
    color_name: str(form, "color_name"),
    color_hex: str(form, "color_hex") ?? "#ff4f12",
    diameter_mm: num(form, "diameter_mm") ?? 1.75,
    density_g_cm3: num(form, "density_g_cm3"),
    net_weight_g: net,
    remaining_weight_g: remaining ?? net,
    empty_spool_weight_g: num(form, "empty_spool_weight_g"),
    purchase_date: str(form, "purchase_date"),
    purchase_price_cents: price != null ? Math.round(price * 100) : null,
    purchased_by: str(form, "purchased_by"),
    storage_location: str(form, "storage_location"),
    notes: str(form, "notes"),
    // Without an explicit override the database applies the household defaults.
    ...(override ? { allocation_mode: "equal", excluded_user_ids: excluded, redistribution_policy: str(form, "redistribution_policy") ?? "reset" } : {}),
  };
  for (const k of Object.keys(payload)) if (payload[k] === null) delete payload[k];
  const res = await callRpc("create_spool", { p_household: householdId, p_spool: payload as never, p_idempotency_key: str(form, "idempotency_key") ?? undefined }, { revalidate: ["/"] });
  if (!res.ok) return res;
  if (form.get("load_printer")) {
    await callRpc("load_spool", { p_printer: String(form.get("load_printer")), p_spool: (res.data as { spool_id: string }).spool_id });
  }
  redirect(`/filament/${(res.data as { spool_id: string }).spool_id}`);
}

export async function duplicateSpool(spoolId: string): Promise<ActionResult> {
  const res = await callRpc("duplicate_spool", { p_spool: spoolId }, { idempotent: true });
  if (!res.ok) return res;
  redirect(`/filament/${(res.data as { spool_id: string }).spool_id}`);
}

export async function updateSpoolDetails(spoolId: string, _: ActionResult | null, form: FormData): Promise<ActionResult> {
  const supabase = await supabaseServer();
  const price = num(form, "purchase_price");
  const empty = num(form, "empty_spool_weight_g");
  const { error, count } = await supabase
    .from("filament_spools")
    .update(
      {
        name: str(form, "name") ?? undefined,
        brand: str(form, "brand"),
        color_name: str(form, "color_name"),
        color_hex: str(form, "color_hex") ?? undefined,
        storage_location: str(form, "storage_location"),
        notes: str(form, "notes"),
        purchase_date: str(form, "purchase_date"),
        purchase_price_cents: price != null ? Math.round(price * 100) : null,
        empty_spool_mg: empty != null ? Math.round(empty * 1000) : null,
      },
      { count: "exact" },
    )
    .eq("id", spoolId);
  if (error) return { ok: false, error: error.message };
  if (!count) return { ok: false, error: "Only an administrator or the person who added this spool can edit it." };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}

export async function setSpoolStatus(spoolId: string, status: "stored" | "archived" | "partially_used" | "empty") {
  const supabase = await supabaseServer();
  const { error, count } = await supabase.from("filament_spools").update({ status }, { count: "exact" }).eq("id", spoolId);
  if (error) return { ok: false as const, error: error.message };
  if (!count) return { ok: false as const, error: "You can't change this spool." };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function loadSpool(printerId: string, spoolId: string | null) {
  return callRpc("load_spool", { p_printer: printerId, p_spool: spoolId as string });
}

export type RedistributionVariant = "reset" | "preserve" | "preserve_best_effort";

export async function previewAllocation(spoolId: string, mode: "equal" | "custom" | "percentage", targets: Record<string, number> | null, holdbackMg: number, policy?: RedistributionVariant) {
  return callRpc("preview_allocation", { p_spool: spoolId, p_mode: mode, p_targets: targets as never, p_holdback_mg: holdbackMg, p_policy: policy }, { revalidate: [] });
}

export async function applyAllocation(spoolId: string, mode: "equal" | "custom" | "percentage", targets: Record<string, number> | null, holdbackMg: number, expectedVersion: number, policy?: RedistributionVariant) {
  return callRpc("apply_allocation", { p_spool: spoolId, p_mode: mode, p_targets: targets as never, p_holdback_mg: holdbackMg, p_expected_version: expectedVersion, p_policy: policy }, { idempotent: true });
}

export async function setRedistributionPolicy(spoolId: string, policy: "reset" | "preserve_transfers") {
  return callRpc("set_redistribution_policy", { p_spool: spoolId, p_policy: policy });
}

export async function dismissReview(reviewId: string) {
  return callRpc("dismiss_allocation_review", { p_review: reviewId });
}

export async function setEligibility(spoolId: string, userId: string, eligible: boolean) {
  return callRpc("set_spool_eligibility", { p_spool: spoolId, p_user: userId, p_eligible: eligible }, { idempotent: true });
}

export async function transferQuota(spoolId: string, to: string, grams: number, note: string | null) {
  if (!(grams > 0)) return { ok: false as const, error: "Enter an amount above zero." };
  return callRpc("transfer_quota", { p_spool: spoolId, p_to: to, p_amount_mg: Math.round(grams * 1000), p_note: note ?? undefined }, { idempotent: true });
}

export async function reconcileSpool(spoolId: string, input: { netG?: number | null; grossG?: number | null; strategy: string; member?: string | null; note?: string | null; expectedVersion: number }) {
  return callRpc(
    "reconcile_spool",
    {
      p_spool: spoolId,
      p_measured_net_g: (input.netG ?? null) as number,
      p_measured_gross_g: (input.grossG ?? null) as number,
      p_strategy: input.strategy,
      p_member: (input.member ?? undefined) as string,
      p_note: input.note ?? undefined,
      p_expected_version: input.expectedVersion,
    },
    { idempotent: true },
  );
}

export async function requestQuota(spoolId: string, kind: "transfer" | "allocation" | "settlement", grams: number, recipient: string | null, jobId: string | null, message: string | null) {
  return callRpc("create_quota_request", {
    p_spool: spoolId,
    p_kind: kind,
    p_amount_mg: Math.max(1, Math.round(grams * 1000)),
    p_recipient: recipient ?? undefined,
    p_print_job: jobId ?? undefined,
    p_message: message ?? undefined,
  });
}

export async function resolveRequest(requestId: string, approve: boolean) {
  return callRpc("resolve_quota_request", { p_request: requestId, p_approve: approve }, { idempotent: true });
}

export async function saveMaterial(householdId: string, id: string | null, name: string, baseType: string, density: number) {
  const supabase = await supabaseServer();
  const row = { name, base_type: baseType, density_g_cm3: density };
  const { error } = id
    ? await supabase.from("filament_materials").update(row).eq("id", id)
    : await supabase.from("filament_materials").insert({ ...row, household_id: householdId });
  if (error) return { ok: false as const, error: error.code === "23505" ? "A material with that name already exists." : error.message };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/settings");
  return { ok: true as const };
}

export async function createPrinter(householdId: string, name: string, model: string | null) {
  return callRpc("create_printer", { p_household: householdId, p_name: name, p_model: model ?? undefined });
}

export async function updatePrinterProfile(printerId: string, p: { name: string; model: string | null; bedX: number; bedY: number; maxZ: number; nozzleMm: number; origin: "front_left" | "center" }) {
  return callRpc("update_printer_profile", {
    p_printer: printerId, p_name: p.name, p_model: p.model ?? "", p_bed_x: Math.round(p.bedX), p_bed_y: Math.round(p.bedY),
    p_max_z: Math.round(p.maxZ), p_nozzle_mm: p.nozzleMm, p_origin: p.origin,
  }, { revalidate: ["/settings", "/studio"] });
}

export async function setPrinterStatus(printerId: string, status: "idle" | "maintenance" | "offline", note: string | null) {
  const supabase = await supabaseServer();
  const { error } = await supabase.from("printers").update({ manual_status: status, status_note: note }).eq("id", printerId);
  if (error) return { ok: false as const, error: error.message };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function saveHouseholdDefaults(householdId: string, input: { mode: "equal" | "percentage"; policy: "reset" | "preserve_transfers"; excluded: string[]; percentages: Record<string, number> }) {
  return callRpc("set_household_allocation_defaults", {
    p_household: householdId,
    p_mode: input.mode,
    p_policy: input.policy,
    p_excluded_user_ids: input.excluded,
    p_percentages: input.percentages as never,
  }, { revalidate: ["/household", "/filament/new"] });
}

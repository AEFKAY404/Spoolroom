import "server-only";
import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";

export type SpoolRow = {
  id: string;
  name: string;
  brand: string | null;
  material_name: string;
  material_id: string | null;
  color_name: string | null;
  color_hex: string;
  diameter_mm: number;
  density_g_cm3: number;
  initial_net_mg: number;
  empty_spool_mg: number | null;
  remaining_mg: number;
  ledger_version: number;
  status: "new" | "partially_used" | "active" | "stored" | "empty" | "archived";
  storage_location: string | null;
  notes: string | null;
  purchase_date: string | null;
  purchase_price_cents: number | null;
  purchased_by: string | null;
  created_by: string;
  created_at: string;
  spool_allocation_policies: { mode: "equal" | "custom" | "percentage"; holdback_mg: number; redistribution_policy: string } | null;
};

const SPOOL_COLS =
  "id, name, brand, material_name, material_id, color_name, color_hex, diameter_mm, density_g_cm3, initial_net_mg, empty_spool_mg, remaining_mg, ledger_version, status, storage_location, notes, purchase_date, purchase_price_cents, purchased_by, created_by, created_at, spool_allocation_policies(mode, holdback_mg, redistribution_policy)";

export const getSpools = cache(async (householdId: string, includeArchived = false) => {
  const supabase = await supabaseServer();
  let q = supabase.from("filament_spools").select(SPOOL_COLS).eq("household_id", householdId).order("created_at");
  if (!includeArchived) q = q.neq("status", "archived");
  const { data } = await q;
  return (data ?? []) as unknown as SpoolRow[];
});

export async function getSpool(id: string) {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("filament_spools").select(SPOOL_COLS).eq("id", id).maybeSingle();
  return data as unknown as SpoolRow | null;
}

export type QuotaRow = {
  spool_id: string;
  user_id: string;
  eligible: boolean;
  available_mg: number;
  reserved_mg: number;
  consumed_mg: number;
  waste_mg: number;
  loss_mg: number;
};

export const getQuotas = cache(async (householdId: string) => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("member_spool_quotas")
    .select("spool_id, user_id, eligible, available_mg, reserved_mg, consumed_mg, waste_mg, loss_mg")
    .eq("household_id", householdId);
  return (data ?? []) as QuotaRow[];
});

export const getUnallocated = cache(async (householdId: string) => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("spool_balances")
    .select("spool_id, balance_mg, filament_spools!inner(household_id)")
    .eq("account", "unallocated")
    .eq("filament_spools.household_id", householdId);
  return new Map((data ?? []).map((r) => [r.spool_id, r.balance_mg as number]));
});

export const getPrinters = cache(async (householdId: string) => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("printers")
    .select("id, name, model, manual_status, status_note, provider, loaded_spool_id, archived_at, build_volume_mm, nozzle_diameter_mm, bed_origin")
    .eq("household_id", householdId)
    .is("archived_at", null)
    .order("created_at");
  return data ?? [];
});

export type JobRow = {
  id: string;
  name: string;
  status: "draft" | "queued" | "printing" | "completed" | "failed" | "cancelled";
  owner_id: string;
  spool_id: string;
  printer_id: string | null;
  artifact_id: string | null;
  analysis_id: string | null;
  description: string | null;
  source_url: string | null;
  source_platform: string | null;
  estimate_origin: "browser_analysis" | "server_analysis" | "manual";
  estimate_mg: number;
  estimate_method: string;
  estimate_confidence: string;
  estimate_flags: string[];
  estimated_duration_s: number | null;
  settled_mg: number | null;
  settlement_method: string | null;
  failure_percent: number | null;
  failure_reason: string | null;
  retrospective: boolean;
  repeat_of: string | null;
  notes: string | null;
  created_at: string;
  queued_at: string | null;
  started_at: string | null;
  finished_at: string | null;
};

const JOB_COLS =
  "id, name, status, owner_id, spool_id, printer_id, artifact_id, analysis_id, description, source_url, source_platform, estimate_origin, estimate_mg, estimate_method, estimate_confidence, estimate_flags, estimated_duration_s, settled_mg, settlement_method, failure_percent, failure_reason, retrospective, repeat_of, notes, created_at, queued_at, started_at, finished_at";

export const getActiveJobs = cache(async (householdId: string) => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("print_jobs")
    .select(JOB_COLS)
    .eq("household_id", householdId)
    .in("status", ["draft", "queued", "printing"])
    .order("queued_at", { ascending: true, nullsFirst: false })
    .order("created_at");
  return (data ?? []) as unknown as JobRow[];
});

export async function getHistory(householdId: string, opts: { limit?: number; status?: string; owner?: string; spool?: string; q?: string; from?: string } = {}) {
  const supabase = await supabaseServer();
  let q = supabase.from("print_jobs").select(JOB_COLS).eq("household_id", householdId).in("status", ["completed", "failed", "cancelled"]);
  if (opts.status) q = q.eq("status", opts.status as "completed");
  if (opts.owner) q = q.eq("owner_id", opts.owner);
  if (opts.spool) q = q.eq("spool_id", opts.spool);
  if (opts.q) q = q.ilike("name", `%${opts.q.replace(/[%_]/g, "")}%`);
  if (opts.from) q = q.gte("finished_at", opts.from);
  const { data } = await q.order("finished_at", { ascending: false }).limit(opts.limit ?? 200);
  return (data ?? []) as unknown as JobRow[];
}

export async function getJob(id: string) {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("print_jobs").select(JOB_COLS).eq("id", id).maybeSingle();
  return data as unknown as JobRow | null;
}

export const getActivity = cache(async (householdId: string, limit = 12) => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("activity_log")
    .select("id, actor_id, verb, subject_type, subject_id, data, created_at")
    .eq("household_id", householdId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  return data ?? [];
});

export const getMaterials = cache(async (householdId: string) => {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("filament_materials").select("id, name, base_type, density_g_cm3, household_id").eq("household_id", householdId).order("name");
  return data ?? [];
});

export type ArtifactSummary = { id: string; original_filename: string; content_sha256: string | null; file_size_bytes: number | null; thumbnail_mime: string | null; thumbnail_base64: string | null };

/** Small metadata records (and compact thumbnails) for a set of artifacts. */
export async function getArtifacts(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (unique.length === 0) return new Map<string, ArtifactSummary>();
  const supabase = await supabaseServer();
  const { data } = await supabase.from("print_artifacts").select("id, original_filename, content_sha256, file_size_bytes, thumbnail_mime, thumbnail_base64").in("id", unique);
  return new Map((data ?? []).map((a) => [a.id, a as ArtifactSummary]));
}

export function thumbnailSrc(a: ArtifactSummary | undefined | null): string | null {
  if (!a?.thumbnail_base64 || !a.thumbnail_mime || !/^image\/(png|jpeg|webp)$/.test(a.thumbnail_mime)) return null;
  return `data:${a.thumbnail_mime};base64,${a.thumbnail_base64}`;
}

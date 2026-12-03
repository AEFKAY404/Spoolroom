"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { HOUSEHOLD_COOKIE } from "@/lib/context";
import type { ActionResult } from "@/lib/errors";
import { callRpc, str } from "@/lib/rpc";
import { supabaseServer } from "@/lib/supabase/server";

export async function createHousehold(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const name = str(form, "name");
  if (!name) return { ok: false, error: "Give your household a name." };
  const res = await callRpc("create_household", { p_name: name, p_printer_name: str(form, "printer") ?? undefined, p_printer_model: str(form, "printer") ?? undefined });
  if (!res.ok) return res;
  (await cookies()).set(HOUSEHOLD_COOKIE, String(res.data), { path: "/", httpOnly: true, sameSite: "lax", maxAge: 31536000 });
  redirect("/filament/new?first=1");
}

export async function acceptInvitation(token: string): Promise<ActionResult> {
  const res = await callRpc("accept_invitation", { p_token: token }, { idempotent: true });
  if (!res.ok) return res;
  const householdId = (res.data as { household_id: string }).household_id;
  (await cookies()).set(HOUSEHOLD_COOKIE, householdId, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 31536000 });
  redirect("/dashboard");
}

export async function createInvitation(householdId: string, opts: { role: "admin" | "member"; excluded: string[]; maxUses: number; hours: number }) {
  return callRpc("create_invitation", {
    p_household: householdId,
    p_role: opts.role,
    p_excluded_spool_ids: opts.excluded,
    p_max_uses: opts.maxUses,
    p_expires_in_hours: opts.hours,
  }, { revalidate: ["/household"] });
}

export async function revokeInvitation(id: string) {
  return callRpc("revoke_invitation", { p_invitation: id }, { revalidate: ["/household"] });
}

export async function removeMember(householdId: string, userId: string) {
  return callRpc("remove_member", { p_household: householdId, p_user: userId }, { idempotent: true, revalidate: ["/"] });
}

export async function leaveHousehold(householdId: string): Promise<ActionResult> {
  const res = await callRpc("leave_household", { p_household: householdId }, { idempotent: true });
  if (!res.ok) return res;
  (await cookies()).delete(HOUSEHOLD_COOKIE);
  redirect("/dashboard");
}

export async function setMemberRole(householdId: string, userId: string, role: "admin" | "member") {
  return callRpc("set_member_role", { p_household: householdId, p_user: userId, p_role: role }, { revalidate: ["/household"] });
}

export async function transferOwnership(householdId: string, userId: string) {
  return callRpc("transfer_ownership", { p_household: householdId, p_new_owner: userId }, { revalidate: ["/household"] });
}

export async function updateProfile(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const name = str(form, "display_name");
  if (!name || name.length > 60) return { ok: false, error: "Name must be 1–60 characters." };
  const supabase = await supabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub;
  if (!uid) return { ok: false, error: "Not signed in." };
  const update: { display_name: string; avatar_path?: string } = { display_name: name };
  const avatar = form.get("avatar");
  if (avatar instanceof File && avatar.size > 0) {
    if (avatar.size > 2 * 1024 * 1024) return { ok: false, error: "Avatar must be under 2 MB." };
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[avatar.type];
    if (!ext) return { ok: false, error: "Use a PNG, JPEG or WebP image." };
    const path = `${uid}/avatar-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("avatars").upload(path, avatar, { contentType: avatar.type, upsert: true });
    if (error) return { ok: false, error: error.message };
    update.avatar_path = path;
  }
  const { error } = await supabase.from("profiles").update(update).eq("id", uid);
  if (error) return { ok: false, error: error.message };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/", "layout");
  return { ok: true, message: "Profile saved." };
}

export async function renameHousehold(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  const id = str(form, "household_id");
  const name = str(form, "name");
  const currency = str(form, "currency")?.toUpperCase();
  if (!id || !name) return { ok: false, error: "Name is required." };
  const supabase = await supabaseServer();
  const { error, count } = await supabase.from("households").update({ name, ...(currency ? { currency } : {}) }, { count: "exact" }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (!count) return { ok: false, error: "Only administrators can rename the household." };
  const { revalidatePath } = await import("next/cache");
  revalidatePath("/", "layout");
  return { ok: true, message: "Household updated." };
}

export type InvitationPreview =
  | { state: "signed_out" }
  | { state: "invalid"; reason: string }
  | { state: "valid" | "member"; householdName: string; invitedBy: string; memberCount: number };

/** Looks up an invitation from a token kept in the URL fragment (never in server logs). */
export async function inspectInvitation(token: string): Promise<InvitationPreview> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { state: "invalid", reason: "not_found" };
  const supabase = await supabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return { state: "signed_out" };
  const { data } = await supabase.rpc("get_invitation", { p_token: token });
  const inv = data as { valid: boolean; reason?: string; household_name?: string; invited_by?: string; member_count?: number; already_member?: boolean } | null;
  if (!inv) return { state: "invalid", reason: "not_found" };
  if (inv.already_member) return { state: "member", householdName: inv.household_name ?? "", invitedBy: inv.invited_by ?? "", memberCount: inv.member_count ?? 0 };
  if (!inv.valid) return { state: "invalid", reason: inv.reason ?? "not_found" };
  return { state: "valid", householdName: inv.household_name ?? "", invitedBy: inv.invited_by ?? "", memberCount: inv.member_count ?? 0 };
}

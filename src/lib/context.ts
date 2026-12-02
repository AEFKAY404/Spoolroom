import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";

export const HOUSEHOLD_COOKIE = "sr_household";

// Validated with the dataviz palette checker (light & dark): lightness band, chroma, CVD, contrast.
export const MEMBER_PALETTE = ["#ff4f12", "#2f5bd3", "#c08a00", "#8b46c9", "#138a4a", "#d7347e", "#0e9aa7", "#a0522d"];

export interface Member {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  role: "admin" | "member";
  status: "active" | "left" | "removed";
  joinedAt: string;
  color: string;
}

/** Session + household context for authenticated pages. Deduplicated per request. */
export const getContext = cache(async () => {
  const supabase = await supabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");

  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase.from("profiles").select("id, display_name, avatar_path, accent_hex").eq("id", userId).single(),
    supabase.from("household_members").select("household_id, role, households(id, name, owner_id, currency)").eq("user_id", userId).eq("status", "active"),
  ]);
  const households = (memberships ?? [])
    .map((m) => ({ ...(m.households as unknown as { id: string; name: string; owner_id: string; currency: string }), role: m.role }))
    .filter((h) => h.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  const store = await cookies();
  const preferred = store.get(HOUSEHOLD_COOKIE)?.value;
  const household = households.find((h) => h.id === preferred) ?? households[0] ?? null;

  return {
    supabase,
    userId,
    email: (claims?.claims?.email as string | undefined) ?? "",
    profile: profile ?? { id: userId, display_name: "Maker", avatar_path: null, accent_hex: "#ff4f12" },
    households,
    household,
    isAdmin: household?.role === "admin",
    isOwner: household?.owner_id === userId,
  };
});

/** Like getContext but guarantees a household (redirects to onboarding otherwise). */
export async function getHouseholdContext() {
  const ctx = await getContext();
  if (!ctx.household) redirect("/onboarding");
  return { ...ctx, household: ctx.household };
}

/** Avatars are private: served through an authorising route that issues a short-lived signed URL. */
export function avatarUrl(userId: string, path: string | null | undefined): string | null {
  if (!path) return null;
  return `/api/avatars/${userId}?v=${encodeURIComponent(path.split("/").pop() ?? "")}`;
}

/** Household roster (active and former members) with stable visual colours. */
export const getMembers = cache(async (householdId: string): Promise<Member[]> => {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("household_members")
    .select("user_id, role, status, joined_at, profiles!household_members_user_id_fkey(display_name, avatar_path)")
    .eq("household_id", householdId)
    .order("joined_at");
  return (data ?? []).map((m, i) => {
    const p = m.profiles as unknown as { display_name: string; avatar_path: string | null } | null;
    return {
      userId: m.user_id,
      displayName: p?.display_name ?? "Former member",
      avatarUrl: avatarUrl(m.user_id, p?.avatar_path),
      role: m.role,
      status: m.status,
      joinedAt: m.joined_at,
      color: MEMBER_PALETTE[i % MEMBER_PALETTE.length],
    };
  });
});

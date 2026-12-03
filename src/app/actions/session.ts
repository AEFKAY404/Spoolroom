"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { HOUSEHOLD_COOKIE } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";

export async function switchHousehold(householdId: string) {
  const supabase = await supabaseServer();
  const { data } = await supabase.from("households").select("id").eq("id", householdId).maybeSingle();
  if (!data) return;
  (await cookies()).set(HOUSEHOLD_COOKIE, householdId, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  (await cookies()).delete(HOUSEHOLD_COOKIE);
  redirect("/login");
}

"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Email + password only. Email addresses are unverified identifiers: possession of an
 * address is never treated as proof of identity, and no email is ever sent (no
 * confirmation, OTP, magic link or reset mail). Passwords are hashed by Supabase Auth and
 * never stored in application tables.
 */
export type AuthState = { error?: string; message?: string; email?: string; name?: string };

const MIN_PASSWORD = 8;

const safeNext = (n: FormDataEntryValue | null, fallback = "/dashboard") => {
  const v = typeof n === "string" ? n : "";
  return v.startsWith("/") && !v.startsWith("//") ? v : fallback;
};

export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const parsed = z.object({ email: z.email(), password: z.string().min(1) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // One answer for unknown email and wrong password, so accounts can't be probed.
    const msg = error.code === "invalid_credentials" || error.message === "Invalid login credentials"
      ? "That email and password don't match."
      : error.status === 429 ? "Too many attempts. Wait a minute and try again." : error.message;
    return { error: msg, email: parsed.data.email };
  }
  redirect(safeNext(form.get("next")));
}

export async function signUp(_: AuthState, form: FormData): Promise<AuthState> {
  const parsed = z
    .object({
      name: z.string().trim().min(1, "Tell us your name.").max(60, "Keep your name under 60 characters."),
      email: z.email("Enter a valid email."),
      password: z.string().min(MIN_PASSWORD, `Use at least ${MIN_PASSWORD} characters.`).max(72, "Use at most 72 characters."),
      confirm: z.string(),
    })
    .refine((v) => v.password === v.confirm, { message: "The passwords don't match.", path: ["confirm"] })
    .safeParse(Object.fromEntries(form));
  const keep = { email: String(form.get("email") ?? ""), name: String(form.get("name") ?? "") };
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, ...keep };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { display_name: parsed.data.name } },
  });
  if (error) {
    if (error.code === "user_already_exists" || /already registered/i.test(error.message)) {
      return { error: "There's already an account with this email. Sign in instead.", ...keep };
    }
    if (error.code === "weak_password") return { error: `Choose a stronger password (at least ${MIN_PASSWORD} characters).`, ...keep };
    if (error.status === 429) return { error: "Too many sign-ups from here. Wait a minute and try again.", ...keep };
    return { error: error.message, ...keep };
  }
  if (!data.session) {
    // Only happens if "Confirm email" is switched back on in Supabase. Say so plainly
    // instead of sending people to an inbox that will never receive anything.
    return { error: "Your account was created, but this Spoolroom still requires email confirmation, which isn't set up. Ask whoever runs it to turn off \"Confirm email\" in Supabase.", ...keep };
  }
  // New accounts go straight to household setup, or back to the invitation they came from.
  redirect(safeNext(form.get("next"), "/onboarding"));
}

/**
 * Change password from Settings. The current password is checked first (a fresh
 * sign-in), so an unattended, signed-in browser can't be used to take over the account.
 * Other devices are signed out afterwards.
 */
export async function changePassword(_: AuthState, form: FormData): Promise<AuthState> {
  const current = String(form.get("current") ?? "");
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (!current) return { error: "Enter your current password." };
  if (password.length < MIN_PASSWORD) return { error: `Use at least ${MIN_PASSWORD} characters.` };
  if (password.length > 72) return { error: "Use at most 72 characters." };
  if (password !== confirm) return { error: "The new passwords don't match." };
  if (password === current) return { error: "The new password is the same as the current one." };

  const supabase = await supabaseServer();
  const { data: claims } = await supabase.auth.getClaims();
  const email = claims?.claims?.email as string | undefined;
  if (!email) redirect("/login");
  const { error: verify } = await supabase.auth.signInWithPassword({ email, password: current });
  if (verify) return { error: verify.status === 429 ? "Too many attempts. Wait a minute and try again." : "Your current password isn't right." };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.code === "weak_password" ? `Choose a stronger password (at least ${MIN_PASSWORD} characters).` : error.message };
  await supabase.auth.signOut({ scope: "others" });
  return { message: "Password changed. Other devices have been signed out." };
}

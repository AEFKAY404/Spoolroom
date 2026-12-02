"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { type AuthState, signIn, signUp } from "@/app/actions/auth";
import { Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit";

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const [state, action] = useActionState<AuthState, FormData>(mode === "login" ? signIn : signUp, {});
  const [forgot, setForgot] = useState(false);
  const q = next ? `?next=${encodeURIComponent(next)}` : "";
  const joining = next === "/join";
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <div>
        <h1 className="text-[32px] leading-tight font-semibold tracking-[-0.035em]">{mode === "login" ? "Welcome back" : "Create your account"}</h1>
        <p className="mt-1 text-muted">
          {mode === "login" ? (joining ? "Sign in, then join the household." : "Sign in to your workshop.") : joining ? "Then you'll join the household straight away." : "Then create or join a household."}
        </p>
      </div>
      {state.error && <Notice tone="danger">{state.error}</Notice>}
      {state.message && <Notice tone="ok">{state.message}</Notice>}
      <input type="hidden" name="next" value={next ?? ""} />
      {mode === "signup" && (
        <Field label="Your name" htmlFor="name">
          <Input id="name" name="name" autoComplete="name" required maxLength={60} defaultValue={state.name} />
        </Field>
      )}
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" required defaultValue={state.email} />
      </Field>
      <Field label="Password" htmlFor="password" hint={mode === "signup" ? "At least 8 characters." : undefined}>
        <Input id="password" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "signup" ? 8 : undefined} />
      </Field>
      {mode === "signup" && (
        <Field label="Confirm password" htmlFor="confirm">
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} />
        </Field>
      )}
      <SubmitButton size="lg" pendingText={mode === "login" ? "Signing in…" : "Creating account…"}>
        {mode === "login" ? "Sign in" : "Create account"}
      </SubmitButton>
      {mode === "login" && (
        <div className="text-center text-sm text-muted">
          <button type="button" className="underline underline-offset-4" aria-expanded={forgot} onClick={() => setForgot((v) => !v)}>Forgot your password?</button>
          {forgot && (
            <p className="mt-2 text-left text-[13px]" role="note">
              Spoolroom doesn&apos;t send emails, so there&apos;s no reset link. Ask the person who runs your Spoolroom to set a temporary password for you,
              then change it in Settings. Household admins can&apos;t see or change anyone&apos;s password.
            </p>
          )}
        </div>
      )}
      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          <>New here? <Link className="font-medium text-ink underline underline-offset-4" href={`/signup${q}`}>Create an account</Link></>
        ) : (
          <>Already have an account? <Link className="font-medium text-ink underline underline-offset-4" href={`/login${q}`}>Sign in</Link></>
        )}
      </p>
    </form>
  );
}

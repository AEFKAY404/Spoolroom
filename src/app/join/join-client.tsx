"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { type InvitationPreview, acceptInvitation, inspectInvitation } from "@/app/actions/household";
import { Button, buttonClass } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/empty";
import { Notice } from "@/components/ui/notice";

const KEY = "sr-invite";
const REASONS: Record<string, string> = { expired: "has expired", revoked: "was cancelled", used: "has already been used", not_found: "isn't valid" };

/**
 * Invitation links look like /join#<token>. The fragment never reaches the server,
 * so tokens don't end up in hosting or proxy logs. The token is kept in this tab's
 * sessionStorage while the person signs in or creates an account.
 */
export function JoinFromFragment() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<InvitationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let t = window.location.hash.replace(/^#/, "");
    try {
      if (t) sessionStorage.setItem(KEY, t);
      else t = sessionStorage.getItem(KEY) ?? "";
    } catch {}
    if (window.location.hash) history.replaceState(null, "", "/join");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser-only state once on mount
    setToken(t || null);
    if (!t) {
      setInfo({ state: "invalid", reason: "not_found" });
      return;
    }
    inspectInvitation(t).then(setInfo);
  }, []);

  if (!info) return <div className="flex flex-col gap-3"><Skeleton className="h-4 w-40" /><Skeleton className="h-12 w-64" /></div>;

  if (info.state === "signed_out") {
    return (
      <div className="flex flex-col gap-5">
        <div>
          <p className="label mb-3">You&apos;ve been invited</p>
          <h1 className="text-[40px] leading-none font-semibold tracking-[-0.04em]">Join a household on Spoolroom</h1>
          <p className="mt-3 text-muted">Create an account (or sign in) and you&apos;ll come straight back here to join.</p>
        </div>
        <Link href="/signup?next=/join" className={buttonClass("accent", "lg")}>Create an account</Link>
        <Link href="/login?next=/join" className={buttonClass("secondary", "lg")}>I already have an account</Link>
      </div>
    );
  }
  if (info.state === "invalid") {
    return (
      <div className="flex flex-col gap-5">
        <h1 className="text-4xl font-semibold tracking-tight">This invitation can&apos;t be used</h1>
        <Notice tone="warn">The link {REASONS[info.reason] ?? REASONS.not_found}. Ask the person who invited you for a new one.</Notice>
        <Link href="/dashboard" className={buttonClass("secondary", "lg")}>Go home</Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="label mb-3">{info.invitedBy} invited you to</p>
        <h1 className="text-[44px] leading-none font-semibold tracking-[-0.04em]">{info.householdName}</h1>
        <p className="mt-3 text-muted">{info.memberCount} {info.memberCount === 1 ? "person" : "people"} sharing printers and filament</p>
      </div>
      {info.state === "member" ? (
        <Link href="/dashboard" className={buttonClass("primary", "lg")} onClick={() => { try { sessionStorage.removeItem(KEY); } catch {} }}>You&apos;re already in — open it</Link>
      ) : (
        <>
          <p className="text-sm text-muted">When you join, the household&apos;s shared spools are split again so you get your fair share of the filament nobody has used yet.</p>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button size="lg" variant="accent" disabled={pending || !token} onClick={() => start(async () => {
            try { sessionStorage.removeItem(KEY); } catch {}
            const res = await acceptInvitation(token!);
            if (res && !res.ok) setError(res.error);
          })}>
            {pending ? "Joining…" : `Join ${info.householdName}`}
          </Button>
        </>
      )}
    </div>
  );
}

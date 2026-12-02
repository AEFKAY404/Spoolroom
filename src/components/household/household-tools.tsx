"use client";

import { Check, Copy, Crown, Link2, MoreHorizontal, Shield, UserMinus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createInvitation, leaveHousehold, removeMember, revokeInvitation, setMemberRole, transferOwnership } from "@/app/actions/household";
import { resolveRequest } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string } | void>, after?: () => void) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (res && !res.ok) setError(res.error ?? "Failed");
      else {
        after?.();
        router.refresh();
      }
    });
  return { pending, error, run };
}

export function MemberMenu({ householdId, member, isOwner, viewerIsOwner }: { householdId: string; member: { userId: string; displayName: string; role: "admin" | "member" }; isOwner: boolean; viewerIsOwner: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | "remove" | "owner">(null);
  const { pending, error, run } = useAct();
  return (
    <div className="relative flex flex-col items-end">
      <Button variant="ghost" size="sm" aria-label={`Manage ${member.displayName}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}><MoreHorizontal size={16} /></Button>
      {open && (
        <div className="absolute top-9 right-0 z-20 w-56 rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow)]" onMouseLeave={() => setOpen(false)}>
          {!isOwner && (
            <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => { setOpen(false); run(() => setMemberRole(householdId, member.userId, member.role === "admin" ? "member" : "admin")); }}>
              <Shield size={14} /> {member.role === "admin" ? "Make regular member" : "Make administrator"}
            </button>
          )}
          {viewerIsOwner && !isOwner && (
            <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => { setOpen(false); setConfirm("owner"); }}>
              <Crown size={14} /> Transfer ownership…
            </button>
          )}
          {!isOwner && (
            <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-surface-2" onClick={() => { setOpen(false); setConfirm("remove"); }}>
              <UserMinus size={14} /> Remove from household…
            </button>
          )}
        </div>
      )}
      {error && !confirm && <p role="alert" className="mt-1 max-w-56 text-right text-[12px] text-danger">{error}</p>}
      <Dialog open={confirm === "remove"} onClose={() => setConfirm(null)} title={`Remove ${member.displayName}?`}>
        <div className="flex flex-col gap-4 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-ink-2">
            <li>Their unstarted prints are cancelled and reservations released.</li>
            <li>Their unused filament goes back to the others. Spools with a fixed split wait for you to choose the new split.</li>
            <li>Their print history and consumption stay, attributed to them.</li>
            <li>They immediately lose access to this household&apos;s data and files.</li>
          </ul>
          <p className="text-muted">If they have a print running, settle or reassign it first.</p>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button variant="danger" disabled={pending} onClick={() => run(() => removeMember(householdId, member.userId), () => setConfirm(null))}>Remove {member.displayName}</Button>
        </div>
      </Dialog>
      <Dialog open={confirm === "owner"} onClose={() => setConfirm(null)} title="Transfer ownership">
        <div className="flex flex-col gap-4 text-sm">
          <p>{member.displayName} becomes the owner and an administrator. You stay an administrator and can then leave if you want.</p>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button disabled={pending} onClick={() => run(() => transferOwnership(householdId, member.userId), () => setConfirm(null))}>Make {member.displayName} owner</Button>
        </div>
      </Dialog>
    </div>
  );
}

export function InviteCreator({ householdId, spools, siteUrl }: { householdId: string; spools: { id: string; name: string }[]; siteUrl: string }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [role, setRole] = useState<"member" | "admin">("member");
  const [uses, setUses] = useState(1);
  const [hours, setHours] = useState(168);
  const [excluded, setExcluded] = useState<string[]>([]);
  const { pending, error, run } = useAct();
  return (
    <>
      <Button onClick={() => { setLink(null); setOpen(true); }}><Link2 size={16} /> Invite someone</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Invitation link">
        {link ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">Send this link privately. It&apos;s shown only once — Spoolroom stores just a hash of it.</p>
            <div className="flex items-center gap-2 rounded-xl border border-line bg-sunken p-3">
              <code className="min-w-0 flex-1 truncate font-mono text-[13px]" data-testid="invite-link">{link}</code>
              <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(link).catch(() => undefined); setCopied(true); }}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}</Button>
            </div>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const res = await createInvitation(householdId, { role, excluded, maxUses: uses, hours });
              if (res.ok) setLink(`${siteUrl || window.location.origin}/join#${(res.data as { token: string }).token}`);
              return res;
            });
          }}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Role" htmlFor="inv-role"><Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as "member")}><option value="member">Member</option><option value="admin">Administrator</option></Select></Field>
              <Field label="Uses" htmlFor="inv-uses"><Select id="inv-uses" value={uses} onChange={(e) => setUses(Number(e.target.value))}>{[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
              <Field label="Expires" htmlFor="inv-exp"><Select id="inv-exp" value={hours} onChange={(e) => setHours(Number(e.target.value))}><option value={24}>1 day</option><option value={168}>7 days</option><option value={720}>30 days</option></Select></Field>
            </div>
            {spools.length > 0 && (
              <fieldset>
                <legend className="label mb-2">Don&apos;t share these existing spools with them</legend>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {spools.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                      <input type="checkbox" className="accent-[var(--accent)]" checked={excluded.includes(s.id)} onChange={(e) => setExcluded((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
                      {s.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <p className="text-[13px] text-muted">When they join, unspent filament on equally shared spools is re-shared to include them. Custom spools need your approval.</p>
            {error && <Notice tone="danger">{error}</Notice>}
            <Button type="submit" disabled={pending}>Create link</Button>
          </form>
        )}
      </Dialog>
    </>
  );
}

export function RevokeInvite({ id }: { id: string }) {
  const { pending, run } = useAct();
  return <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => revokeInvitation(id))}>Revoke</Button>;
}

export function RequestActions({ id, canApprove, isMine }: { id: string; canApprove: boolean; isMine: boolean }) {
  const { pending, error, run } = useAct();
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-1.5">
        {canApprove && <Button size="sm" disabled={pending} onClick={() => run(() => resolveRequest(id, true))}><Check size={14} /> Approve</Button>}
        {(canApprove || isMine) && <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => resolveRequest(id, false))}><X size={14} /> {isMine ? "Withdraw" : "Decline"}</Button>}
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}

export function LeaveButton({ householdId, disabledReason }: { householdId: string; disabledReason?: string }) {
  const [open, setOpen] = useState(false);
  const { pending, error, run } = useAct();
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>Leave household</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Leave this household?">
        <div className="flex flex-col gap-4 text-sm">
          {disabledReason ? <Notice tone="warn">{disabledReason}</Notice> : <p>Your unused quota goes back to the others and your queued prints are cancelled. Your history stays.</p>}
          {error && <Notice tone="danger">{error}</Notice>}
          <Button variant="danger" disabled={pending || !!disabledReason} onClick={() => run(() => leaveHousehold(householdId))}>Leave</Button>
        </div>
      </Dialog>
    </>
  );
}

import { Crown, Receipt } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DefaultsEditor } from "@/components/household/defaults-editor";
import { InviteCreator, LeaveButton, MemberMenu, RequestActions, RevokeInvite } from "@/components/household/household-tools";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getQuotas, getSpools } from "@/lib/data";
import { ago, date, grams } from "@/lib/format";

export const metadata: Metadata = { title: "Household" };

export default async function HouseholdPage() {
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [members, spools, quotas] = await Promise.all([getMembers(hid), getSpools(hid), getQuotas(hid)]);
  const [{ data: invites }, { data: requests }, { data: reviews }, { data: defaults }] = await Promise.all([
    ctx.isAdmin ? ctx.supabase.from("household_invitations").select("id, role, max_uses, use_count, expires_at, revoked_at, created_at").eq("household_id", hid).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
    ctx.supabase.from("quota_requests").select("id, spool_id, requester_id, recipient_id, kind, amount_mg, message, created_at").eq("household_id", hid).eq("status", "pending").order("created_at", { ascending: false }),
    ctx.supabase.from("allocation_reviews").select("id, spool_id, reason, subject_user_id, created_at").eq("household_id", hid).eq("status", "pending"),
    ctx.supabase.from("household_allocation_defaults").select("allocation_mode, redistribution_policy, excluded_user_ids, percentages").eq("household_id", hid).maybeSingle(),
  ]);
  const openInvites = (invites ?? []).filter((i) => i.use_count < i.max_uses);
  const active = members.filter((m) => m.status === "active");
  const former = members.filter((m) => m.status !== "active");
  const name = (id: string | null) => members.find((m) => m.userId === id)?.displayName ?? "—";
  const spoolName = (id: string) => spools.find((s) => s.id === id)?.name ?? "a spool";
  const adminCount = active.filter((m) => m.role === "admin").length;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const leaveReason = ctx.isOwner ? "You own this household. Transfer ownership to another member first." : ctx.isAdmin && adminCount <= 1 ? "You're the only administrator. Make someone else an administrator first." : undefined;

  return (
    <div className="flex flex-col gap-5 animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Household" title={ctx.household.name} actions={<>{ctx.isAdmin && <InviteCreator householdId={hid} spools={spools.map((s) => ({ id: s.id, name: s.name }))} siteUrl={siteUrl} />}<ButtonLink href="/household/expenses" variant="secondary"><Receipt size={16} /> Purchases</ButtonLink></>}>
        {active.length} {active.length === 1 ? "member" : "members"} sharing {spools.length} {spools.length === 1 ? "spool" : "spools"}.
      </PageHeader>

      {((requests ?? []).length > 0 || (reviews ?? []).length > 0) && (
        <Panel title="Needs attention">
          <ul className="flex flex-col divide-y divide-line">
            {(requests ?? []).map((r) => {
              const canApprove = r.kind === "transfer" ? r.recipient_id === ctx.userId : ctx.isAdmin;
              return (
                <li key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                  <p className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{name(r.requester_id)}</span>{" "}
                    {r.kind === "transfer" ? <>asks {r.recipient_id === ctx.userId ? "you" : name(r.recipient_id)} for</> : r.kind === "allocation" ? "requests an allocation increase of" : "needs a settlement of"}{" "}
                    <span className="num font-medium">{grams(r.amount_mg)}</span> on {spoolName(r.spool_id)}
                    {r.message && <span className="text-muted"> — “{r.message}”</span>}
                    <span className="ml-2 text-[12px] text-faint">{ago(r.created_at)}</span>
                  </p>
                  <RequestActions id={r.id} canApprove={canApprove} isMine={r.requester_id === ctx.userId} />
                </li>
              );
            })}
            {(reviews ?? []).map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3 text-sm first:pt-0 last:pb-0">
                <Tag tone="warn">Review</Tag>
                <p className="flex-1">{r.reason === "transfers_conflict" ? `${spoolName(r.spool_id)}: the new split couldn't keep every gift after ${name(r.subject_user_id)} joined or left. Nobody's balance changed yet.` : `${spoolName(r.spool_id)} uses a fixed split and ${name(r.subject_user_id)} ${r.reason === "member_joined" ? "joined" : "left"}. Choose how to share it now.`}</p>
                <Link href={`/filament/${r.spool_id}`} className="text-[13px] underline">Open spool</Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {ctx.isAdmin && active.length === 1 && (
        <Panel title="Next step">
          <p className="text-sm">It&apos;s just you so far. Tap <strong>Invite someone</strong> above and send the link to your flatmates — each link works once and expires after a week.</p>
        </Panel>
      )}

      <Panel title="Members">
        <ul className="flex flex-col divide-y divide-line">
          {active.map((m) => {
            const mine = quotas.filter((q) => q.user_id === m.userId && spools.some((s) => s.id === q.spool_id));
            const available = mine.reduce((a, q) => a + q.available_mg, 0);
            const used = mine.reduce((a, q) => a + q.consumed_mg + q.waste_mg, 0);
            const isOwner = ctx.household.owner_id === m.userId;
            return (
              <li key={m.userId} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Avatar name={m.displayName} color={m.color} url={m.avatarUrl} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {m.displayName}{m.userId === ctx.userId && <span className="text-muted">(you)</span>}
                    {isOwner && <Tag tone="accent"><Crown size={11} /> owner</Tag>}
                    {!isOwner && m.role === "admin" && <Tag tone="info">admin</Tag>}
                  </p>
                  <p className="text-[13px] text-muted">Joined {date(m.joinedAt)}</p>
                </div>
                <div className="hidden text-right sm:block">
                  <p className="num">{grams(available)}</p>
                  <p className="text-[11px] text-muted">available · {grams(used)} used</p>
                </div>
                {ctx.isAdmin && m.userId !== ctx.userId && (
                  <MemberMenu householdId={hid} member={{ userId: m.userId, displayName: m.displayName, role: m.role }} isOwner={isOwner} viewerIsOwner={ctx.isOwner} />
                )}
              </li>
            );
          })}
        </ul>
      </Panel>

      {ctx.isAdmin && (
        <Panel title="How new spools are shared">
          <DefaultsEditor
            householdId={hid}
            members={active.map((m) => ({ userId: m.userId, displayName: m.displayName }))}
            initial={{
              mode: (defaults?.allocation_mode as "equal" | "percentage") ?? "equal",
              policy: (defaults?.redistribution_policy as "reset" | "preserve_transfers") ?? "reset",
              excluded: defaults?.excluded_user_ids ?? [],
              percentages: (defaults?.percentages as Record<string, number>) ?? {},
            }}
          />
        </Panel>
      )}

      {ctx.isAdmin && openInvites.length > 0 && (
        <Panel title="Open invitations">
          <ul className="flex flex-col divide-y divide-line text-sm">
            {openInvites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <Tag>{i.role}</Tag>
                <span className="flex-1 text-muted">{i.use_count}/{i.max_uses} used · expires {ago(i.expires_at)}</span>
                <RevokeInvite id={i.id} />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {former.length > 0 && (
        <Panel title="Former members">
          <p className="mb-3 text-[13px] text-muted">Their history stays attributed to them. They no longer have access.</p>
          <ul className="flex flex-wrap gap-3">
            {former.map((m) => (
              <li key={m.userId} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm"><Avatar name={m.displayName} color={m.color} size={22} faded />{m.displayName}<span className="text-muted">· {m.status}</span></li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="flex justify-end"><LeaveButton householdId={hid} disabledReason={leaveReason} /></div>
    </div>
  );
}

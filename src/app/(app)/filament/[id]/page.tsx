import { ChevronLeft, ShieldCheck, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AllocationEditor } from "@/components/filament/allocation-editor";
import { DismissReview, EligibilityToggle, ReconcileButton, SpoolHeaderActions, TransferButton } from "@/components/filament/spool-tools";
import { SpoolGraphic } from "@/components/spool/spool-graphic";
import { Avatar } from "@/components/ui/avatar";
import { Notice } from "@/components/ui/notice";
import { Panel } from "@/components/ui/panel";
import { Stat } from "@/components/ui/stat";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getPrinters, getQuotas, getSpool, getUnallocated } from "@/lib/data";
import { ago, date, grams, money } from "@/lib/format";
import { EditSpoolDetails } from "./edit-details";

export const metadata: Metadata = { title: "Spool" };

const ENTRY: Record<string, string> = {
  initial_inventory: "Spool added",
  initial_allocation: "First split",
  allocation_change: "Split changed by an admin",
  redistribution: "Re-shared after someone joined or left",
  eligibility_change: "Someone added to or removed from this spool",
  member_departure: "Returned to the pool when someone left",
  reservation: "Set aside for a queued print",
  reservation_release: "Set-aside filament given back",
  consumption: "Printed",
  failed_waste: "Failed print",
  cancel_waste: "Cancelled print",
  overage_settlement: "Print used more than planned",
  quota_transfer: "Filament given to someone",
  inventory_adjustment: "Spool had more than recorded",
  reconciliation: "Spool weighed",
  reversal: "Correction",
};

export default async function SpoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getHouseholdContext();
  const spool = await getSpool(id);
  if (!spool) notFound();
  const hid = ctx.household.id;
  const [members, quotas, printers, unalloc] = await Promise.all([getMembers(hid), getQuotas(hid), getPrinters(hid), getUnallocated(hid)]);
  const [{ data: ledger }, { data: verify }, { data: reviews }, { data: targets }] = await Promise.all([
    ctx.supabase.from("filament_ledger").select("id, entry_type, from_account, from_user, to_account, to_user, amount_mg, memo, created_at, created_by").eq("spool_id", id).order("id", { ascending: false }).limit(60),
    ctx.supabase.rpc("verify_spool_ledger", { p_spool: id }),
    ctx.supabase.from("allocation_reviews").select("id, reason, subject_user_id, created_at, details").eq("spool_id", id).eq("status", "pending"),
    ctx.supabase.from("spool_allocation_targets").select("user_id, target_mg, basis_points").eq("spool_id", id),
  ]);
  const name = (uid: string | null) => members.find((m) => m.userId === uid)?.displayName ?? "—";
  const q = quotas.filter((x) => x.spool_id === id);
  const sum = (k: "available_mg" | "reserved_mg" | "consumed_mg" | "waste_mg" | "loss_mg") => q.reduce((a, x) => a + x[k], 0);
  const unallocated = unalloc.get(id) ?? 0;
  const mine = q.find((x) => x.user_id === ctx.userId);
  const visibleMembers = members.filter((m) => m.status === "active" || q.some((x) => x.user_id === m.userId && x.consumed_mg + x.waste_mg + x.loss_mg > 0));
  const eligible = members.filter((m) => m.status === "active" && q.find((x) => x.user_id === m.userId)?.eligible !== false);
  const ok = (verify as { ok?: boolean } | null)?.ok;
  const canEdit = ctx.isAdmin || spool.created_by === ctx.userId;
  const mode = spool.spool_allocation_policies?.mode ?? "equal";
  const pricePerG = spool.purchase_price_cents ? spool.purchase_price_cents / (spool.initial_net_mg / 1000) : null;
  const ring = [
    ...members.filter((m) => m.status === "active").map((m) => ({ value: q.find((x) => x.user_id === m.userId)?.available_mg ?? 0, color: m.color, label: `${m.displayName}: available` })),
    { value: sum("reserved_mg"), color: "var(--ink-2)", label: "Reserved", hatched: true },
    { value: unallocated, color: "var(--faint)", label: "Unallocated" },
  ];

  return (
    <div className="flex flex-col gap-5 animate-[var(--animate-rise)]">
      <Link href="/filament" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ChevronLeft size={16} /> Filament</Link>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label mb-2">{[spool.brand, spool.material_name, `${Number(spool.diameter_mm)} mm`, `${Number(spool.density_g_cm3)} g/cm³`].filter(Boolean).join(" · ")}</p>
          <h1 className="text-[36px] leading-none font-semibold tracking-[-0.04em] sm:text-[48px]">{spool.name}</h1>
          <div className="mt-3 flex flex-wrap gap-2">
            <Tag>{spool.status.replace("_", " ")}</Tag>
            <Tag tone="info">{mode} split</Tag>
            <Tag tone={ok ? "ok" : "danger"}>{ok ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />} {ok ? "books balance" : "books need checking"}</Tag>
          </div>
        </div>
        <SpoolHeaderActions spoolId={id} printers={printers.map((p) => ({ id: p.id, name: p.name }))} loadedHere={printers.some((p) => p.loaded_spool_id === id)} canEdit={canEdit} archived={spool.status === "archived"} />
      </header>

      {(reviews ?? []).length > 0 && (
        <Notice tone="warn" title="Allocation needs review">
          {(reviews ?? []).map((r) => {
            const conflicts = ((r.details as { conflicts?: { display_name: string; credit_mg: number; share_mg: number }[] } | null)?.conflicts ?? []);
            return (
              <p key={r.id}>
                {r.reason === "transfers_conflict" ? (
                  <>
                    {name(r.subject_user_id)} {(r.details as { trigger?: string })?.trigger === "member_left" ? "left" : "joined"} {ago(r.created_at)}, but the split couldn&apos;t keep every gift between members:{" "}
                    {conflicts.map((c) => `${c.display_name} gave away ${grams(-c.credit_mg)} and the new share is ${grams(c.share_mg)}`).join("; ")}.
                    Nobody&apos;s balance was changed.{" "}
                  </>
                ) : (
                  <>
                    {name(r.subject_user_id)} {r.reason === "member_joined" ? "joined" : r.reason === "member_left" ? "left" : "was added or removed from this spool"} {ago(r.created_at)}. This spool uses a {mode === "custom" ? "grams" : mode} split, so balances weren&apos;t changed automatically.{" "}
                  </>
                )}
                {ctx.isAdmin && <DismissReview reviewId={r.id} />}
              </p>
            );
          })}
          {ctx.isAdmin && <p className="mt-1">Use the Allocation panel below to choose a new split.</p>}
        </Notice>
      )}

      <section className="panel ticks dot-field grid gap-6 p-6 md:grid-cols-[auto_1fr] md:items-center sm:p-8" aria-label="Spool summary">
        <SpoolGraphic color={spool.color_hex} remainingMg={spool.remaining_mg} capacityMg={spool.initial_net_mg} segments={ring} size={280} className="mx-auto" />
        <div className="flex flex-col gap-6">
          <Stat size="lg" label="On the spool" value={grams(spool.remaining_mg, { unit: false })} unit={`g of ${grams(spool.initial_net_mg)}`} />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat size="sm" label="Members can use" value={grams(sum("available_mg"), { unit: false })} unit="g" />
            <Stat size="sm" label="Set aside" value={grams(sum("reserved_mg"), { unit: false })} unit="g" />
            <Stat size="sm" label="Shared pool" value={grams(unallocated, { unit: false })} unit="g" />
            <Stat size="sm" label="Printed" value={grams(sum("consumed_mg"), { unit: false })} unit="g" />
            <Stat size="sm" label="Failed waste" value={grams(sum("waste_mg"), { unit: false })} unit="g" />
            <Stat size="sm" label="Lost (weighing)" value={grams(sum("loss_mg"), { unit: false })} unit="g" />
          </div>
          <div className="flex flex-wrap gap-2">
            {mine?.eligible && <TransferButton spoolId={id} availableMg={mine.available_mg} recipients={eligible.filter((m) => m.userId !== ctx.userId).map((m) => ({ userId: m.userId, displayName: m.displayName }))} />}
            {ctx.isAdmin && <ReconcileButton spoolId={id} recordedMg={spool.remaining_mg} emptySpoolMg={spool.empty_spool_mg} version={spool.ledger_version} members={eligible.map((m) => ({ userId: m.userId, displayName: m.displayName }))} />}
          </div>
        </div>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[1.25fr_1fr]">
        <Panel title="Members">
          <div className="-mx-5 overflow-x-auto px-5">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="text-left">
                  {["", "Can use", "Set aside", "Printed", "Total share", ""].map((h, i) => <th key={i} scope="col" className="label pb-3 font-normal">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {visibleMembers.map((m) => {
                  const r = q.find((x) => x.user_id === m.userId);
                  const used = (r?.consumed_mg ?? 0) + (r?.waste_mg ?? 0) + (r?.loss_mg ?? 0);
                  const lifetime = used + (r?.available_mg ?? 0) + (r?.reserved_mg ?? 0);
                  return (
                    <tr key={m.userId} className="border-t border-line">
                      <td className="py-3">
                        <span className="flex items-center gap-2.5">
                          <Avatar name={m.displayName} color={m.color} url={m.avatarUrl} size={26} faded={m.status !== "active" || r?.eligible === false} />
                          <span className="font-medium">{m.displayName}</span>
                          {m.status !== "active" && <Tag className="h-5 px-1.5 text-[10px]">left</Tag>}
                          {m.status === "active" && r?.eligible === false && <Tag tone="warn" className="h-5 px-1.5 text-[10px]">excluded</Tag>}
                        </span>
                      </td>
                      <td className="num">{grams(r?.available_mg ?? 0)}</td>
                      <td className="num text-muted">{grams(r?.reserved_mg ?? 0)}</td>
                      <td className="num text-muted" title={`Printed ${grams(r?.consumed_mg ?? 0)} · waste ${grams(r?.waste_mg ?? 0)} · loss ${grams(r?.loss_mg ?? 0)}`}>{grams(used)}</td>
                      <td className="num text-muted" title="Used + reserved + available: the total share this member has received from this spool so far">{grams(lifetime)}</td>
                      <td className="text-right">{ctx.isAdmin && m.status === "active" && <EligibilityToggle spoolId={id} userId={m.userId} eligible={r?.eligible !== false} name={m.displayName} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[12px] text-muted">Total share = printed + set aside + can use. It differs between people who joined after some of the spool was already used.</p>
        </Panel>
        {ctx.isAdmin ? (
          <Panel title="Allocation">
            <AllocationEditor
              spoolId={id}
              mode={mode}
              holdbackMg={spool.spool_allocation_policies?.holdback_mg ?? 0}
              policy={(spool.spool_allocation_policies?.redistribution_policy as "reset" | "preserve_transfers") ?? "reset"}
              hasConflict={(reviews ?? []).some((r) => r.reason === "transfers_conflict")}
              poolMg={sum("available_mg") + unallocated}
              members={eligible.map((m) => ({ userId: m.userId, displayName: m.displayName, color: m.color, availableMg: q.find((x) => x.user_id === m.userId)?.available_mg ?? 0 }))}
              targets={Object.fromEntries((targets ?? []).map((t) => [t.user_id, { mg: t.target_mg, bp: t.basis_points }]))}
            />
          </Panel>
        ) : (
          <Panel title="Allocation">
            <p className="text-sm text-muted">This spool is split {mode === "equal" ? "equally" : mode === "percentage" ? "by percentage" : "by fixed amounts"}. Only administrators can change it. When someone joins or leaves, {mode === "equal" ? (spool.spool_allocation_policies?.redistribution_policy === "preserve_transfers" ? "everyone gets an equal share again, and gifts between members are kept" : "everyone gets an equal share of what's left") : "an administrator decides the new split"}.</p>
          </Panel>
        )}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[1.25fr_1fr]">
        <Panel title="Filament log" action={<span className="label">permanent record · {spool.ledger_version} entries</span>}>
          <ol className="flex flex-col divide-y divide-line text-sm">
            {(ledger ?? []).map((e) => {
              const physical = ["supply", "consumed", "waste", "loss"].includes(e.from_account) !== ["supply", "consumed", "waste", "loss"].includes(e.to_account);
              const ACCT: Record<string, string> = { available: "can use", reserved: "set aside", consumed: "printed", waste: "failed", loss: "lost", unallocated: "shared pool", supply: "new filament" };
              const party = (acct: string, u: string | null) => (u ? `${name(u)} · ${ACCT[acct] ?? acct}` : (ACCT[acct] ?? acct));
              return (
                <li key={e.id} className="flex items-center gap-3 py-2.5">
                  <span className={`size-1.5 shrink-0 rounded-full ${physical ? "bg-accent" : "bg-line-strong"}`} title={physical ? "Physical movement" : "Allocation movement"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{ENTRY[e.entry_type] ?? e.entry_type}{e.memo ? <span className="text-muted"> · {e.memo}</span> : null}</p>
                    <p className="truncate font-mono text-[11px] text-muted">{party(e.from_account, e.from_user)} → {party(e.to_account, e.to_user)}</p>
                  </div>
                  <span className="num shrink-0">{grams(e.amount_mg)}</span>
                  <time className="hidden w-24 shrink-0 text-right text-[12px] text-faint sm:block" dateTime={e.created_at}>{ago(e.created_at)}</time>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 flex items-center gap-3 text-[12px] text-muted"><span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-accent" /> filament left or arrived</span><span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-line-strong" /> moved between people</span></p>
        </Panel>
        <Panel title="Details">
          <dl className="mb-5 grid grid-cols-2 gap-3 text-sm">
            {[
              ["Purchased", date(spool.purchase_date)],
              ["Price", money(spool.purchase_price_cents, ctx.household.currency)],
              ["Per gram", pricePerG ? money(pricePerG, ctx.household.currency) : "—"],
              ["Bought by", name(spool.purchased_by)],
              ["Empty spool", spool.empty_spool_mg != null ? grams(spool.empty_spool_mg) : "unknown"],
              ["Location", spool.storage_location ?? "—"],
            ].map(([k, v]) => (
              <div key={k}><dt className="label">{k}</dt><dd className="mt-0.5">{v}</dd></div>
            ))}
          </dl>
          {spool.notes && <p className="mb-4 text-sm whitespace-pre-wrap text-ink-2">{spool.notes}</p>}
          {canEdit && <EditSpoolDetails spool={spool} />}
        </Panel>
      </div>
    </div>
  );
}

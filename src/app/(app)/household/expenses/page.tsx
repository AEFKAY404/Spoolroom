import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty";
import { PageHeader, Panel } from "@/components/ui/panel";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getSpools } from "@/lib/data";
import { date, money } from "@/lib/format";
import { DeleteExpense, NewExpense, SettleToggle } from "./expense-tools";

export const metadata: Metadata = { title: "Purchases" };

export default async function ExpensesPage() {
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const cur = ctx.household.currency;
  const [members, spools, { data: expenses }] = await Promise.all([
    getMembers(hid),
    getSpools(hid, true),
    ctx.supabase.from("expenses").select("id, description, amount_cents, currency, paid_by, spool_id, purchased_on, split_mode, created_by, expense_splits(user_id, share_cents, settled_at)").eq("household_id", hid).order("purchased_on", { ascending: false }),
  ]);
  const name = (id: string) => members.find((m) => m.userId === id)?.displayName ?? "Former member";
  // Net balance: positive = is owed money, negative = owes money (unsettled splits only).
  const net = new Map<string, number>();
  for (const e of expenses ?? []) {
    for (const s of e.expense_splits) {
      if (s.settled_at || s.user_id === e.paid_by) continue;
      net.set(s.user_id, (net.get(s.user_id) ?? 0) - s.share_cents);
      net.set(e.paid_by, (net.get(e.paid_by) ?? 0) + s.share_cents);
    }
  }
  const total = (expenses ?? []).reduce((a, e) => a + e.amount_cents, 0);
  return (
    <div className="flex flex-col gap-5 animate-[var(--animate-rise)]">
      <Link href="/household" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ChevronLeft size={16} /> Household</Link>
      <PageHeader eyebrow="Purchases" title={money(total, cur)} actions={<NewExpense householdId={hid} currency={cur} userId={ctx.userId} members={members.filter((m) => m.status === "active").map((m) => ({ userId: m.userId, displayName: m.displayName }))} spools={spools.map((s) => ({ id: s.id, name: s.name }))} />}>
        spent on filament. Contributions are tracked separately from filament quotas. No payments are processed.
      </PageHeader>
      <Panel title="Who owes whom">
        {[...net.entries()].filter(([, v]) => v !== 0).length === 0 ? (
          <p className="text-sm text-muted">Everyone is settled up.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[...net.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]).map(([u, v]) => (
              <li key={u} className="rounded-xl border border-line p-3">
                <p className="text-sm">{name(u)}</p>
                <p className={`num text-xl ${v > 0 ? "text-ok" : "text-danger"}`}>{v > 0 ? "+" : "−"}{money(Math.abs(v), cur)}</p>
                <p className="text-[11px] text-muted">{v > 0 ? "is owed" : "owes"}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {(expenses ?? []).length === 0 ? (
        <EmptyState title="No purchases yet">Record who paid for filament and how the cost is split.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {(expenses ?? []).map((e) => (
            <li key={e.id} className="panel p-5">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{e.description}</p>
                  <p className="text-[13px] text-muted">{name(e.paid_by)} paid · {date(e.purchased_on)}{e.spool_id ? ` · ${spools.find((s) => s.id === e.spool_id)?.name ?? ""}` : ""} · {e.split_mode} split</p>
                </div>
                <p className="num text-xl">{money(e.amount_cents, e.currency)}</p>
                {(e.created_by === ctx.userId || ctx.isAdmin) && <DeleteExpense id={e.id} />}
              </div>
              <ul className="mt-3 flex flex-wrap gap-2">
                {e.expense_splits.map((s) => (
                  <li key={s.user_id} className="flex items-center gap-2 rounded-lg bg-sunken px-2.5 py-1.5 text-[13px]">
                    {name(s.user_id)} <span className="num">{money(s.share_cents, e.currency)}</span>
                    {s.user_id !== e.paid_by && <SettleToggle expenseId={e.id} userId={s.user_id} settled={!!s.settled_at} canChange={ctx.isAdmin || ctx.userId === e.paid_by || ctx.userId === s.user_id} />}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

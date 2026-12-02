"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createExpense, deleteExpense, setSettled } from "@/app/actions/expenses";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { apportion } from "@/lib/accounting/apportion";
import { money } from "@/lib/format";

export function NewExpense({ householdId, currency, userId, members, spools }: { householdId: string; currency: string; userId: string; members: { userId: string; displayName: string }[]; spools: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState(userId);
  const [spoolId, setSpoolId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mode, setMode] = useState<"equal" | "custom">("equal");
  const [who, setWho] = useState<string[]>(members.map((m) => m.userId));
  const [shares, setShares] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cents = Math.round(Number(amount) * 100) || 0;
  const equalParts = apportion(cents, who.map(() => 1));
  const customCents = Object.fromEntries(members.map((m) => [m.userId, Math.round(Number(shares[m.userId] || 0) * 100)]));
  const customSum = Object.values(customCents).reduce((a, b) => a + b, 0);
  return (
    <>
      <Button onClick={() => setOpen(true)}><Plus size={16} /> Record purchase</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Record a purchase" wide>
        <form className="flex flex-col gap-4" onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setError(null);
            const res = await createExpense(householdId, { description: desc, amountCents: cents, paidBy, spoolId: spoolId || null, date, mode, participants: who, shares: Object.fromEntries(Object.entries(customCents).filter(([, v]) => v > 0)) });
            if (!res.ok) setError(res.error);
            else { setOpen(false); setDesc(""); setAmount(""); router.refresh(); }
          });
        }}>
          <Notice tone="info">Money only. Paying for a spool doesn&apos;t change how much filament anyone gets — that&apos;s set on each spool.</Notice>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What" htmlFor="x-desc"><Input id="x-desc" value={desc} onChange={(e) => setDesc(e.target.value)} required maxLength={120} placeholder="2× PLA spools" /></Field>
            <Field label="Amount" htmlFor="x-amt"><UnitInput id="x-amt" unit={currency} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
            <Field label="Paid by" htmlFor="x-by"><Select id="x-by" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>{members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</Select></Field>
            <Field label="Date" htmlFor="x-date"><Input id="x-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Spool (optional)" htmlFor="x-spool" className="sm:col-span-2"><Select id="x-spool" value={spoolId} onChange={(e) => setSpoolId(e.target.value)}><option value="">—</option>{spools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          </div>
          <Segmented name="Split" value={mode} onChange={setMode} options={[{ value: "equal", label: "Split equally" }, { value: "custom", label: "Custom amounts" }]} />
          <ul className="flex flex-col gap-2">
            {members.map((m) => {
              const idx = who.indexOf(m.userId);
              return (
                <li key={m.userId} className="flex items-center gap-3 text-sm">
                  {mode === "equal" ? (
                    <>
                      <input type="checkbox" className="accent-[var(--accent)]" checked={idx >= 0} onChange={(e) => setWho((w) => (e.target.checked ? members.filter((x) => w.includes(x.userId) || x.userId === m.userId).map((x) => x.userId) : w.filter((y) => y !== m.userId)))} aria-label={`Include ${m.displayName}`} />
                      <span className="flex-1">{m.displayName}</span>
                      <span className="num text-muted">{idx >= 0 ? money(equalParts[idx], currency) : "—"}</span>
                    </>
                  ) : (
                    <>
                      <span className="flex-1">{m.displayName}</span>
                      <UnitInput unit={currency} value={shares[m.userId] ?? ""} onChange={(e) => setShares((s) => ({ ...s, [m.userId]: e.target.value }))} className="w-36" aria-label={`${m.displayName} share`} />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {mode === "custom" && <p className={`text-right text-[13px] ${customSum === cents ? "text-muted" : "text-danger"}`}>{money(customSum, currency)} of {money(cents, currency)}</p>}
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" disabled={pending || (mode === "custom" && customSum !== cents) || (mode === "equal" && who.length === 0)}>Save purchase</Button>
        </form>
      </Dialog>
    </>
  );
}

export function SettleToggle({ expenseId, userId, settled, canChange }: { expenseId: string; userId: string; settled: boolean; canChange: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={!canChange || pending} onClick={() => start(async () => { await setSettled(expenseId, userId, !settled); router.refresh(); })} className={`rounded-md px-2 py-0.5 font-mono text-[11px] uppercase ${settled ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"} disabled:cursor-default`}>
      {settled ? "settled" : "owes"}
    </button>
  );
}

export function DeleteExpense({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <button type="button" aria-label="Delete purchase" disabled={pending} onClick={() => confirm("Delete this purchase?") && start(async () => { await deleteExpense(id); router.refresh(); })} className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-danger"><Trash2 size={14} /></button>;
}

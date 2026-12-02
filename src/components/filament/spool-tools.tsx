"use client";

import { ArrowLeftRight, Copy, Scale, UserCheck, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { dismissReview, duplicateSpool, loadSpool, reconcileSpool, setEligibility, setSpoolStatus, transferQuota } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { grams, signedGrams } from "@/lib/format";

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed");
      else {
        after?.();
        router.refresh();
      }
    });
  return { pending, error, run, setError };
}

export function SpoolHeaderActions({ spoolId, printers, loadedHere, canEdit, archived }: { spoolId: string; printers: { id: string; name: string }[]; loadedHere: boolean; canEdit: boolean; archived: boolean }) {
  const { pending, error, run } = useAct();
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap gap-2">
        {printers[0] && !archived && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => run(() => loadSpool(printers[0].id, loadedHere ? null : spoolId))}>
            {loadedHere ? "Unload" : `Load into ${printers[0].name}`}
          </Button>
        )}
        <Button variant="secondary" size="sm" disabled={pending} onClick={() => run(() => duplicateSpool(spoolId))}><Copy size={14} /> Bought another</Button>
        {canEdit && <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => setSpoolStatus(spoolId, archived ? "partially_used" : "archived"))}>{archived ? "Restore" : "Archive"}</Button>}
      </div>
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}

export function EligibilityToggle({ spoolId, userId, eligible, name }: { spoolId: string; userId: string; eligible: boolean; name: string }) {
  const { pending, error, run } = useAct();
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" disabled={pending} onClick={() => run(() => setEligibility(spoolId, userId, !eligible))} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-ink" aria-label={eligible ? `Exclude ${name} from this spool` : `Include ${name} in this spool`}>
        {eligible ? <UserX size={13} /> : <UserCheck size={13} />} {eligible ? "Exclude" : "Include"}
      </button>
      {error && <span className="text-[11px] text-danger">{error}</span>}
    </span>
  );
}

export function TransferButton({ spoolId, availableMg, recipients }: { spoolId: string; availableMg: number; recipients: { userId: string; displayName: string }[] }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(recipients[0]?.userId ?? "");
  const [g, setG] = useState("");
  const [note, setNote] = useState("");
  const [idem, setIdem] = useState(() => crypto.randomUUID());
  const { pending, error, run } = useAct();
  void idem;
  const amount = Number(g);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} disabled={recipients.length === 0 || availableMg <= 0}><ArrowLeftRight size={14} /> Give filament</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Give some of your filament">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); run(() => transferQuota(spoolId, to, amount, note || null), () => { setOpen(false); setG(""); setIdem(crypto.randomUUID()); }); }}>
          <p className="text-sm text-muted">Gives them part of your share of this spool — nothing physical moves. You can give up to <span className="num text-ink">{grams(availableMg)}</span> (filament set aside for your queued prints can&apos;t be given).</p>
          <Field label="To" htmlFor="tq-to"><Select id="tq-to" value={to} onChange={(e) => setTo(e.target.value)}>{recipients.map((r) => <option key={r.userId} value={r.userId}>{r.displayName}</option>)}</Select></Field>
          <Field label="Amount" htmlFor="tq-g" error={amount * 1000 > availableMg ? "That's more than you have available." : undefined}><UnitInput id="tq-g" unit="g" value={g} onChange={(e) => setG(e.target.value)} required /></Field>
          <Field label="Note" htmlFor="tq-note"><Input id="tq-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Optional" /></Field>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" disabled={pending || !(amount > 0) || amount * 1000 > availableMg}>Give {g ? `${g} g` : ""}</Button>
        </form>
      </Dialog>
    </>
  );
}

export function ReconcileButton({ spoolId, recordedMg, emptySpoolMg, version, members }: { spoolId: string; recordedMg: number; emptySpoolMg: number | null; version: number; members: { userId: string; displayName: string }[] }) {
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState<"gross" | "net">(emptySpoolMg != null ? "gross" : "net");
  const [value, setValue] = useState("");
  const [strategy, setStrategy] = useState("proportional");
  const [member, setMember] = useState(members[0]?.userId ?? "");
  const [note, setNote] = useState("");
  const { pending, error, run } = useAct();
  const v = Number(value);
  const measured = value === "" ? null : by === "gross" ? Math.round(v * 1000) - (emptySpoolMg ?? 0) : Math.round(v * 1000);
  const diff = measured == null ? null : measured - recordedMg;
  const effectiveStrategy = diff != null && diff > 0 ? "unallocated_gain" : strategy;
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}><Scale size={14} /> Weigh spool</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Reconcile with the scale">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); run(() => reconcileSpool(spoolId, { netG: by === "net" ? v : null, grossG: by === "gross" ? v : null, strategy: effectiveStrategy, member: effectiveStrategy === "assign_member" ? member : null, note: note || null, expectedVersion: version }), () => setOpen(false)); }}>
          <Segmented name="Measurement" value={by} onChange={setBy} options={[{ value: "gross", label: "Spool on scale" }, { value: "net", label: "Filament only" }]} />
          {by === "gross" && emptySpoolMg == null && <Notice tone="warn">The empty spool weight isn&apos;t known for this spool. Weigh the filament only, or add the empty weight in the details.</Notice>}
          <Field label={by === "gross" ? "Gross weight (spool + filament)" : "Net filament weight"} htmlFor="rc-v" hint={by === "gross" && emptySpoolMg != null ? `Net = gross − ${grams(emptySpoolMg)} empty spool` : undefined}>
            <UnitInput id="rc-v" unit="g" value={value} onChange={(e) => setValue(e.target.value)} required />
          </Field>
          <div className="grid grid-cols-3 gap-3 rounded-xl bg-sunken p-4 text-center">
            <div><p className="label">Recorded</p><p className="num text-lg">{grams(recordedMg)}</p></div>
            <div><p className="label">Measured</p><p className="num text-lg">{measured == null ? "—" : grams(measured)}</p></div>
            <div><p className="label">Difference</p><p className={`num text-lg ${diff && diff < 0 ? "text-danger" : diff && diff > 0 ? "text-ok" : ""}`}>{diff == null ? "—" : signedGrams(diff)}</p></div>
          </div>
          {diff != null && diff < 0 && (
            <>
              <Field label="How should the missing filament be handled?" htmlFor="rc-s">
                <Select id="rc-s" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
                  <option value="proportional">Nobody knows — share the loss fairly</option>
                  <option value="household_waste">Household waste (purges, tests) — share it fairly</option>
                  <option value="assign_member">One person used it</option>
                </Select>
              </Field>
              {strategy === "assign_member" && (
                <Field label="Member" htmlFor="rc-m"><Select id="rc-m" value={member} onChange={(e) => setMember(e.target.value)}>{members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}</Select></Field>
              )}
              <p className="text-[13px] text-muted">Filament set aside for queued prints is not touched, and past prints stay as they are.</p>
            </>
          )}
          {diff != null && diff > 0 && <Notice tone="info">The extra {grams(diff)} goes into the shared pool. You can share it out from the Allocation panel.</Notice>}
          <Field label="Note" htmlFor="rc-n"><Input id="rc-n" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Optional" /></Field>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" disabled={pending || measured == null || measured < 0}>Record reconciliation</Button>
        </form>
      </Dialog>
    </>
  );
}

export function DismissReview({ reviewId }: { reviewId: string }) {
  const { pending, run } = useAct();
  return <button type="button" disabled={pending} className="text-[13px] underline" onClick={() => run(() => dismissReview(reviewId))}>Keep current allocation</button>;
}

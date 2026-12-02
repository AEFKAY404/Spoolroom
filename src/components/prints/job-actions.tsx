"use client";

import { Ban, Check, MoreHorizontal, Play, Undo2, UserRoundCog, XOctagon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelPrint, completePrint, failPrint, queuePrint, reassignPrint, startPrint, unqueuePrint } from "@/app/actions/prints";
import { RepeatButton } from "./repeat-dialog";
import { requestQuota } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { grams } from "@/lib/format";

export interface ActionJob {
  id: string;
  name: string;
  status: string;
  estimateMg: number;
  ownerId: string;
  printerId: string | null;
  spoolId?: string;
}

type Kind = "complete" | "fail" | "cancel" | "reassign" | null;

export function JobActions({ job, canAct, isAdmin, printers, members, compact, spools }: { job: ActionJob; canAct: boolean; isAdmin: boolean; printers: { id: string; name: string }[]; members: { userId: string; displayName: string }[]; compact?: boolean; spools?: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Kind>(null);
  const [menu, setMenu] = useState(false);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed");
      else {
        setDialog(null);
        router.refresh();
      }
    });

  if (!canAct) return null;
  const s = job.status;
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {s === "draft" && <Button size="sm" onClick={() => run(() => queuePrint(job.id))} disabled={pending}><Play size={14} /> Queue</Button>}
        {s === "queued" && <Button size="sm" variant="accent" onClick={() => run(() => startPrint(job.id, job.printerId ?? printers[0]?.id ?? null))} disabled={pending}><Play size={14} /> Start</Button>}
        {s === "printing" && (
          <>
            <Button size="sm" variant="accent" onClick={() => setDialog("complete")}><Check size={14} /> Finished</Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog("fail")}><XOctagon size={14} /> Failed</Button>
          </>
        )}
        {(s === "completed" || s === "failed" || s === "cancelled") && job.spoolId && (
          <RepeatButton jobId={job.id} name={job.name} spoolId={job.spoolId} spools={spools ?? []} />
        )}
        {["draft", "queued", "printing"].includes(s) && (
          <div className="relative">
            <Button size="sm" variant="ghost" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={16} /></Button>
            {menu && (
              <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow)]" onMouseLeave={() => setMenu(false)}>
                {s === "queued" && <MenuItem icon={Undo2} onClick={() => { setMenu(false); run(() => unqueuePrint(job.id)); }}>Back to drafts</MenuItem>}
                {s === "queued" && <MenuItem icon={Check} onClick={() => { setMenu(false); setDialog("complete"); }}>Mark printed</MenuItem>}
                {isAdmin && <MenuItem icon={UserRoundCog} onClick={() => { setMenu(false); setDialog("reassign"); }}>Reassign…</MenuItem>}
                <MenuItem icon={Ban} danger onClick={() => { setMenu(false); if (s === "printing") setDialog("cancel"); else run(() => cancelPrint(job.id, null, null, crypto.randomUUID())); }}>Cancel print</MenuItem>
              </div>
            )}
          </div>
        )}
      </div>
      {error && !dialog && <p role="alert" className="max-w-xs text-right text-[12px] text-danger">{error}</p>}
      {!compact && null}

      <CompleteDialog open={dialog === "complete"} job={job} isAdmin={isAdmin} pending={pending} error={error} onClose={() => { setDialog(null); setError(null); }} onSubmit={(g, method, strategy) => run(() => completePrint(job.id, g, method, strategy, crypto.randomUUID()))} />
      <FailDialog open={dialog === "fail"} job={job} isAdmin={isAdmin} pending={pending} error={error} onClose={() => { setDialog(null); setError(null); }} onSubmit={(mode, pct, g, reason, strategy) => run(() => failPrint(job.id, mode, pct, g, reason, strategy, crypto.randomUUID()))} />
      <Dialog open={dialog === "cancel"} onClose={() => { setDialog(null); setError(null); }} title="Cancel a started print">
        <CancelForm job={job} pending={pending} error={error} onSubmit={(g, reason) => run(() => cancelPrint(job.id, g, reason, crypto.randomUUID()))} />
      </Dialog>
      <Dialog open={dialog === "reassign"} onClose={() => { setDialog(null); setError(null); }} title="Reassign print">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); const to = String(new FormData(e.currentTarget).get("to")); run(() => reassignPrint(job.id, to)); }}>
          <p className="text-sm text-muted">The filament set aside for this print moves to the new owner. They need enough filament left on this spool.</p>
          <Field label="New owner" htmlFor="to">
            <Select id="to" name="to" defaultValue={members.find((m) => m.userId !== job.ownerId)?.userId}>
              {members.filter((m) => m.userId !== job.ownerId).map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
            </Select>
          </Field>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" disabled={pending}>Reassign</Button>
        </form>
      </Dialog>
    </div>
  );
}

function MenuItem({ icon: Icon, children, onClick, danger }: { icon: typeof Check; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2 ${danger ? "text-danger" : ""}`}>
      <Icon size={14} /> {children}
    </button>
  );
}

function StrategyField({ isAdmin, value, onChange }: { isAdmin: boolean; value: string; onChange: (v: string) => void }) {
  return (
    <Field label="If it used more than planned" htmlFor="strategy" hint={isAdmin ? "Admins can cover the difference from the shared pool." : "The difference comes from your own filament."}>
      <Select id="strategy" value={value} onChange={(e) => onChange(e.target.value)} disabled={!isAdmin}>
        <option value="quota">From the owner&apos;s filament</option>
        {isAdmin && <option value="unallocated">Owner&apos;s filament, then the shared pool</option>}
        {isAdmin && <option value="household">Owner, shared pool, then split between everyone</option>}
        {isAdmin && <option value="inventory_gain">The spool had more than we thought</option>}
      </Select>
    </Field>
  );
}

function CompleteDialog({ open, job, isAdmin, pending, error, onClose, onSubmit }: { open: boolean; job: ActionJob; isAdmin: boolean; pending: boolean; error: string | null; onClose: () => void; onSubmit: (g: number | null, method: "measured" | "corrected" | null, strategy: string) => void }) {
  const [mode, setMode] = useState<"estimate" | "measured" | "corrected">("estimate");
  const [g, setG] = useState("");
  const [strategy, setStrategy] = useState("quota");
  const [asked, setAsked] = useState<string | null>(null);
  const [asking, startAsk] = useTransition();
  const stuck = !!error && /can.t cover the difference|enough filament/i.test(error) && !isAdmin && !!job.spoolId;
  const value = Number(g);
  const over = mode !== "estimate" && value * 1000 > job.estimateMg;
  return (
    <Dialog open={open} onClose={onClose} title={`Finish “${job.name}”`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit(mode === "estimate" ? null : value, mode === "estimate" ? null : mode, strategy); }}>
        <Segmented name="Usage" value={mode} onChange={setMode} options={[{ value: "estimate", label: "Use estimate" }, { value: "measured", label: "Weighed it" }, { value: "corrected", label: "Correct it" }]} />
        {mode === "estimate" ? (
          <p className="text-sm text-muted">Uses the <span className="num text-ink">{grams(job.estimateMg)}</span> set aside for this print. If you weighed the print, choose &ldquo;Weighed it&rdquo; for an exact figure.</p>
        ) : (
          <Field label={mode === "measured" ? "Measured weight" : "Corrected weight"} htmlFor="done-g">
            <UnitInput id="done-g" unit="g" required value={g} onChange={(e) => setG(e.target.value)} placeholder={(job.estimateMg / 1000).toFixed(1)} />
          </Field>
        )}
        {over && <StrategyField isAdmin={isAdmin} value={strategy} onChange={setStrategy} />}
        {error && !asked && <Notice tone="danger">{error}</Notice>}
        {stuck && !asked && (
          <Button type="button" variant="secondary" disabled={asking} onClick={() => startAsk(async () => {
            const res = await requestQuota(job.spoolId!, "settlement", value, null, job.id, `“${job.name}” used ${g} g`);
            setAsked(res.ok ? "Sent. An admin will record the print and cover the difference from the shared filament." : res.error);
          })}>Ask an admin to settle it</Button>
        )}
        {asked && <Notice tone="ok">{asked}</Notice>}
        <Button type="submit" variant="accent" disabled={pending || (mode !== "estimate" && !(value >= 0 && g !== ""))}>{pending ? "Saving…" : "Mark as printed"}</Button>
      </form>
    </Dialog>
  );
}

function FailDialog({ open, job, isAdmin, pending, error, onClose, onSubmit }: { open: boolean; job: ActionJob; isAdmin: boolean; pending: boolean; error: string | null; onClose: () => void; onSubmit: (mode: "percentage" | "estimated" | "measured", pct: number | null, g: number | null, reason: string | null, strategy: string) => void }) {
  const [mode, setMode] = useState<"percentage" | "estimated" | "measured">("percentage");
  const [pct, setPct] = useState("50");
  const [g, setG] = useState("");
  const [reason, setReason] = useState("");
  const [strategy, setStrategy] = useState("quota");
  const derived = mode === "percentage" ? Math.round((job.estimateMg * Number(pct)) / 100) : Math.round(Number(g) * 1000);
  return (
    <Dialog open={open} onClose={onClose} title={`Record failed print`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit(mode, mode === "percentage" ? Number(pct) : null, mode === "percentage" ? null : Number(g), reason || null, strategy); }}>
        <Segmented name="How much was used" value={mode} onChange={setMode} options={[{ value: "percentage", label: "% complete" }, { value: "estimated", label: "Estimate g" }, { value: "measured", label: "Weighed" }]} />
        {mode === "percentage" ? (
          <>
            <Field label="Roughly how far did it get?" htmlFor="pct">
              <div className="flex items-center gap-3">
                <input id="pct" type="range" min={0} max={100} value={pct} onChange={(e) => setPct(e.target.value)} className="flex-1 accent-[var(--accent)]" />
                <span className="num w-14 text-right">{pct}%</span>
              </div>
            </Field>
            <Notice tone="warn">Percentage is an approximation — prints don&apos;t extrude evenly over time. Weigh the failed part for an exact figure.</Notice>
          </>
        ) : (
          <Field label="Filament used" htmlFor="fail-g">
            <UnitInput id="fail-g" unit="g" value={g} onChange={(e) => setG(e.target.value)} required />
          </Field>
        )}
        <p className="text-sm text-muted">Counts <span className="num text-ink">{grams(derived || 0)}</span> as used by the failed print and gives the rest back to you.</p>
        {derived > job.estimateMg && <StrategyField isAdmin={isAdmin} value={strategy} onChange={setStrategy} />}
        <Field label="What happened?" htmlFor="reason">
          <Input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Spaghetti, warping, clog…" maxLength={300} />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" variant="danger" disabled={pending}>{pending ? "Saving…" : "Record failure"}</Button>
      </form>
    </Dialog>
  );
}

function CancelForm({ job, pending, error, onSubmit }: { job: ActionJob; pending: boolean; error: string | null; onSubmit: (g: number, reason: string | null) => void }) {
  const [g, setG] = useState("");
  const [reason, setReason] = useState("");
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit(Number(g || 0), reason || null); }}>
      <p className="text-sm text-muted">“{job.name}” already started, so the filament it used must be settled before cancelling. Enter 0 if nothing was extruded.</p>
      <Field label="Filament used" htmlFor="cancel-g">
        <UnitInput id="cancel-g" unit="g" value={g} onChange={(e) => setG(e.target.value)} placeholder="0" />
      </Field>
      <Field label="Reason" htmlFor="cancel-reason">
        <Input id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" variant="danger" disabled={pending}>Cancel and settle</Button>
    </form>
  );
}

"use client";

import { ArrowRight, Gift, Loader2, Scale } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { type RedistributionVariant, applyAllocation, previewAllocation, setRedistributionPolicy } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { planAllocation } from "@/lib/accounting/apportion";
import { grams, signedGrams } from "@/lib/format";

type Mode = "equal" | "custom" | "percentage";
type Policy = "reset" | "preserve_transfers";
type PreviewRow = {
  user_id: string;
  display_name: string;
  eligible: boolean;
  current_mg: number;
  proposed_mg: number;
  difference_mg: number;
  consumed_mg: number;
  reserved_mg: number;
  transfer_credit_mg: number | null;
  preserved_credit_mg: number | null;
};
type Conflict = { user_id: string; display_name: string; credit_mg: number; share_mg: number; target_mg: number };
type Preview = {
  ledger_version: number;
  policy: RedistributionVariant;
  feasible: boolean;
  preserved_fraction: number | null;
  conflicts: Conflict[];
  pool_mg: number;
  reserved_mg: number;
  unallocated_before_mg: number;
  unallocated_after_mg: number;
  members: PreviewRow[];
};

/**
 * Admin allocation editor: live client-side plan while typing (mirrors the SQL),
 * then an authoritative server preview, then an explicit confirmation that is
 * rejected if balances changed in between.
 */
export function AllocationEditor({
  spoolId,
  mode: initialMode,
  policy: initialPolicy,
  holdbackMg,
  poolMg,
  members,
  targets,
  hasConflict,
}: {
  spoolId: string;
  mode: Mode;
  policy: Policy;
  holdbackMg: number;
  poolMg: number;
  members: { userId: string; displayName: string; availableMg: number; color: string }[];
  targets: Record<string, { mg: number | null; bp: number | null }>;
  hasConflict?: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [policy, setPolicy] = useState<Policy>(initialPolicy);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(members.map((m) => [m.userId, initialMode === "percentage" ? String((targets[m.userId]?.bp ?? 0) / 100) : String(((targets[m.userId]?.mg ?? m.availableMg) / 1000).toFixed(1))])),
  );
  const [holdback, setHoldback] = useState(String(holdbackMg / 1000));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const parsedTargets = useMemo(() => {
    if (mode === "equal") return null;
    return Object.fromEntries(members.map((m) => [m.userId, Math.max(0, Math.round(Number(values[m.userId] || 0) * (mode === "percentage" ? 100 : 1000)))]));
  }, [mode, values, members]);
  const holdbackMgValue = mode === "equal" ? Math.round(Number(holdback || 0) * 1000) : 0;
  const live = planAllocation(mode, poolMg, members.map((m) => ({ userId: m.userId, currentMg: m.availableMg })), parsedTargets ?? {}, holdbackMgValue);
  const sum = mode === "percentage" ? Object.values(parsedTargets ?? {}).reduce((a, b) => a + b, 0) / 100 : null;
  const defaultVariant: RedistributionVariant = mode === "equal" && policy === "preserve_transfers" ? "preserve" : "reset";

  const switchMode = (m: Mode) => {
    setMode(m);
    setPreview(null);
    setDone(null);
    if (m === "percentage") {
      const each = Math.floor(10000 / Math.max(members.length, 1)) / 100;
      setValues(Object.fromEntries(members.map((x) => [x.userId, String(each)])));
    } else if (m === "custom") {
      setValues(Object.fromEntries(members.map((x) => [x.userId, (x.availableMg / 1000).toFixed(1)])));
    }
  };

  const runPreview = (variant: RedistributionVariant) =>
    start(async () => {
      setError(null);
      setDone(null);
      const res = await previewAllocation(spoolId, mode, parsedTargets, holdbackMgValue, mode === "equal" ? variant : undefined);
      if (!res.ok) setError(res.error);
      else setPreview(res.data as unknown as Preview);
    });

  const savePolicy = (p: Policy) =>
    start(async () => {
      setError(null);
      setPolicy(p);
      setPreview(null);
      const res = await setRedistributionPolicy(spoolId, p);
      if (!res.ok) setError(res.error);
      else {
        setDone(p === "preserve_transfers" ? "Gifts between members will be kept when people join or leave." : "Everyone will be evened out when people join or leave.");
        router.refresh();
      }
    });

  const showCredits = preview?.policy !== "reset" && mode === "equal" && preview?.members.some((r) => (r.transfer_credit_mg ?? 0) !== 0);

  return (
    <div className="flex flex-col gap-4">
      <Segmented name="How to split" value={mode} onChange={switchMode} options={[{ value: "equal", label: "Equal" }, { value: "custom", label: "Grams" }, { value: "percentage", label: "Percent" }]} />
      <p className="text-[13px] text-muted">
        Shares out the <span className="num text-ink">{grams(poolMg)}</span> nobody has used or set aside yet. Past prints and queued prints are never touched.
      </p>
      {mode === "equal" ? (
        <>
          <div className="rounded-xl border border-line p-3.5">
            <p className="label mb-2">When someone joins or leaves</p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="When someone joins or leaves">
              {([
                { v: "reset", icon: Scale, title: "Even everyone out", body: "Everyone gets the same amount again. Filament people gave each other is shared out too." },
                { v: "preserve_transfers", icon: Gift, title: "Keep gifts", body: "Everyone gets the same base amount, plus or minus what they gave or received and haven't used yet." },
              ] as const).map(({ v, icon: Icon, title, body }) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={policy === v}
                  disabled={pending}
                  onClick={() => policy !== v && savePolicy(v)}
                  className={cn("rounded-lg border p-3 text-left transition-colors", policy === v ? "border-ink bg-surface-2" : "border-line hover:border-line-strong")}
                >
                  <span className="flex items-center gap-2 text-sm font-medium"><Icon size={14} /> {title}</span>
                  <span className="mt-1 block text-[12px] text-muted">{body}</span>
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-3 text-sm">
            <span className="text-muted">Keep back for the household</span>
            <UnitInput unit="g" value={holdback} onChange={(e) => { setHoldback(e.target.value); setPreview(null); }} className="w-32" aria-label="Grams kept back for the household" />
          </label>
        </>
      ) : (
        <ul className="flex flex-col gap-2">
          {members.map((m) => (
            <li key={m.userId} className="flex items-center gap-3">
              <span className="size-2 rounded-full" style={{ background: m.color }} />
              <span className="min-w-0 flex-1 truncate text-sm">{m.displayName}</span>
              <span className="num w-20 text-right text-[12px] text-muted">{grams(live.targets[m.userId] ?? 0)}</span>
              <UnitInput unit={mode === "percentage" ? "%" : "g"} value={values[m.userId] ?? ""} onChange={(e) => { setValues((v) => ({ ...v, [m.userId]: e.target.value })); setPreview(null); }} className="w-32" aria-label={`${m.displayName} ${mode === "percentage" ? "percent" : "grams"}`} />
            </li>
          ))}
          <li className={cn("flex justify-end text-[13px]", live.error ? "text-danger" : "text-muted")}>
            {live.error ?? (sum !== null ? `${sum.toFixed(2)}% shared · ${grams(live.unallocatedAfterMg)} kept back` : `${grams(live.unallocatedAfterMg)} kept back`)}
          </li>
        </ul>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {done && <Notice tone="ok">{done}</Notice>}
      {!preview ? (
        <Button variant="secondary" disabled={pending || !!live.error} onClick={() => runPreview(hasConflict && mode === "equal" && policy === "preserve_transfers" ? "preserve" : defaultVariant)}>
          {pending ? <Loader2 size={14} className="animate-spin" /> : null} {hasConflict ? "Review the conflict" : "Preview changes"} <ArrowRight size={14} />
        </Button>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
          {!preview.feasible && (
            <Notice tone="warn" title="Some gifts can't all be kept">
              {preview.conflicts.map((c) => (
                <p key={c.user_id}>
                  {c.display_name} has given away <span className="num">{grams(-c.credit_mg)}</span> more than they received, but the new equal share is only{" "}
                  <span className="num">{grams(c.share_mg)}</span>. Keeping every gift would leave them at <span className="num">{signedGrams(c.target_mg)}</span>.
                </p>
              ))}
              <p className="mt-1">Choose: keep as much of the gifts as possible, or even everyone out.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => runPreview("preserve_best_effort")} disabled={pending}>Keep as much as possible</Button>
                <Button size="sm" variant="secondary" onClick={() => runPreview("reset")} disabled={pending}>Even everyone out</Button>
              </div>
            </Notice>
          )}
          {preview.policy === "preserve_best_effort" && preview.preserved_fraction != null && (
            <p className="text-[13px] text-muted">Keeps {Math.round(preview.preserved_fraction * 1000) / 10}% of every outstanding gift so nobody drops below zero.</p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <caption className="label mb-2 text-left">Preview</caption>
              <thead>
                <tr className="text-left">
                  {["Member", "Now", "After", "Change", ...(showCredits ? ["Gifts kept"] : []), "Printed", "Set aside"].map((h) => <th key={h} scope="col" className="label pb-2 font-normal">{h}</th>)}
                </tr>
              </thead>
              <tbody className="num">
                {preview.members.map((r) => (
                  <tr key={r.user_id} className="border-t border-line">
                    <td className="py-2 font-sans">{r.display_name}{!r.eligible && <span className="text-muted"> (not sharing)</span>}</td>
                    <td>{grams(r.current_mg)}</td>
                    <td className={cn("font-medium", r.proposed_mg < 0 && "text-danger")}>{grams(r.proposed_mg)}</td>
                    <td className={r.difference_mg > 0 ? "text-ok" : r.difference_mg < 0 ? "text-danger" : "text-muted"}>{signedGrams(r.difference_mg)}</td>
                    {showCredits && <td className="text-muted">{r.preserved_credit_mg ? signedGrams(r.preserved_credit_mg) : "—"}</td>}
                    <td className="text-muted">{grams(r.consumed_mg)}</td>
                    <td className="text-muted">{grams(r.reserved_mg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[13px] text-muted">
            Set aside for queued prints <span className="num text-ink">{grams(preview.reserved_mg)}</span> (protected) · Kept back <span className="num text-ink">{grams(preview.unallocated_before_mg)}</span> → <span className="num text-ink">{grams(preview.unallocated_after_mg)}</span>
          </p>
          <div className="flex gap-2">
            <Button variant="accent" disabled={pending || !preview.feasible} onClick={() => start(async () => {
              const res = await applyAllocation(spoolId, mode, parsedTargets, holdbackMgValue, preview.ledger_version, mode === "equal" ? preview.policy : undefined);
              if (!res.ok) { setError(res.error); setPreview(null); }
              else { setPreview(null); setDone("Done — the new split is saved and recorded."); router.refresh(); }
            })}>Confirm</Button>
            <Button variant="ghost" onClick={() => setPreview(null)}>Back</Button>
          </div>
        </div>
      )}
    </div>
  );
}

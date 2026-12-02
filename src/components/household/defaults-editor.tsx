"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveHouseholdDefaults } from "@/app/actions/spools";
import { Button } from "@/components/ui/button";
import { UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";

export interface HouseholdDefaults {
  mode: "equal" | "percentage";
  policy: "reset" | "preserve_transfers";
  excluded: string[];
  percentages: Record<string, number>;
}

/** Admin editor for how newly added spools are shared. Never changes existing spools. */
export function DefaultsEditor({ householdId, members, initial }: { householdId: string; members: { userId: string; displayName: string }[]; initial: HouseholdDefaults }) {
  const router = useRouter();
  const [mode, setMode] = useState(initial.mode);
  const [policy, setPolicy] = useState(initial.policy);
  const [excluded, setExcluded] = useState<string[]>(initial.excluded);
  const [pct, setPct] = useState<Record<string, string>>(() =>
    Object.fromEntries(members.map((m) => [m.userId, initial.percentages[m.userId] != null ? String(initial.percentages[m.userId] / 100) : String(Math.floor(10000 / members.length) / 100)])),
  );
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const sharing = members.filter((m) => !excluded.includes(m.userId));
  const total = sharing.reduce((a, m) => a + (Number(pct[m.userId]) || 0), 0);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-muted">Used automatically when anyone adds a new spool. Existing spools keep their own settings.</p>
      <fieldset>
        <legend className="label mb-2">Who shares new spools</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {members.map((m) => (
            <label key={m.userId} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <input type="checkbox" className="accent-[var(--accent)]" checked={!excluded.includes(m.userId)} onChange={(e) => setExcluded((x) => (e.target.checked ? x.filter((y) => y !== m.userId) : [...x, m.userId]))} />
              {m.displayName}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-[12px] text-muted">People who join later share new spools unless you untick them here.</p>
      </fieldset>
      <div>
        <p className="label mb-2">How to split</p>
        <Segmented name="Default split" value={mode} onChange={setMode} options={[{ value: "equal", label: "Equally" }, { value: "percentage", label: "By percentage" }]} />
      </div>
      {mode === "percentage" && (
        <ul className="flex flex-col gap-2">
          {sharing.map((m) => (
            <li key={m.userId} className="flex items-center gap-3 text-sm">
              <span className="flex-1">{m.displayName}</span>
              <UnitInput unit="%" value={pct[m.userId] ?? ""} onChange={(e) => setPct((p) => ({ ...p, [m.userId]: e.target.value }))} className="w-28" aria-label={`${m.displayName} percent`} />
            </li>
          ))}
          <li className={`text-right text-[13px] ${total > 100 ? "text-danger" : "text-muted"}`}>{total.toFixed(2)}% {total < 100 ? `· ${(100 - total).toFixed(2)}% kept back` : ""}</li>
        </ul>
      )}
      {mode === "equal" && (
        <div>
          <p className="label mb-2">When someone joins or leaves</p>
          <Segmented name="Default redistribution" value={policy} onChange={setPolicy} options={[{ value: "reset", label: "Even everyone out" }, { value: "preserve_transfers", label: "Keep gifts" }]} />
        </div>
      )}
      {msg && <Notice tone={msg.ok ? "ok" : "danger"}>{msg.text}</Notice>}
      <Button
        className="self-start"
        disabled={pending || (mode === "percentage" && total > 100)}
        onClick={() =>
          start(async () => {
            const res = await saveHouseholdDefaults(householdId, {
              mode,
              policy,
              excluded,
              percentages: mode === "percentage" ? Object.fromEntries(sharing.map((m) => [m.userId, Math.round((Number(pct[m.userId]) || 0) * 100)])) : {},
            });
            setMsg(res.ok ? { ok: true, text: "Saved. New spools will use these settings." } : { ok: false, text: res.error });
            if (res.ok) router.refresh();
          })
        }
      >
        Save defaults
      </Button>
    </div>
  );
}

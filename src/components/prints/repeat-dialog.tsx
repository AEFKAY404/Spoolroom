"use client";

import { FileSearch, Repeat2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { repeatPrint } from "@/app/actions/prints";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";

/**
 * Print a previous model again. Spoolroom keeps only metadata, so either reuse the
 * recorded settings, or choose the newly sliced G-code from this device to compare.
 */
export function RepeatButton({ jobId, name, spoolId, spools, size = "sm" }: { jobId: string; name: string; spoolId: string; spools: { id: string; name: string }[]; size?: "sm" | "md" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [spool, setSpool] = useState(spoolId);
  const [when, setWhen] = useState<"queued" | "draft">("queued");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button size={size} variant="secondary" onClick={() => setOpen(true)}><Repeat2 size={14} /> Print again</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Print “${name}” again`}>
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
            <h3 className="flex items-center gap-2 font-medium"><Repeat2 size={16} /> Repeat with previous settings</h3>
            <p className="text-sm text-muted">Uses the filament estimate recorded last time. This assumes you print the same G-code with the same settings. If you pick a different spool, Spoolroom recalculates for its material.</p>
            <Field label="Spool" htmlFor="repeat-spool">
              <Select id="repeat-spool" value={spool} onChange={(e) => setSpool(e.target.value)}>
                {spools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Segmented name="When" value={when} onChange={setWhen} options={[{ value: "queued", label: "Print soon" }, { value: "draft", label: "Save for later" }]} />
            {error && <Notice tone="danger">{error}</Notice>}
            <Button disabled={pending} onClick={() => start(async () => {
              setError(null);
              const res = await repeatPrint(jobId, when, spool);
              if (!res.ok) return setError(res.error);
              setOpen(false);
              router.push("/queue");
              router.refresh();
            })}>{pending ? "Adding…" : "Repeat"}</Button>
          </section>
          <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
            <h3 className="flex items-center gap-2 font-medium"><FileSearch size={16} /> Analyze a new version</h3>
            <p className="text-sm text-muted">Re-sliced it? Choose the new G-code from your device and see what changed — filament, time and settings. The file stays on your device.</p>
            <Link href={`/register?repeat=${jobId}`} className={buttonClass("secondary", "md")}>Choose the new G-code</Link>
          </section>
        </div>
      </Dialog>
    </>
  );
}

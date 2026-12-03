import { Clock3, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { JobActions } from "@/components/prints/job-actions";
import { SourceLink } from "@/components/prints/source-badge";
import { StatusTag, methodLabel } from "@/components/prints/status";
import { SpoolDot } from "@/components/spool/spool-graphic";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { PageHeader } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { type JobRow, getActiveJobs, getArtifacts, getPrinters, getSpools, thumbnailSrc } from "@/lib/data";
import { ago, duration, grams } from "@/lib/format";

export const metadata: Metadata = { title: "Print queue" };

export default async function QueuePage() {
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [jobs, spools, printers, members] = await Promise.all([getActiveJobs(hid), getSpools(hid, true), getPrinters(hid), getMembers(hid)]);
  const artifacts = await getArtifacts(jobs.map((j) => j.artifact_id));
  const member = (id: string) => members.find((m) => m.userId === id);
  const printing = jobs.filter((j) => j.status === "printing");
  const queued = jobs.filter((j) => j.status === "queued");
  const drafts = jobs.filter((j) => j.status === "draft" && (j.owner_id === ctx.userId || ctx.isAdmin));
  const activeMembers = members.filter((m) => m.status === "active").map((m) => ({ userId: m.userId, displayName: m.displayName }));
  const printerOpts = printers.map((p) => ({ id: p.id, name: p.name }));

  const row = (j: JobRow, i?: number) => {
    const s = spools.find((x) => x.id === j.spool_id);
    const m = member(j.owner_id);
    return (
      <li key={j.id} className="panel flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          {i !== undefined && <span className="num hidden w-7 text-lg text-faint sm:block">{String(i + 1).padStart(2, "0")}</span>}
          {thumbnailSrc(artifacts.get(j.artifact_id ?? "")) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumbnailSrc(artifacts.get(j.artifact_id ?? ""))!} alt="" width={40} height={40} className="size-10 shrink-0 rounded-lg border border-line bg-sunken object-contain" style={{ boxShadow: `inset 0 -3px 0 ${s?.color_hex ?? "transparent"}` }} />
          ) : (
            <SpoolDot color={s?.color_hex ?? "#999"} fraction={s ? s.remaining_mg / s.initial_net_mg : 0} size={40} />
          )}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 truncate font-medium"><Link href={`/history/${j.id}`} className="truncate hover:underline">{j.name}</Link> <StatusTag status={j.status} />{j.source_url && <SourceLink url={j.source_url} platform={j.source_platform} compact />}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
              <span className="flex items-center gap-1.5"><Avatar name={m?.displayName ?? "?"} color={m?.color} size={16} /> {m?.displayName ?? "Former member"}</span>
              <span>·</span>
              <span>{s?.name}</span>
              {j.estimated_duration_s ? <><span>·</span><span className="flex items-center gap-1"><Clock3 size={12} />{duration(j.estimated_duration_s)}</span></> : null}
              {j.status === "printing" && j.started_at && <><span>·</span><span>started {ago(j.started_at)}</span></>}
            </p>
          </div>
          <div className="text-right">
            <p className="num text-lg">{grams(j.estimate_mg)}</p>
            <p className="text-[11px] text-muted">{j.status === "draft" ? "not set aside yet" : "set aside"} · {methodLabel(j.estimate_method)}</p>
          </div>
        </div>
        <JobActions
          job={{ id: j.id, name: j.name, status: j.status, estimateMg: j.estimate_mg, ownerId: j.owner_id, printerId: j.printer_id, spoolId: j.spool_id }}
          canAct={j.owner_id === ctx.userId || ctx.isAdmin}
          isAdmin={ctx.isAdmin}
          printers={printerOpts}
          members={activeMembers}
        />
      </li>
    );
  };

  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Print queue" title={printing.length ? "Printing now" : queued.length ? `${queued.length} waiting` : "Queue is clear"} actions={<ButtonLink href="/register" variant="accent"><Plus size={16} /> Analyze G-code</ButtonLink>}>
        The printer isn&apos;t connected yet, so tap Start when you start a print and Finished when it comes off the bed.
      </PageHeader>
      {jobs.length === 0 && <EmptyState title="Nothing in the queue" action={<ButtonLink href="/register">Analyze a print</ButtonLink>}>When you add a print to the queue, its filament is set aside for you until it&apos;s finished.</EmptyState>}
      {printing.length > 0 && (
        <section className="mb-8" aria-label="Printing">
          <ul className="flex flex-col gap-3">{printing.map((j) => row(j))}</ul>
        </section>
      )}
      {queued.length > 0 && (
        <section className="mb-8" aria-labelledby="up-next">
          <h2 id="up-next" className="label mb-3">Up next</h2>
          <ol className="flex flex-col gap-3">{queued.map((j, i) => row(j, i))}</ol>
        </section>
      )}
      {drafts.length > 0 && (
        <section aria-labelledby="drafts">
          <h2 id="drafts" className="label mb-3 flex items-center gap-2">Saved for later <Tag>nothing set aside</Tag></h2>
          <ul className="flex flex-col gap-3">{drafts.map((j) => row(j))}</ul>
        </section>
      )}
    </div>
  );
}

import { ArrowUpRight, Clock3, Plus, Printer as PrinterIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AffordCheck } from "@/components/overview/afford";
import { AnimatedGrams } from "@/components/spool/animated-grams";
import { SpoolDot, SpoolGraphic } from "@/components/spool/spool-graphic";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { Meter } from "@/components/ui/meter";
import { Panel } from "@/components/ui/panel";
import { Stat } from "@/components/ui/stat";
import { Tag } from "@/components/ui/tag";
import { describeActivity } from "@/lib/activity";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getActiveJobs, getActivity, getPrinters, getQuotas, getSpools, getUnallocated } from "@/lib/data";
import { ago, duration, grams } from "@/lib/format";

export const metadata: Metadata = { title: "Overview" };

function secondsSince(iso: string | null | undefined) {
  return iso ? (Date.now() - new Date(iso).getTime()) / 1000 : 0;
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Late night" : h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

export default async function OverviewPage() {
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [members, spools, quotas, printers, jobs, activity, unallocated] = await Promise.all([
    getMembers(hid), getSpools(hid), getQuotas(hid), getPrinters(hid), getActiveJobs(hid), getActivity(hid, 8), getUnallocated(hid),
  ]);
  const nameOf = (id: string | null | undefined) => members.find((m) => m.userId === id)?.displayName ?? "Someone";
  const active = members.filter((m) => m.status === "active");
  const live = spools.filter((s) => s.status !== "empty");

  const printing = jobs.find((j) => j.status === "printing");
  const loadedId = printers.find((p) => p.loaded_spool_id)?.loaded_spool_id;
  const myQ = quotas.filter((q) => q.user_id === ctx.userId);
  const focus =
    spools.find((s) => s.id === (printing?.spool_id ?? loadedId)) ??
    [...live].sort((a, b) => (myQ.find((q) => q.spool_id === b.id)?.available_mg ?? 0) - (myQ.find((q) => q.spool_id === a.id)?.available_mg ?? 0))[0];

  const firstName = ctx.profile.display_name.split(" ")[0];

  if (!focus) {
    return (
      <div className="animate-[var(--animate-rise)]">
        <p className="label mb-2">{ctx.household.name}</p>
        <h1 className="mb-8 text-[40px] leading-none font-semibold tracking-[-0.04em] sm:text-[56px]">{greeting()}, {firstName}.</h1>
        <EmptyState icon={<SpoolDot color="#a3a19a" fraction={0.6} size={56} />} title="No filament yet" action={<ButtonLink href="/filament/new" variant="accent"><Plus size={16} /> Add your first spool</ButtonLink>}>
          Add a spool and Spoolroom splits it fairly between everyone in {ctx.household.name}.
        </EmptyState>
      </div>
    );
  }

  const fq = quotas.filter((q) => q.spool_id === focus.id);
  const mine = fq.find((q) => q.user_id === ctx.userId);
  const reservedTotal = fq.reduce((a, q) => a + q.reserved_mg, 0);
  const unalloc = unallocated.get(focus.id) ?? 0;
  const ring = [
    ...active.map((m) => ({ value: fq.find((q) => q.user_id === m.userId)?.available_mg ?? 0, color: m.color, label: `${m.displayName}: available` })),
    { value: reservedTotal, color: "var(--ink-2)", label: "Set aside for queued prints", hatched: true },
    { value: unalloc, color: "var(--faint)", label: "Shared pool" },
  ];
  const myAvailableAll = myQ.filter((q) => spools.some((s) => s.id === q.spool_id)).reduce((a, q) => a + q.available_mg, 0);
  const householdRemaining = spools.reduce((a, s) => a + s.remaining_mg, 0);
  const householdReserved = quotas.filter((q) => spools.some((s) => s.id === q.spool_id)).reduce((a, q) => a + q.reserved_mg, 0);
  const householdUsed = quotas.reduce((a, q) => a + q.consumed_mg + q.waste_mg, 0);
  const upcoming = jobs.filter((j) => j.status === "queued");
  const printer = printers.find((p) => p.id === printing?.printer_id) ?? printers[0];
  const elapsed = secondsSince(printing?.started_at);
  const progress = printing?.estimated_duration_s ? Math.min(0.99, elapsed / printing.estimated_duration_s) : null;

  return (
    <div className="flex flex-col gap-5 animate-[var(--animate-rise)]">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="label mb-2">{ctx.household.name}</p>
          <h1 className="text-[34px] leading-none font-semibold tracking-[-0.04em] sm:text-[48px]">{greeting()}, {firstName}.</h1>
        </div>
        <div className="flex items-center gap-2"><ButtonLink href="/help" variant="ghost" size="sm">How it works</ButtonLink><span className="hidden sm:contents"><ButtonLink href="/register" variant="accent"><Plus size={16} /> Analyze G-code</ButtonLink></span></div>
      </div>

      {/* Hero: my filament */}
      <section className="panel ticks dot-field grid overflow-hidden lg:grid-cols-[1.15fr_1fr]" aria-labelledby="hero-title">
        <div className="flex flex-col gap-7 p-6 sm:p-8">
          <div>
            <h2 id="hero-title" className="label">Available to you</h2>
            <p className="num mt-2 text-[76px] leading-[0.85] font-medium sm:text-[112px]">
              <AnimatedGrams mg={mine?.available_mg ?? 0} unit={false} />
              <span className="ml-2 text-[0.3em] tracking-normal text-muted">g</span>
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-[15px] text-ink-2">
              on <Link href={`/filament/${focus.id}`} className="font-medium underline decoration-line-strong underline-offset-4 hover:decoration-ink">{focus.name}</Link>
              <Tag>{focus.material_name}</Tag>
              {mine && !mine.eligible && <Tag tone="warn">Not shared with you</Tag>}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-4 border-t border-line pt-5">
            <Stat size="sm" label="Set aside" value={grams(mine?.reserved_mg ?? 0, { unit: false })} unit="g" sub="for your queued prints" />
            <Stat size="sm" label="Printed" value={grams((mine?.consumed_mg ?? 0) + (mine?.waste_mg ?? 0), { unit: false })} unit="g" sub="from this spool" />
            <Stat size="sm" label="All spools" value={grams(myAvailableAll, { unit: false })} unit="g" sub="yours in total" />
          </div>
          <AffordCheck availableMg={mine?.available_mg ?? 0} />
        </div>
        <div className="flex flex-col items-center justify-center gap-4 border-t border-line bg-surface/60 p-6 lg:border-t-0 lg:border-l">
          <SpoolGraphic color={focus.color_hex} remainingMg={focus.remaining_mg} capacityMg={focus.initial_net_mg} segments={ring} size={260} label={focus.color_name ?? focus.material_name} animateFromFull />
          <div className="text-center">
            <p className="num text-2xl">{grams(focus.remaining_mg)} <span className="text-base text-muted">/ {grams(focus.initial_net_mg)}</span></p>
            <p className="label mt-1">On the spool</p>
          </div>
          <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
            {active.map((m) => (
              <li key={m.userId} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: m.color }} />{m.displayName}</li>
            ))}
            {reservedTotal > 0 && <li className="flex items-center gap-1.5"><span className="hatch size-2 rounded-full text-ink-2" />Set aside</li>}
            {unalloc > 0 && <li className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-faint" />Shared pool</li>}
          </ul>
        </div>
      </section>

      {/* Printer */}
      <section className="panel flex flex-col gap-4 p-5 sm:flex-row sm:items-center" aria-label="Printer status">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-sunken"><PrinterIcon size={20} aria-hidden /></span>
          <div>
            <p className="font-medium">{printer?.name ?? "No printer"}</p>
            <p className="label">Manual status · not connected</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:px-4">
          {printing ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Tag tone="accent" dot>Printing</Tag>
                <span className="font-medium">{printing.name}</span>
                <span className="text-muted">by {nameOf(printing.owner_id)} · started {ago(printing.started_at)}</span>
              </p>
              {progress !== null && <Meter total={1} segments={[{ value: progress, color: "var(--accent)", label: "Estimated progress" }]} height={6} ticks={false} />}
            </>
          ) : (
            <p className="flex items-center gap-2 text-sm">
              <Tag tone={printer?.manual_status === "idle" ? "ok" : "warn"}>{printer?.manual_status ?? "idle"}</Tag>
              <span className="text-muted">{upcoming.length ? `${upcoming.length} print${upcoming.length > 1 ? "s" : ""} waiting` : "Nothing queued"}</span>
            </p>
          )}
        </div>
        <ButtonLink href="/queue" variant="secondary" size="sm">Queue <ArrowUpRight size={14} /></ButtonLink>
      </section>

      {/* Household stats */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Household totals">
        {[
          ["Total filament", householdRemaining],
          ["Set aside", householdReserved],
          ["Printed so far", householdUsed],
          ["Spools", null],
        ].map(([label, mg]) => (
          <div key={label as string} className="panel p-4">
            <Stat size="sm" label={label as string} value={mg === null ? spools.length : grams(mg as number, { unit: false, dp: (mg as number) >= 10000 ? 0 : 1 })} unit={mg === null ? undefined : "g"} />
          </div>
        ))}
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Panel title={`Balances · ${focus.name}`} action={<Link href={`/filament/${focus.id}`} className="text-[13px] text-muted hover:text-ink">Details</Link>}>
          <ul className="flex flex-col gap-4">
            {active.map((m) => {
              const q = fq.find((x) => x.user_id === m.userId);
              const max = Math.max(...fq.map((x) => x.available_mg + x.reserved_mg), 1);
              return (
                <li key={m.userId} className="flex items-center gap-3">
                  <Avatar name={m.displayName} color={m.color} url={m.avatarUrl} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">{m.displayName}{m.userId === ctx.userId && <span className="text-muted"> · you</span>}</span>
                      <span className="num text-sm">{q?.eligible === false ? <span className="text-muted">excluded</span> : grams(q?.available_mg ?? 0)}</span>
                    </div>
                    <Meter total={max} ticks={false} height={6} segments={[
                      { value: q?.available_mg ?? 0, color: m.color, label: "Available" },
                      { value: q?.reserved_mg ?? 0, color: m.color, label: "Reserved", hatched: true },
                    ]} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel title="Up next" action={<Link href="/queue" className="text-[13px] text-muted hover:text-ink">All</Link>}>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted">The queue is empty. <Link href="/register" className="text-ink underline underline-offset-4">Analyze a print</Link></p>
            ) : (
              <ol className="flex flex-col divide-y divide-line">
                {upcoming.slice(0, 4).map((j, i) => (
                  <li key={j.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className="num w-5 text-sm text-faint">{String(i + 1).padStart(2, "0")}</span>
                    <SpoolDot color={spools.find((s) => s.id === j.spool_id)?.color_hex ?? "#999"} size={22} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{j.name}</span>
                    <span className="hidden text-[13px] text-muted sm:inline">{nameOf(j.owner_id)}</span>
                    <span className="num text-sm">{grams(j.estimate_mg)}</span>
                    {j.estimated_duration_s ? <span className="hidden items-center gap-1 text-[12px] text-muted sm:flex"><Clock3 size={12} />{duration(j.estimated_duration_s)}</span> : null}
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <Panel title="Recent activity">
            {activity.length === 0 ? (
              <p className="text-sm text-muted">Nothing yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {activity.map((a) => (
                  <li key={a.id} className="flex gap-3 text-sm">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-line-strong" />
                    <p className="min-w-0 flex-1"><span className="font-medium">{nameOf(a.actor_id)}</span> <span className="text-ink-2">{describeActivity(a, nameOf)}</span></p>
                    <time className="shrink-0 text-[12px] text-faint" dateTime={a.created_at}>{ago(a.created_at)}</time>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {spools.length > 1 && (
        <section aria-label="All spools">
          <h2 className="label mb-3">Spools</h2>
          <div className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {spools.map((s) => {
              const q = quotas.find((x) => x.spool_id === s.id && x.user_id === ctx.userId);
              return (
                <Link key={s.id} href={`/filament/${s.id}`} className="panel flex min-w-56 items-center gap-3 p-3.5 transition-colors hover:border-line-strong">
                  <SpoolDot color={s.color_hex} fraction={s.remaining_mg / s.initial_net_mg} size={40} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{s.name}</p>
                    <p className="num text-[13px] text-muted">{grams(q?.available_mg ?? 0)} yours · {grams(s.remaining_mg)}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

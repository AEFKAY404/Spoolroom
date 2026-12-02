import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { BarList, UsageColumns } from "@/components/prints/charts";
import { JobActions } from "@/components/prints/job-actions";
import { SourceLink } from "@/components/prints/source-badge";
import { StatusTag, estimateLabel, methodLabel } from "@/components/prints/status";
import { SpoolDot } from "@/components/spool/spool-graphic";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { Input, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Stat } from "@/components/ui/stat";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getArtifacts, getHistory, getPrinters, getSpools, thumbnailSrc } from "@/lib/data";
import { date, duration, grams, money } from "@/lib/format";
import { PeriodSwitch } from "./period-switch";

export const metadata: Metadata = { title: "History" };

type SP = { q?: string; status?: string; member?: string; spool?: string; period?: "day" | "week" | "month" };

function bucketKey(d: Date, period: "day" | "week" | "month") {
  if (period === "month") return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const x = new Date(d);
  if (period === "week") x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const period = sp.period ?? "week";
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [all, list, spools, members, printers] = await Promise.all([
    getHistory(hid, { limit: 2000 }),
    getHistory(hid, { status: sp.status, owner: sp.member, spool: sp.spool, q: sp.q }),
    getSpools(hid, true),
    getMembers(hid),
    getPrinters(hid),
  ]);
  const artifacts = await getArtifacts(list.map((j) => j.artifact_id));

  const spool = (id: string) => spools.find((s) => s.id === id);
  const member = (id: string) => members.find((m) => m.userId === id);
  const pricePerMg = (id: string) => {
    const s = spool(id);
    return s?.purchase_price_cents ? s.purchase_price_cents / s.initial_net_mg : null;
  };

  // Analytics
  const completed = all.filter((j) => j.status === "completed");
  const failed = all.filter((j) => j.status === "failed");
  const wasteJobs = all.filter((j) => j.status !== "completed" && (j.settled_mg ?? 0) > 0);
  const totalConsumed = completed.reduce((a, j) => a + (j.settled_mg ?? 0), 0);
  const totalWaste = wasteJobs.reduce((a, j) => a + (j.settled_mg ?? 0), 0);
  const attempted = completed.length + failed.length;
  const successRate = attempted ? completed.length / attempted : null;
  const hours = all.reduce((a, j) => {
    const span = j.started_at && j.finished_at ? new Date(j.finished_at).getTime() - new Date(j.started_at).getTime() : 0;
    if (span > 60_000) return a + span / 3.6e6;
    return a + (j.status === "completed" && j.estimated_duration_s ? j.estimated_duration_s / 3600 : 0);
  }, 0);
  const costs = completed.map((j) => (pricePerMg(j.spool_id) ?? 0) * (j.settled_mg ?? 0)).filter((c) => c > 0);
  const avgCost = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null;
  const measuredShare = completed.length ? completed.filter((j) => j.settlement_method === "measured" || j.settlement_method === "corrected").length / completed.length : 0;

  const used = (j: (typeof all)[number]) => j.settled_mg ?? 0;
  const byMember = members
    .map((m) => ({ label: m.displayName, value: all.filter((j) => j.owner_id === m.userId).reduce((a, j) => a + used(j), 0), color: m.color }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const materials = [...new Set(spools.map((s) => s.material_name))];
  const byMaterial = materials
    .map((mat, i) => ({ label: mat, value: all.filter((j) => spool(j.spool_id)?.material_name === mat).reduce((a, j) => a + used(j), 0), color: ["#2f5bd3", "#c08a00", "#8b46c9", "#138a4a", "#d7347e", "#0e9aa7"][i % 6] }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const bySpool = spools
    .map((s) => ({ label: s.name, value: all.filter((j) => j.spool_id === s.id).reduce((a, j) => a + used(j), 0), color: s.color_hex, hint: s.material_name }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);

  const n = period === "day" ? 14 : period === "week" ? 12 : 12;
  const now = new Date();
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    if (period === "day") d.setDate(d.getDate() - i);
    else if (period === "week") d.setDate(d.getDate() - i * 7);
    else d.setMonth(d.getMonth() - i, 1);
    keys.push(bucketKey(d, period));
  }
  const buckets = keys.map((k) => ({ label: k, consumed: 0, waste: 0 }));
  for (const j of all) {
    if (!j.finished_at) continue;
    const b = buckets.find((x) => x.label === bucketKey(new Date(j.finished_at!), period));
    if (!b) continue;
    if (j.status === "completed") b.consumed += used(j);
    else b.waste += used(j);
  }

  const activeMembers = members.filter((m) => m.status === "active").map((m) => ({ userId: m.userId, displayName: m.displayName }));
  const qs = (extra: Partial<SP>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...extra }).filter(([, v]) => v) as [string, string][]);
    return `?${p.toString()}`;
  };

  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Print history" title="Every gram, accounted for">
        Estimates and measured values are labelled separately. Costs use each spool&apos;s purchase price.
      </PageHeader>

      <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Totals">
        <div className="panel p-4"><Stat size="sm" label="Printed" value={grams(totalConsumed, { unit: false, dp: 0 })} unit="g" sub={`${Math.round(measuredShare * 100)}% measured`} /></div>
        <div className="panel p-4"><Stat size="sm" label="Failed waste" value={grams(totalWaste, { unit: false, dp: 0 })} unit="g" tone={totalWaste > 0 ? "danger" : undefined} /></div>
        <div className="panel p-4"><Stat size="sm" label="Success rate" value={successRate == null ? "—" : Math.round(successRate * 100)} unit={successRate == null ? undefined : "%"} sub={`${completed.length} of ${attempted}`} /></div>
        <div className="panel p-4"><Stat size="sm" label="Print time" value={hours.toFixed(1)} unit="h" /></div>
        <div className="panel col-span-2 p-4 md:col-span-1"><Stat size="sm" label="Avg cost / print" value={avgCost == null ? "—" : money(avgCost, ctx.household.currency)} sub="estimated from price" /></div>
      </section>

      <div className="mb-8 grid gap-5 lg:grid-cols-3">
        <Panel title="Usage over time" className="lg:col-span-2" action={<PeriodSwitch value={period} />}>
          <UsageColumns buckets={buckets.map((b) => ({ ...b, label: period === "month" ? b.label : b.label.slice(5) }))} />
        </Panel>
        <Panel title="By member"><BarList rows={byMember} /></Panel>
        <Panel title="By material"><BarList rows={byMaterial} /></Panel>
        <Panel title="By spool" className="lg:col-span-2"><BarList rows={bySpool} /></Panel>
      </div>

      <form className="mb-4 flex flex-col gap-2 sm:flex-row" role="search" aria-label="Filter prints">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <Input name="q" defaultValue={sp.q} placeholder="Search prints" className="pl-10" aria-label="Search prints" />
        </div>
        <Select name="status" defaultValue={sp.status ?? ""} aria-label="Status" className="sm:w-40">
          <option value="">All outcomes</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Cancelled</option>
        </Select>
        <Select name="member" defaultValue={sp.member ?? ""} aria-label="Member" className="sm:w-44">
          <option value="">Everyone</option>
          {members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
        </Select>
        <Select name="spool" defaultValue={sp.spool ?? ""} aria-label="Spool" className="sm:w-44">
          <option value="">All spools</option>
          {spools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <input type="hidden" name="period" value={period} />
        <button className={buttonClass("primary", "md", "h-11")}>Filter</button>
      </form>

      {list.length === 0 ? (
        <EmptyState title="No prints match">{sp.q || sp.status || sp.member || sp.spool ? <Link className="underline" href={qs({ q: undefined, status: undefined, member: undefined, spool: undefined })}>Clear filters</Link> : "Finished prints will appear here."}</EmptyState>
      ) : (
        <div className="panel overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,2fr)_1fr_1fr_0.8fr_0.9fr_0.7fr_auto] gap-4 border-b border-line px-5 py-3 md:grid">
            {["Print", "Printed by", "Estimate", "Settled", "Date", "Time", ""].map((h) => <span key={h} className="label">{h}</span>)}
          </div>
          <ul className="divide-y divide-line">
            {list.map((j) => {
              const s = spool(j.spool_id);
              const m = member(j.owner_id);
              const cost = (pricePerMg(j.spool_id) ?? 0) * (j.settled_mg ?? 0);
              return (
                <li key={j.id} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 px-5 py-4 md:grid-cols-[minmax(0,2fr)_1fr_1fr_0.8fr_0.9fr_0.7fr_auto] md:items-center">
                  <div className="flex min-w-0 items-center gap-3">
                    {thumbnailSrc(artifacts.get(j.artifact_id ?? "")) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumbnailSrc(artifacts.get(j.artifact_id ?? ""))!} alt="" width={30} height={30} className="size-[30px] shrink-0 rounded-md border border-line bg-sunken object-contain" />
                    ) : (
                      <SpoolDot color={s?.color_hex ?? "#999"} size={30} />
                    )}
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 truncate font-medium"><Link href={`/history/${j.id}`} className="truncate hover:underline">{j.name}</Link> {j.status !== "completed" && <StatusTag status={j.status} />}</p>
                      <p className="truncate text-[12px] text-muted">{s?.name}{j.failure_reason ? ` · ${j.failure_reason}` : ""}{cost > 0 ? ` · ≈${money(cost, ctx.household.currency)}` : ""}</p>
                    </div>
                  </div>
                  <span className="text-sm md:order-none">{m?.displayName ?? "Former member"}{m?.status !== "active" && <span className="text-muted"> (left)</span>}</span>
                  <span className="num text-sm text-muted">{grams(j.estimate_mg)} <span className="text-[11px]">{estimateLabel(j.estimate_method, j.estimate_origin, true)}</span></span>
                  <span className="num text-sm">
                    {grams(j.settled_mg)}{" "}
                    {j.settlement_method && <Tag tone={j.settlement_method === "measured" || j.settlement_method === "corrected" ? "ok" : j.settlement_method === "percentage" ? "warn" : "neutral"} className="ml-1 h-5 px-1.5 text-[10px]">{methodLabel(j.settlement_method)}</Tag>}
                  </span>
                  <span className="text-sm text-muted">{date(j.finished_at)}</span>
                  <span className="num text-sm text-muted">{j.started_at && j.finished_at && new Date(j.finished_at) > new Date(j.started_at) ? duration((new Date(j.finished_at).getTime() - new Date(j.started_at).getTime()) / 1000) : duration(j.estimated_duration_s)}</span>
                  <div className="col-span-2 flex items-center justify-end gap-1 md:col-span-1">
                    {j.source_url && <SourceLink url={j.source_url} platform={j.source_platform} compact className={buttonClass("ghost", "sm")} />}
                    <JobActions job={{ id: j.id, name: j.name, status: j.status, estimateMg: j.estimate_mg, ownerId: j.owner_id, printerId: j.printer_id, spoolId: j.spool_id }} canAct isAdmin={ctx.isAdmin} printers={printers.map((p) => ({ id: p.id, name: p.name }))} members={activeMembers} spools={spools.filter((x) => x.status !== "archived" && x.status !== "empty").map((x) => ({ id: x.id, name: x.name }))} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SpoolGraphic } from "@/components/spool/spool-graphic";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { PageHeader } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { getHouseholdContext } from "@/lib/context";
import { getPrinters, getQuotas, getSpools } from "@/lib/data";
import { grams, kg } from "@/lib/format";

export const metadata: Metadata = { title: "Filament" };

const STATUS_TONE = { new: "info", partially_used: "neutral", active: "accent", stored: "neutral", empty: "warn", archived: "neutral" } as const;

export default async function FilamentPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const { archived } = await searchParams;
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [spools, quotas, printers] = await Promise.all([getSpools(hid, true), getQuotas(hid), getPrinters(hid)]);
  const shown = spools.filter((s) => (archived ? s.status === "archived" : s.status !== "archived"));
  const total = spools.filter((s) => s.status !== "archived").reduce((a, s) => a + s.remaining_mg, 0);
  const loaded = new Set(printers.map((p) => p.loaded_spool_id));
  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Filament inventory" title={kg(total)} actions={<ButtonLink href="/filament/new" variant="accent"><Plus size={16} /> Add spool</ButtonLink>}>
        on {spools.filter((s) => s.status !== "archived").length} spools. Each spool has its own allocation between members.
      </PageHeader>
      <div className="mb-5 flex gap-2 text-sm">
        <Link href="/filament" className={!archived ? "font-medium underline underline-offset-4" : "text-muted"}>Current</Link>
        <span className="text-faint">/</span>
        <Link href="/filament?archived=1" className={archived ? "font-medium underline underline-offset-4" : "text-muted"}>Archived</Link>
      </div>
      {shown.length === 0 ? (
        <EmptyState title={archived ? "No archived spools" : "No spools yet"} action={!archived && <ButtonLink href="/filament/new">Add a spool</ButtonLink>}>Spools you add are shared equally between members by default.</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((s) => {
            const mine = quotas.find((q) => q.spool_id === s.id && q.user_id === ctx.userId);
            return (
              <li key={s.id}>
                <Link href={`/filament/${s.id}`} className="panel group flex h-full flex-col gap-4 p-5 transition-[border-color,transform] hover:-translate-y-0.5 hover:border-line-strong">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-lg font-semibold tracking-tight">{s.name}</p>
                      <p className="text-[13px] text-muted">{[s.brand, s.material_name, `${Number(s.diameter_mm)} mm`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <Tag tone={loaded.has(s.id) ? "accent" : STATUS_TONE[s.status]} dot={loaded.has(s.id)}>{loaded.has(s.id) ? "loaded" : s.status.replace("_", " ")}</Tag>
                  </div>
                  <div className="flex items-center gap-4">
                    <SpoolGraphic color={s.color_hex} remainingMg={s.remaining_mg} capacityMg={s.initial_net_mg} size={120} />
                    <div className="flex flex-col gap-3">
                      <div>
                        <p className="label">Remaining</p>
                        <p className="num text-2xl">{grams(s.remaining_mg)}</p>
                      </div>
                      <div>
                        <p className="label">Yours</p>
                        <p className="num text-lg">{mine?.eligible === false ? <span className="text-muted">—</span> : grams(mine?.available_mg ?? 0)}</p>
                      </div>
                    </div>
                  </div>
                  <p className="mt-auto flex items-center justify-between text-[12px] text-muted">
                    <span>{s.spool_allocation_policies?.mode ?? "equal"} split</span>
                    <span>{s.storage_location}</span>
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

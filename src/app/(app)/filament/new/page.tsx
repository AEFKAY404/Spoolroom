import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getMaterials, getPrinters } from "@/lib/data";
import { SpoolForm } from "./spool-form";

export const metadata: Metadata = { title: "Add spool" };

export default async function NewSpoolPage({ searchParams }: { searchParams: Promise<{ first?: string }> }) {
  const { first } = await searchParams;
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [materials, members, printers, { data: defaults }] = await Promise.all([
    getMaterials(hid),
    getMembers(hid),
    getPrinters(hid),
    ctx.supabase.from("household_allocation_defaults").select("allocation_mode, redistribution_policy, excluded_user_ids, percentages").eq("household_id", hid).maybeSingle(),
  ]);
  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow={first ? "Household created" : "Filament inventory"} title={first ? "Add your first spool" : "Add a spool"}>
        It&apos;s shared using your household&apos;s settings. Administrators can change the split for any spool later.
      </PageHeader>
      <SpoolForm
        householdId={hid}
        isAdmin={ctx.isAdmin}
        currency={ctx.household.currency}
        defaults={defaults ? { mode: defaults.allocation_mode as "equal" | "percentage", policy: defaults.redistribution_policy, excluded: defaults.excluded_user_ids, percentages: defaults.percentages as Record<string, number> } : null}
        userId={ctx.userId}
        materials={materials.map((m) => ({ id: m.id, name: m.name, density: Number(m.density_g_cm3) }))}
        members={members.filter((m) => m.status === "active").map((m) => ({ userId: m.userId, displayName: m.displayName }))}
        printers={printers.map((p) => ({ id: p.id, name: p.name }))}
      />
    </div>
  );
}

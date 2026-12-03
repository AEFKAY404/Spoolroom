import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/panel";
import { type RepeatSource, UploadFlow } from "@/components/upload/upload-flow";
import { getHouseholdContext, getMembers } from "@/lib/context";
import { getJob, getPrinters, getQuotas, getSpools } from "@/lib/data";

export const metadata: Metadata = { title: "Analyze G-code" };

export default async function AnalyzePage({ searchParams }: { searchParams: Promise<{ repeat?: string }> }) {
  const { repeat: repeatId } = await searchParams;
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [spools, quotas, printers, members] = await Promise.all([getSpools(hid), getQuotas(hid), getPrinters(hid), getMembers(hid)]);

  // "Analyze a new version" of an earlier print: load its metadata for comparison.
  let repeat: RepeatSource | null = null;
  if (repeatId && /^[0-9a-f-]{36}$/i.test(repeatId)) {
    const job = await getJob(repeatId);
    if (job && job.artifact_id !== undefined) {
      const [{ data: artifact }, { data: analysis }] = await Promise.all([
        job.artifact_id ? ctx.supabase.from("print_artifacts").select("content_sha256").eq("id", job.artifact_id).maybeSingle() : Promise.resolve({ data: null }),
        job.analysis_id ? ctx.supabase.from("print_analysis").select("layer_height_mm, infill_percent, supports, slicer_name").eq("id", job.analysis_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      repeat = {
        id: job.id,
        name: job.name,
        description: job.description,
        sourceUrl: job.source_url,
        spoolId: job.spool_id,
        sha256: artifact?.content_sha256 ?? null,
        estimateMg: job.estimate_mg,
        settledMg: job.settled_mg,
        durationS: job.estimated_duration_s,
        layerHeightMm: analysis?.layer_height_mm ?? null,
        infillPercent: analysis?.infill_percent ?? null,
        supports: analysis?.supports ?? null,
        slicer: analysis?.slicer_name ?? null,
      };
    }
  }

  const usable = spools.filter((s) => s.status !== "empty");
  const mine = (id: string) => quotas.find((q) => q.spool_id === id && q.user_id === ctx.userId);
  const loaded = printers.find((p) => p.loaded_spool_id)?.loaded_spool_id ?? null;
  const defaultSpool =
    usable.find((s) => s.id === loaded && mine(s.id)?.eligible) ??
    [...usable].sort((a, b) => (mine(b.id)?.available_mg ?? 0) - (mine(a.id)?.available_mg ?? 0))[0];
  return (
    <div className="animate-[var(--animate-rise)]">
      <PageHeader eyebrow="Analyze G-code" title={repeat ? `Print “${repeat.name}” again` : "What are we printing?"}>
        Choose the .gcode file from your slicer. It&apos;s read on this device to work out the filament it needs — the file itself is never uploaded.
      </PageHeader>
      <div id="spool-list-top" />
      <UploadFlow
        householdId={hid}
        isAdmin={ctx.isAdmin}
        repeat={repeat}
        defaultSpoolId={defaultSpool?.id ?? null}
        printers={printers.map((p) => ({ id: p.id, name: p.name }))}
        members={members.filter((m) => m.status === "active" && m.userId !== ctx.userId).map((m) => ({ userId: m.userId, displayName: m.displayName, color: m.color }))}
        spools={usable.map((s) => ({
          id: s.id,
          name: s.name,
          material: s.material_name,
          colorHex: s.color_hex,
          diameterMm: Number(s.diameter_mm),
          density: Number(s.density_g_cm3),
          remainingMg: s.remaining_mg,
          capacityMg: s.initial_net_mg,
          availableMg: mine(s.id)?.available_mg ?? 0,
          eligible: mine(s.id)?.eligible ?? false,
          status: s.status,
        }))}
      />
    </div>
  );
}

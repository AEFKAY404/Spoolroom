import type { Metadata, Viewport } from "next";
import { getHouseholdContext } from "@/lib/context";
import { getJob, getPrinters, getQuotas, getSpools } from "@/lib/data";
import { profileFromRow } from "@/lib/printers/profile";
import { parseSliceConfig } from "@/lib/slicing/slice-config";
import type { QualityPresetId } from "@/lib/slicing/settings/presets";
import type { PrintSettings } from "@/lib/slicing/settings/schema";
import { type HistoricalJob } from "@/studio/ui/studio-shell";
import { StudioWithLearn } from "@/studio/learn/studio-learn";

export const metadata: Metadata = { title: "Studio", robots: { index: false, follow: false } };
export const viewport: Viewport = { viewportFit: "cover" };

/**
 * Spoolroom Studio — the local 3D workspace. Only metadata is loaded from the server;
 * the G-code is opened from this device and never leaves it.
 */
export default async function StudioPage({ searchParams }: { searchParams: Promise<{ job?: string; from?: string; budget?: string; diag?: string; render?: string; mode?: string; settingsFrom?: string }> }) {
  const { job: jobId, from, budget, diag, render, mode, settingsFrom } = await searchParams;
  const ctx = await getHouseholdContext();
  const hid = ctx.household.id;
  const [printers, spools, quotas] = await Promise.all([getPrinters(hid), getSpools(hid), getQuotas(hid)]);

  let job: HistoricalJob | null = null;
  if (jobId && /^[0-9a-f-]{36}$/i.test(jobId)) {
    const j = await getJob(jobId);
    if (j) {
      const { data: artifact } = j.artifact_id
        ? await ctx.supabase.from("print_artifacts").select("content_sha256, original_filename, file_size_bytes").eq("id", j.artifact_id).maybeSingle()
        : { data: null };
      job = {
        id: j.id,
        name: j.name,
        sha256: artifact?.content_sha256 ?? null,
        fileName: artifact?.original_filename ?? null,
        sizeBytes: artifact?.file_size_bytes ?? null,
        estimateMg: j.estimate_mg,
        spoolId: j.spool_id,
      };
    }
  }

  // "Open in Studio with these settings": the print settings stored with a registered print.
  let initialSlice: { name: string; quality: QualityPresetId; settings: PrintSettings } | null = null;
  if (settingsFrom && /^[0-9a-f-]{36}$/i.test(settingsFrom)) {
    const j = await getJob(settingsFrom);
    if (j?.artifact_id) {
      const { data } = await ctx.supabase.from("print_artifacts").select("slice_config").eq("id", j.artifact_id).maybeSingle();
      const parsed = parseSliceConfig(data?.slice_config ?? null);
      if (parsed) initialSlice = { name: j.name, quality: parsed.config.quality, settings: parsed.settings };
    }
  }

  const mine = (id: string) => quotas.find((q) => q.spool_id === id && q.user_id === ctx.userId);
  const usable = spools.filter((s) => s.status !== "empty" && s.status !== "archived");
  const loaded = printers.find((p) => p.loaded_spool_id)?.loaded_spool_id ?? null;
  return (
    <StudioWithLearn
      from={from === "analyze" ? "analyze" : null}
      budgetOverride={budget ? Number(budget) : undefined}
      diag={diag === "1"}
      initialMode={(mode === "prepare" || initialSlice) && !jobId && from !== "analyze" ? "prepare" : "preview"}
      initialSlice={initialSlice}
      renderOff={diag === "1" && render === "off"}
      printers={printers.map((p) => profileFromRow(p))}
      job={job}
      defaultSpoolId={job?.spoolId ?? loaded ?? usable[0]?.id ?? null}
      spools={usable.map((s) => ({
        id: s.id,
        name: s.name,
        material: s.material_name,
        colorHex: s.color_hex,
        diameterMm: Number(s.diameter_mm),
        density: Number(s.density_g_cm3),
        availableMg: mine(s.id)?.available_mg ?? 0,
        eligible: mine(s.id)?.eligible ?? false,
      }))}
    />
  );
}

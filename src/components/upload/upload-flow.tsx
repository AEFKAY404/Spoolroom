"use client";

import { AlertTriangle, ArrowRight, Check, CircleSlash, Clock3, Copy, Cuboid, Layers3, Loader2, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { findPreviousPrints, submitPrint } from "@/app/actions/prints";
import { requestQuota } from "@/app/actions/spools";
import { SourceMark } from "@/components/prints/source-badge";
import { SpoolDot } from "@/components/spool/spool-graphic";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea, UnitInput } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { Tag, type Tone } from "@/components/ui/tag";
import { LARGE_FILE_WARNING_BYTES } from "@/lib/env";
import { formatRemaining } from "@/lib/eta";
import { ago, duration, grams } from "@/lib/format";
import { estimateMassMg, toStoredAnalysis } from "@/lib/gcode";
import { toSubmittedAnalysis } from "@/lib/gcode/submission";
import { PLATFORMS, detectPlatform, validateSourceUrl } from "@/lib/sources";
import { type StudioSession, studioSession } from "@/studio/session";
import { Dropzone } from "./dropzone";
import { useLocalAnalysis } from "./use-local-analysis";

export interface UploadSpool {
  id: string;
  name: string;
  material: string;
  colorHex: string;
  diameterMm: number;
  density: number;
  remainingMg: number;
  capacityMg: number;
  availableMg: number;
  eligible: boolean;
  status: string;
}

export interface RepeatSource {
  id: string;
  name: string;
  description: string | null;
  sourceUrl: string | null;
  spoolId: string;
  sha256: string | null;
  estimateMg: number;
  settledMg: number | null;
  durationS: number | null;
  layerHeightMm: number | null;
  infillPercent: number | null;
  supports: string | null;
  slicer: string | null;
}

const METHOD_LABEL: Record<string, string> = {
  metadata_mass: "Slicer-reported weight, read on this device",
  metadata_length: "Slicer's filament length × this spool's density (recalculated by Spoolroom)",
  metadata_volume: "Slicer's filament volume × this spool's density (recalculated by Spoolroom)",
  extrusion: "Measured from the toolpath on this device × this spool's density",
  none: "Not available",
};
const CONF_TONE: Record<string, Tone> = { high: "ok", medium: "info", low: "warn", none: "danger" };

function Progress({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-[13px]">
        <span className="label">{label}</span>
        <span className="num text-muted">{Math.round(value * 100)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${value * 100}%` }} />
      </div>
    </div>
  );
}

export function UploadFlow({
  householdId,
  spools,
  printers,
  members,
  defaultSpoolId,
  repeat,
}: {
  householdId: string;
  spools: UploadSpool[];
  printers: { id: string; name: string }[];
  members: { userId: string; displayName: string; color: string }[];
  defaultSpoolId: string | null;
  isAdmin?: boolean;
  repeat?: RepeatSource | null;
}) {
  const router = useRouter();
  const local = useLocalAnalysis();
  // The chosen File (a reference, not a copy) so the same file can be opened in Studio.
  const [file, setFile] = useState<File | null>(null);
  const [spoolId, setSpoolId] = useState<string | null>(repeat?.spoolId ?? defaultSpoolId);
  const [status, setStatus] = useState<"queued" | "draft" | "completed">("queued");
  const [manual, setManual] = useState(false);
  const [manualG, setManualG] = useState("");
  const [actualG, setActualG] = useState("");
  const [name, setName] = useState(repeat?.name ?? "");
  const [description, setDescription] = useState(repeat?.description ?? "");
  const [sourceUrl, setSourceUrl] = useState(repeat?.sourceUrl ?? "");
  const [printerId, setPrinterId] = useState(printers[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [ask, setAsk] = useState<null | "transfer" | "allocation">(null);
  const [idem, setIdem] = useState(() => crypto.randomUUID());
  const [previous, setPrevious] = useState<{ id: string; name: string; owner_id: string; created_at: string }[]>([]);
  const [sliceConfig, setSliceConfig] = useState<StudioSession["sliceConfig"] | null>(null);

  // Coming back from Studio: reuse its finished analysis instead of reading the file again.
  useEffect(() => {
    const s = studioSession.take();
    if (!s) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- in-memory hand-off read once on mount
    setFile(s.file);
    if (s.spoolId) setSpoolId(s.spoolId);
    if (s.status) setStatus(s.status);
    if (s.sliceConfig) setSliceConfig(s.sliceConfig);
    if (s.result) local.adopt(s.result, s.file.size);
    else local.start(s.file);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount
  }, []);

  const openInStudio = () => {
    if (!file) return;
    studioSession.set({ file, result: local.phase === "ready" ? local.result : null, spoolId });
    router.push("/studio?from=analyze");
  };

  const result = local.result;
  const analysis = result?.analysis ?? null;
  const needsManual = !!analysis && (analysis.requiresReview || analysis.method === "none");
  const useManual = manual || needsManual;
  const manualMg = Number.isFinite(Number(manualG)) && Number(manualG) > 0 ? Math.round(Number(manualG) * 1000) : null;

  // Look up earlier prints of the identical file (only the hash is sent).
  useEffect(() => {
    if (!result) return;
    let live = true;
    findPreviousPrints(householdId, result.sha256).then((p) => live && setPrevious(p));
    return () => {
      live = false;
    };
  }, [result, householdId]);

  const estimates = useMemo(() => {
    const base = analysis ? toStoredAnalysis(analysis) : null;
    return new Map(spools.map((s) => [s.id, base ? estimateMassMg(base, s.diameterMm, s.density) : { massMg: null, method: null, flags: [] }]));
  }, [analysis, spools]);

  const spool = spools.find((s) => s.id === spoolId) ?? null;
  const est = spool ? estimates.get(spool.id) : undefined;
  const needMg = useManual ? manualMg : (est?.massMg ?? null);
  const actualMg = status === "completed" && actualG && Number(actualG) > 0 ? Math.round(Number(actualG) * 1000) : null;
  const chargeMg = actualMg ?? needMg;
  const afterMg = spool && chargeMg != null ? spool.availableMg - chargeMg : null;
  const shortMg = afterMg != null && afterMg < 0 && status !== "draft" ? -afterMg : 0;
  const source = validateSourceUrl(sourceUrl);
  const platform = source.ok ? detectPlatform(source.url) : null;
  const ready = local.phase === "ready" && !!spool && chargeMg != null && spool.eligible && shortMg === 0 && source.ok;
  const displayName = name || result?.fileName.replace(/\.(gcode|gco|gc)$/i, "") || "";

  const submit = () =>
    start(async () => {
      setError(null);
      if (!spool || !result) return;
      const res = await submitPrint({
        householdId,
        artifact: {
          sha256: result.sha256,
          original_filename: result.fileName.slice(0, 255),
          size_bytes: result.bytes,
          format: "gcode",
          ...(result.thumbnail ? { thumbnail: result.thumbnail } : {}),
          ...(sliceConfig ? { slice_config: sliceConfig.config, slice_config_hash: sliceConfig.hash } : {}),
        },
        analysis: toSubmittedAnalysis(result.analysis),
        job: {
          name: displayName,
          description: description || null,
          source_url: source.ok ? source.url : null,
          spool_id: spool.id,
          printer_id: printerId || null,
          status,
          manual_weight_g: useManual ? Number(manualG) : null,
          actual_weight_g: status === "completed" && actualMg ? actualMg / 1000 : null,
          settlement_method: status === "completed" && actualMg ? "measured" : undefined,
          repeat_of: repeat?.id ?? null,
        },
        idempotencyKey: idem,
      });
      if (!res.ok) {
        setError(res.error);
        setIdem(crypto.randomUUID());
        return;
      }
      local.reset(); // release the local file
      setFile(null);
      studioSession.clear();
      router.push(status === "completed" ? `/history/${res.data!.id}` : "/queue");
      router.refresh();
    });

  if (local.phase === "idle") {
    return (
      <div className="flex flex-col gap-4">
        {repeat && (
          <Notice tone="info" title={`New version of “${repeat.name}”`}>
            Choose the newly sliced G-code from your device. Spoolroom will compare it with the previous print.
          </Notice>
        )}
        <Dropzone onFile={(f) => { setFile(f); local.start(f); }} />
      </div>
    );
  }

  const thumb = result?.thumbnail ? `data:${result.thumbnail.mime};base64,${result.thumbnail.base64}` : null;
  const warnings = analysis?.warnings ?? [];
  const sameFile = repeat?.sha256 && result ? repeat.sha256 === result.sha256 : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      {/* Local analysis */}
      <section className="panel flex flex-col gap-5 p-5" aria-label="Print details">
        <div className="flex items-start gap-4">
          <div className="dot-field flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-sunken" style={spool ? { boxShadow: `inset 0 -4px 0 ${spool.colorHex}` } : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {thumb ? <img src={thumb} alt="Slicer preview" className="size-full object-contain" /> : <Layers3 className="text-faint" size={28} aria-hidden />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium" title={local.fileInfo?.name}>{local.fileInfo?.name}</p>
            <p className="num text-[13px] text-muted">{((local.fileInfo?.size ?? 0) / 1048576).toFixed(2)} MB{result ? ` · analysed in ${(result.ms / 1000).toFixed(1)} s` : ""}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {analysis?.slicerName && <Tag>{analysis.slicerName} {analysis.slicerVersion ?? ""}</Tag>}
              {analysis && <Tag tone={CONF_TONE[analysis.confidence]}>{analysis.confidence} confidence</Tag>}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
            {local.phase === "ready" && file && (
              <Button variant="secondary" size="sm" onClick={openInStudio} data-testid="open-in-studio"><Cuboid size={15} /> Open in Studio</Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => { local.cancel(); setFile(null); }} aria-label={local.phase === "analyzing" ? "Stop analysing" : "Choose a different file"}><X size={16} /> {local.phase === "analyzing" ? "Stop" : "Change"}</Button>
          </div>
        </div>

        <p className="flex items-start gap-2 text-[13px] text-ink-2"><ShieldCheck size={15} className="mt-0.5 shrink-0 text-ok" aria-hidden /> Your file stays on your device. Only print details and filament usage are saved.</p>

        {local.phase === "analyzing" && (
          <div className="flex flex-col gap-2">
            <Progress label="Analyzing locally" value={local.progress} />
            {local.etaSeconds !== null && <p className="num text-[13px] text-muted" data-testid="analysis-eta">{formatRemaining(local.etaSeconds)}</p>}
            {(local.fileInfo?.size ?? 0) > LARGE_FILE_WARNING_BYTES && <p className="text-[13px] text-muted">Big file — on a phone this can take a few minutes. Keep this screen open until it finishes; nothing is saved until you confirm.</p>}
          </div>
        )}
        {local.phase === "error" && <Notice tone="danger" title="Couldn't analyse this file">{local.error} <button className="underline" onClick={local.reset}>Try another file</button></Notice>}

        {analysis && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
            {[
              ["Print time", duration(analysis.durationS)],
              ["Filament", analysis.filamentLengthMm ? `${(analysis.filamentLengthMm / 1000).toFixed(2)} m` : "—"],
              ["Slicer weight", analysis.reportedMassG ? `${analysis.reportedMassG} g` : "—"],
              ["Layer height", analysis.layerHeightMm ? `${analysis.layerHeightMm} mm` : "—"],
              ["Layers", analysis.layerCount ?? "—"],
              ["Infill", analysis.infillPercent != null ? `${analysis.infillPercent}%` : "—"],
              ["Nozzle", analysis.nozzleTempC ? `${analysis.nozzleTempC} °C` : "—"],
              ["Bed", analysis.bedTempC ? `${analysis.bedTempC} °C` : "—"],
              ["Supports", analysis.supports ?? "—"],
              ["Material", analysis.material ?? "—"],
              ["Nozzle Ø", analysis.nozzleDiameterMm ? `${analysis.nozzleDiameterMm} mm` : "—"],
              ["Size", analysis.dimensionsMm ? `${analysis.dimensionsMm.x}×${analysis.dimensionsMm.y}×${analysis.dimensionsMm.z}` : "—"],
            ].map(([k, v]) => (
              <div key={k as string}>
                <dt className="label">{k}</dt>
                <dd className={cn("num mt-0.5 truncate", v === "—" && "text-faint")}>{v}</dd>
              </div>
            ))}
          </dl>
        )}

        {analysis && (
          <div className="rounded-xl bg-sunken p-3.5 text-sm">
            <p className="label mb-1">How the estimate is worked out</p>
            <p>{useManual ? "Entered manually" : (METHOD_LABEL[est?.method ?? analysis.method] ?? analysis.method)}</p>
            {est?.flags.includes("slicer_mass_mismatch") && (
              <p className="mt-1 text-[13px] text-warn">The slicer&apos;s weight doesn&apos;t match this spool&apos;s material, so it was recalculated from length × density.</p>
            )}
          </div>
        )}
        {warnings.length > 0 && (
          <ul className="flex flex-col gap-1.5" aria-label="Warnings">
            {warnings.map((w, i) => (
              <li key={i} className={cn("flex gap-2 text-[13px]", w.severity === "error" ? "text-danger" : w.severity === "warning" ? "text-warn" : "text-muted")}>
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
                <span>{w.message}</span>
              </li>
            ))}
          </ul>
        )}

        {repeat && result && (
          <div className="rounded-xl border border-line p-3.5 text-sm" data-testid="repeat-comparison">
            <p className="label mb-2">Compared with the previous print</p>
            {sameFile ? (
              <p className="flex items-center gap-2"><Check size={14} className="text-ok" /> This is the same G-code file as last time.</p>
            ) : (
              <table className="w-full text-[13px]">
                <thead><tr className="text-left"><th className="label font-normal" scope="col"></th><th className="label font-normal" scope="col">Before</th><th className="label font-normal" scope="col">Now</th></tr></thead>
                <tbody className="num">
                  <tr><td className="font-sans">Filament</td><td>{grams(repeat.settledMg ?? repeat.estimateMg)}</td><td>{needMg != null ? grams(needMg) : "—"}</td></tr>
                  <tr><td className="font-sans">Print time</td><td>{duration(repeat.durationS)}</td><td>{duration(analysis?.durationS)}</td></tr>
                  <tr><td className="font-sans">Layer height</td><td>{repeat.layerHeightMm ?? "—"}</td><td>{analysis?.layerHeightMm ?? "—"}</td></tr>
                  <tr><td className="font-sans">Infill</td><td>{repeat.infillPercent != null ? `${repeat.infillPercent}%` : "—"}</td><td>{analysis?.infillPercent != null ? `${analysis.infillPercent}%` : "—"}</td></tr>
                  <tr><td className="font-sans">Supports</td><td>{repeat.supports ?? "—"}</td><td>{analysis?.supports ?? "—"}</td></tr>
                </tbody>
              </table>
            )}
          </div>
        )}
        {!repeat && previous.length > 0 && (
          <Notice tone="info" title="You've printed this exact file before">
            <ul className="mt-1">
              {previous.slice(0, 3).map((d) => (
                <li key={d.id} className="flex items-center gap-1.5"><Copy size={12} /> <Link className="underline" href={`/history/${d.id}`}>{d.name}</Link> · {members.find((m) => m.userId === d.owner_id)?.displayName ?? "you"} · {ago(d.created_at)}</li>
              ))}
            </ul>
            <p className="mt-1 text-[13px]">That&apos;s fine — each print is recorded separately.</p>
          </Notice>
        )}
      </section>

      {/* Spool, quota and details */}
      <section className="flex flex-col gap-5" aria-label="Spool and filament">
        <div className="panel p-5">
          <h2 className="label mb-3">Which spool will you print with?</h2>
          <div className="grid gap-2" role="radiogroup" aria-label="Spool">
            {spools.map((s) => {
              const e = estimates.get(s.id);
              const need = useManual ? manualMg : (e?.massMg ?? null);
              const ok = s.eligible && (need == null || need <= s.availableMg);
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={spoolId === s.id}
                  disabled={!s.eligible}
                  onClick={() => setSpoolId(s.id)}
                  className={cn("flex items-center gap-3 rounded-xl border p-3 text-left transition-colors disabled:opacity-50", spoolId === s.id ? "border-ink bg-surface-2" : "border-line hover:border-line-strong")}
                >
                  <SpoolDot color={s.colorHex} fraction={s.remainingMg / s.capacityMg} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{s.name}</span>
                    <span className="block text-[12px] text-muted">{s.material} · {s.eligible ? `${grams(s.availableMg)} yours` : "not shared with you"}</span>
                  </span>
                  {need != null && s.eligible && <span className={cn("num text-sm", ok ? "text-ink-2" : "text-danger")}>{grams(need)}</span>}
                  {spoolId === s.id && <Check size={16} aria-hidden />}
                </button>
              );
            })}
            {spools.length === 0 && <p className="text-sm text-muted">No spools yet. <Link href="/filament/new" className="underline">Add one</Link>.</p>}
          </div>
        </div>

        <div className="panel ticks p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="label">Your filament</h2>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              <input type="checkbox" checked={useManual} disabled={needsManual} onChange={(e) => setManual(e.target.checked)} className="accent-[var(--accent)]" />
              Enter weight manually
            </label>
          </div>
          {needsManual && <Notice tone="warn" className="mb-4">This file needs a manual weight{analysis?.requiresReview ? " (several filaments, or unclear extrusion)" : ""}. It will be marked as entered by hand.</Notice>}
          {useManual && (
            <Field label="Filament weight" htmlFor="manual-g" className="mb-4">
              <UnitInput id="manual-g" unit="g" value={manualG} onChange={(e) => setManualG(e.target.value)} placeholder="0.0" />
            </Field>
          )}
          <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-end gap-2 sm:gap-4">
            <div>
              <p className="label">Available</p>
              <p className="num mt-1 text-2xl sm:text-[34px]">{spool ? grams(spool.availableMg, { unit: false }) : "—"}</p>
            </div>
            <span className="num pb-1 text-2xl text-faint">−</span>
            <div>
              <p className="label">{status === "completed" && actualMg ? "Used" : "Estimate"}</p>
              <p className="num mt-1 text-2xl text-accent sm:text-[34px]">{chargeMg != null ? grams(chargeMg, { unit: false }) : local.phase === "analyzing" ? "…" : "—"}</p>
            </div>
            <span className="num pb-1 text-2xl text-faint">=</span>
            <div>
              <p className="label">After</p>
              <p className={cn("num mt-1 text-2xl sm:text-[34px]", afterMg != null && afterMg < 0 && "text-danger")}>{afterMg != null ? grams(afterMg, { unit: false }) : "—"}</p>
            </div>
          </div>
          <p className="mt-1 text-right font-mono text-[11px] text-muted">grams · Spoolroom recalculates this for the spool when you confirm</p>

          {shortMg > 0 && spool && (
            <div className="mt-4 rounded-xl border border-danger/30 bg-danger-soft p-4">
              <p className="flex items-center gap-2 font-medium text-danger"><CircleSlash size={16} /> {grams(shortMg)} short on {spool.name}</p>
              <p className="mt-1 text-sm text-ink-2">You can&apos;t go below zero. You can:</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => document.getElementById("spool-list-top")?.scrollIntoView({ behavior: "smooth" })}>Pick another spool</Button>
                <Button size="sm" variant="secondary" onClick={() => setAsk("transfer")}>Ask someone for filament</Button>
                <Button size="sm" variant="secondary" onClick={() => setAsk("allocation")}>Request an allocation change</Button>
                <Button size="sm" variant="ghost" onClick={local.reset}>Start over</Button>
              </div>
            </div>
          )}
        </div>

        <div className="panel flex flex-col gap-4 p-5">
          <Segmented
            name="When"
            value={status}
            onChange={setStatus}
            className="w-full"
            options={[
              { value: "queued", label: "Print soon" },
              { value: "draft", label: "Save for later" },
              { value: "completed", label: "Already printed" },
            ]}
          />
          <p className="-mt-2 text-[13px] text-muted">
            {status === "queued" ? "Sets the filament aside for you now, so nobody else can use it." : status === "draft" ? "Nothing is set aside until you add it to the queue." : "Takes the filament off your share straight away."}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Model name" htmlFor="print-name">
              <Input id="print-name" value={displayName} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </Field>
            {printers.length > 0 && (
              <Field label="Printer" htmlFor="printer">
                <Select id="printer" value={printerId} onChange={(e) => setPrinterId(e.target.value)}>
                  {printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
            )}
            <Field
              label="Link to the original model (optional)"
              htmlFor="source-url"
              className="sm:col-span-2"
              error={!source.ok ? source.error : undefined}
              hint={platform ? <span className="inline-flex items-center gap-1.5"><SourceMark platform={platform} size={14} /> {PLATFORMS[platform].label}</span> : "Printables, Thingiverse, MakerWorld… leave empty for your own designs."}
            >
              <Input id="source-url" type="url" inputMode="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://www.printables.com/model/…" maxLength={2048} />
            </Field>
            <Field label="Description (optional)" htmlFor="description" className="sm:col-span-2">
              <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} className="min-h-16" />
            </Field>
            {status === "completed" && (
              <Field label="Actual weight used" htmlFor="actual-g" hint="Optional — leave empty to use the estimate.">
                <UnitInput id="actual-g" unit="g" value={actualG} onChange={(e) => setActualG(e.target.value)} placeholder={needMg ? (needMg / 1000).toFixed(1) : ""} />
              </Field>
            )}
          </div>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button size="lg" variant="accent" disabled={!ready || pending} onClick={submit} className="w-full">
            {pending ? <Loader2 size={16} className="animate-spin" /> : status === "completed" ? <Check size={16} /> : <Clock3 size={16} />}
            {status === "queued" ? "Add to queue" : status === "draft" ? "Save for later" : "Record print"}
            {!pending && <ArrowRight size={16} />}
          </Button>
        </div>
      </section>

      <AskDialog kind={ask} onClose={() => setAsk(null)} spool={spool} shortMg={shortMg} members={members} />
    </div>
  );
}

function AskDialog({ kind, onClose, spool, shortMg, members }: { kind: null | "transfer" | "allocation"; onClose: () => void; spool: UploadSpool | null; shortMg: number; members: { userId: string; displayName: string }[] }) {
  const [to, setTo] = useState(members[0]?.userId ?? "");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!spool) return null;
  return (
    <Dialog open={kind !== null} onClose={() => { setResult(null); onClose(); }} title={kind === "transfer" ? "Ask for filament" : "Request an allocation change"}>
      {result ? (
        <Notice tone="ok">{result}</Notice>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const g = Number(amount || shortMg / 1000);
              const res = await requestQuota(spool.id, kind === "transfer" ? "transfer" : "allocation", g, kind === "transfer" ? to : null, null, message || null);
              setResult(res.ok ? "Request sent. You'll be able to queue once it's approved." : res.error);
            });
          }}
        >
          {kind === "transfer" && (
            <Field label="Ask" htmlFor="ask-to">
              <Select id="ask-to" value={to} onChange={(e) => setTo(e.target.value)}>
                {members.map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Amount" htmlFor="ask-amount">
            <UnitInput id="ask-amount" unit="g" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={(shortMg / 1000).toFixed(1)} />
          </Field>
          <Field label="Message" htmlFor="ask-msg">
            <Input id="ask-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder="Optional" />
          </Field>
          <Button type="submit" disabled={pending}>{pending ? "Sending…" : "Send request"}</Button>
        </form>
      )}
    </Dialog>
  );
}

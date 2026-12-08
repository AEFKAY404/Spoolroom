"use client";

import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { duration, grams } from "@/lib/format";
import { estimateMassMg, toStoredAnalysis, type GcodeAnalysis } from "@/lib/gcode";
import { type BoundsIssue, type PrinterProfile } from "@/lib/printers/profile";
import { ALL_FEATURES_MASK, FEATURES } from "@/lib/toolpath/features";
import type { LayerInfo, ToolpathSummary } from "@/lib/toolpath/types";
import type { ColorMode } from "../engine/toolpath-renderer";
import type { EngineStats, PickInfo } from "../engine/engine";

export interface StudioSpool {
  id: string;
  name: string;
  material: string;
  colorHex: string;
  diameterMm: number;
  density: number;
  availableMg: number;
  eligible: boolean;
}


export function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3.5 last:border-b-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-medium text-ink-2">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ k, v, mono = true, testId }: { k: string; v: React.ReactNode; mono?: boolean; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] text-[13px]">
      <dt className="text-muted">{k}</dt>
      <dd className={cn("text-right text-ink", mono && "num")} data-testid={testId}>{v ?? "—"}</dd>
    </div>
  );
}

const mm = (n: number | undefined, dp = 1) => (n === undefined || !Number.isFinite(n) ? undefined : `${n.toFixed(dp)} mm`);

export function PrintInfo({ analysis, summary, spool, printer }: { analysis: GcodeAnalysis | null; summary: ToolpathSummary | null; spool: StudioSpool | null; printer: PrinterProfile | null }) {
  if (!analysis) return <p className="text-[13px] text-muted">Open a G-code file to see its details.</p>;
  // With a spool: its diameter and density. Without one (guests, or no spool chosen): the
  // file's own declared values, else 1.75 mm PLA (1.24 g/cm³), and the label says which.
  const dia = spool?.diameterMm ?? analysis.reportedDiameterMm ?? 1.75;
  const den = spool?.density ?? analysis.reportedDensity ?? 1.24;
  const est = estimateMassMg(toStoredAnalysis(analysis), dia, den);
  const basis = spool ? "" : analysis.reportedDensity ? ` (at the file's ${den} g/cm³)` : " (at PLA's 1.24 g/cm³)";
  const d = analysis.dimensionsMm;
  const temps = [analysis.nozzleTempC && `${analysis.nozzleTempC} °C nozzle`, analysis.bedTempC && `${analysis.bedTempC} °C bed`].filter(Boolean).join(" · ");
  const after = spool && est?.massMg != null ? spool.availableMg - est.massMg : null;
  return (
    <dl>
      <Row k="Filament" v={est?.massMg != null ? `${grams(est.massMg)}${basis}` : spool ? "needs a manual weight" : "—"} testId="inspector-weight" />
      <Row k="Length" v={analysis.filamentLengthMm ? `${(analysis.filamentLengthMm / 1000).toFixed(2)} m` : undefined} />
      <Row k="Print time" v={analysis.durationS ? `${duration(analysis.durationS)} (slicer)` : summary ? `~${duration(summary.timeS)} (commanded)` : undefined} />
      <Row k="Size" v={d ? `${d.x.toFixed(1)} × ${d.y.toFixed(1)} × ${d.z.toFixed(1)} mm` : undefined} />
      <Row k="Layers" v={summary ? `${summary.layers}${summary.layerSource === "inferred" ? " (inferred)" : ""}` : analysis.layerCount} testId="inspector-layers" />
      <Row k="Layer height" v={mm(analysis.layerHeightMm, 2)} />
      <Row k="Slicer" v={[analysis.slicerName, analysis.slicerVersion].filter(Boolean).join(" ") || undefined} mono={false} />
      <Row k="Material" v={analysis.material} mono={false} />
      <Row k="Nozzle" v={mm(analysis.nozzleDiameterMm ?? printer?.nozzleMm, 2)} />
      <Row k="Temperatures" v={temps || undefined} mono={false} />
      {spool && est?.massMg != null && (
        <div className="mt-2.5 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px]">
          On <span className="font-medium">{spool.name}</span>: you have <span className="num">{grams(spool.availableMg)}</span>
          {spool.eligible ? (
            after! >= 0 ? <>, leaving <span className="num">{grams(after)}</span>.</> : <> — <span className="font-medium text-danger">{grams(-after!)} short</span>.</>
          ) : <> — you&apos;re not on this spool.</>}
          <span className="mt-1 block text-muted">Nothing is reserved until you register the print.</span>
        </div>
      )}
    </dl>
  );
}

/** Geometry-derived split of extruded filament by feature group, reconciled with the net total. */
export function Legend({ mode, summary, mask, onToggle, analysis, onSetMask, heights, filament, tools }: {
  mode: ColorMode; summary: ToolpathSummary | null; mask: number; onToggle: (id: number) => void; analysis: GcodeAnalysis | null;
  /** v2.1: replace the whole visibility mask (supports only / everything). */
  onSetMask?: (mask: number) => void;
  /** v2.7.1: the plate's colour changes, for the filament view. */
  filament?: { start: string; changes: { z: number; color: string; label?: string }[]; command: string } | null;
  /** v2.4: the thinnest and thickest layer, for the layer-height view. */
  heights?: { min: number; max: number } | null;
  /** v2.7.2: the slice's materials and what each printed (parsed from the G-code). */
  tools?: { slots: { color: string; label?: string; material: string }[]; use: { slots: { modelMm: number; supportMm: number; towerMm: number }[]; toolChanges: number } } | null;
}) {
  if (!summary) return null;
  if (mode === "tool") {
    if (!tools) return <p className="text-[12px] text-muted">This slice prints one material.</p>;
    const m = (mm: number) => `${(mm / 1000).toFixed(2)} m`;
    return (
      <div data-testid="legend-tools">
        <ul className="space-y-1 text-[12.5px]">
          {tools.slots.map((s, i) => {
            const u = tools.use.slots[i];
            return <li key={i} className="flex items-center gap-2"><span className="size-3 rounded-[3px] ring-1 ring-black/10" style={{ background: s.color }} />{s.label || `${i + 1} · ${s.material}`}<span className="num ml-auto text-muted">{u ? m(u.modelMm + u.supportMm + u.towerMm) : "—"}</span></li>;
          })}
        </ul>
        <p className="mt-2 text-[11.5px] leading-snug text-muted" data-testid="legend-tool-changes">{tools.use.toolChanges} tool change{tools.use.toolChanges === 1 ? "" : "s"}. Colours show which material prints each move, from the G-code&apos;s tool commands.</p>
      </div>
    );
  }
  if (mode === "feature" || mode === "material") {
    const present = FEATURES.filter((f) => summary.featureMm[f.id] > 0);
    const supportMask = present.filter((f) => f.group === "support").reduce((m, f) => m | (1 << f.id), 0);
    const isolated = supportMask !== 0 && (mask & present.reduce((m, f) => m | (1 << f.id), 0)) === supportMask;
    return (
      <div className="flex flex-col gap-1" role="group" aria-label="Feature visibility">
        {onSetMask && supportMask !== 0 && (
          <button type="button" onClick={() => onSetMask(isolated ? ALL_FEATURES_MASK : supportMask)} aria-pressed={isolated} data-testid="isolate-supports"
            className={cn("mb-1 self-start rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium", isolated ? "border-ink bg-ink text-bg" : "border-line text-ink-2 hover:bg-surface-2")}>
            {isolated ? "Show everything" : "Supports only"}
          </button>
        )}
        {mode === "material" && <p className="mb-1 text-[12px] text-muted">Toggle what&apos;s drawn. Switch to Features to colour by type.</p>}
        {present.map((f) => {
          const on = ((mask >> f.id) & 1) === 1;
          return (
            <label key={f.id} className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-[13px] hover:bg-surface-2", !on && "opacity-45")}>
              <input type="checkbox" className="peer sr-only" checked={on} onChange={() => onToggle(f.id)} aria-label={f.label} />
              <span className="size-3 rounded-[3px] ring-1 ring-black/10 peer-focus-visible:ring-2 peer-focus-visible:ring-accent" style={{ background: mode === "feature" ? f.color : "var(--muted)" }} />
              <span className="flex-1">{f.label}</span>
            </label>
          );
        })}
        {present.length === 0 && <p className="text-[12px] text-muted">No feature labels in this file.</p>}
        {summary.featureMm[0] > 0 && <p className="mt-1 text-[11.5px] text-muted">“Unlabelled” is extrusion the slicer didn&apos;t tag; it isn&apos;t guessed.</p>}
      </div>
    );
  }
  if (mode === "filament") {
    if (!filament) return <p className="text-[12px] text-muted">No colour changes on this plate.</p>;
    return (
      <div data-testid="legend-filament">
        <ul className="space-y-1 text-[12.5px]">
          <li className="flex items-center gap-2"><span className="size-3 rounded-[3px] ring-1 ring-black/10" style={{ background: filament.start }} />First filament<span className="num ml-auto text-muted">from the first layer</span></li>
          {filament.changes.map((c) => (
            <li key={c.z} className="flex items-center gap-2"><span className="size-3 rounded-[3px] ring-1 ring-black/10" style={{ background: c.color }} />{c.label ?? "Next filament"}<span className="num ml-auto text-muted">from {c.z.toFixed(2)} mm</span></li>
          ))}
        </ul>
        <p className="mt-2 text-[11.5px] leading-snug text-muted" data-testid="legend-interventions">
          {filament.changes.length} manual swap{filament.changes.length === 1 ? "" : "s"}: the printer pauses ({filament.command}) before each of these layers for you to change the filament. Colours show the plan; the printed result depends on purging at each swap.
        </p>
      </div>
    );
  }
  if (mode === "height") {
    if (!heights) return <p className="text-[12px] text-muted">No layer heights in this file.</p>;
    const same = heights.max - heights.min < 0.001;
    return (
      <div data-testid="legend-height">
        <div className="h-2.5 rounded-full" style={{ background: same ? "rgb(77,189,89)" : "linear-gradient(90deg, rgb(41,48,140), rgb(26,140,179), rgb(77,189,89), rgb(250,184,36), rgb(227,46,38))" }} />
        <div className="num mt-1.5 flex justify-between text-[12px] text-muted"><span>{heights.min.toFixed(3)} mm</span>{!same && <span>{heights.max.toFixed(3)} mm</span>}</div>
        <p className="mt-2 text-[11.5px] leading-snug text-muted">{same ? "Every layer is the same height." : "Each layer's height, from the file's layer markers (thinner layers are blue)."}</p>
      </div>
    );
  }
  const scale = mode === "speed"
    ? { lo: summary.speed.p05, hi: summary.speed.p95, unit: "mm/s", note: "Commanded feed rate (F). The printer's real speed is lower in corners and short moves because of acceleration and firmware limits." }
    : mode === "flow"
      ? { lo: summary.flow.p05, hi: summary.flow.p95, unit: "mm/mm", note: "Filament fed per mm of path. A relative indicator of extrusion — not a measured flow rate or bead width." }
      : { lo: 1, hi: summary.layers, unit: "layer", note: analysis?.layerHeightMm ? `Layer ${analysis.layerHeightMm} mm` : "Colour by print height." };
  return (
    <div>
      <div className="h-2.5 rounded-full" style={{ background: "linear-gradient(90deg, rgb(41,48,140), rgb(26,140,179), rgb(77,189,89), rgb(250,184,36), rgb(227,46,38))" }} />
      <div className="num mt-1.5 flex justify-between text-[12px] text-muted">
        <span>{fmtScale(scale.lo, mode)} {scale.unit}</span>
        <span>{fmtScale(scale.hi, mode)} {scale.unit}</span>
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-muted">{scale.note}{mode !== "layer" && " Range: 5th–95th percentile."}</p>
    </div>
  );
}
const fmtScale = (v: number, mode: ColorMode) => (mode === "flow" ? v.toFixed(4) : Math.round(v).toString());

export function LayerDetails({ layer, total }: { layer: LayerInfo | null; total: number }) {
  if (!layer) return <p className="text-[13px] text-muted">—</p>;
  const feats = FEATURES.filter((f) => (layer.features >> f.id) & 1);
  return (
    <dl>
      <Row k="Layer" v={layer.kind === "startup" ? "Start-up (before layer 1)" : `${layer.number} of ${total}`} testId="active-layer" />
      <Row k="Z" v={`${layer.z.toFixed(2)} mm`} testId="active-z" />
      <Row k="Height" v={`${layer.height.toFixed(2)} mm`} />
      <Row k="Boundary" v={layer.source === "comment" ? "slicer comment" : layer.source === "inferred" ? "inferred from Z" : "height band (spiral)"} mono={false} />
      <div className="mt-2 flex flex-wrap gap-1">
        {feats.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[11.5px]"><span className="size-1.5 rounded-full" style={{ background: f.color }} />{f.label}</span>
        ))}
      </div>
    </dl>
  );
}

export function Warnings({ issues, summary, analysis }: { issues: BoundsIssue[]; summary: ToolpathSummary | null; analysis: GcodeAnalysis | null }) {
  const items: { tone: "danger" | "warn" | "info"; text: string; id: string }[] = [];
  for (const i of issues) items.push({ tone: i.scope === "model" ? "danger" : "warn", text: i.message, id: `b-${i.scope}-${i.axis}-${i.side}` });
  for (const w of summary?.warnings ?? []) items.push({ tone: w.code === "truncated" || w.code === "sampled" ? "warn" : "info", text: w.message, id: `t-${w.code}` });
  for (const w of analysis?.warnings ?? []) if (w.severity !== "info") items.push({ tone: w.severity === "error" ? "danger" : "warn", text: w.message, id: `a-${w.code}` });
  if (!items.length) {
    return summary ? <p className="flex items-center gap-2 text-[13px] text-ok"><CheckCircle2 size={14} /> Fits the build volume; no visualisation warnings.</p> : null;
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="studio-warnings">
      {items.map((it) => (
        <li key={it.id} className={cn("flex gap-2 text-[12.5px] leading-snug", it.tone === "danger" ? "text-danger" : it.tone === "warn" ? "text-warn" : "text-muted")}>
          {it.tone === "info" ? <Info size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
          <span>{it.text}</span>
        </li>
      ))}
      {issues.length > 0 && <li className="text-[11.5px] text-muted">The virtual printer is a visual aid — it can&apos;t guarantee the print is safe to run.</li>}
    </ul>
  );
}

export function PickCard({ pick, onClose }: { pick: PickInfo; onClose: () => void }) {
  return (
    <div className="pointer-events-auto rounded-xl border border-line bg-surface/95 p-3 text-[12.5px] shadow-[var(--shadow)] backdrop-blur" role="status" data-testid="pick-card">
      <div className="mb-1 flex items-center justify-between gap-4">
        <span className="font-medium">{pick.feature}</span>
        <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Close segment details">×</button>
      </div>
      <dl className="num grid grid-cols-[auto_1fr] gap-x-3 text-muted">
        <dt>Z</dt><dd className="text-ink">{pick.z.toFixed(2)} mm</dd>
        <dt>Feed</dt><dd className="text-ink">{pick.speed.toFixed(0)} mm/s</dd>
        <dt>E/mm</dt><dd className="text-ink">{pick.flow.toFixed(4)}</dd>
        <dt>From</dt><dd className="text-ink">{pick.start.map((v) => v.toFixed(1)).join(", ")}</dd>
        <dt>To</dt><dd className="text-ink">{pick.end.map((v) => v.toFixed(1)).join(", ")}</dd>
      </dl>
    </div>
  );
}

export function Performance({ stats, basis, firstMs, parseMs, summary }: { stats: EngineStats | null; basis: string; firstMs: number | null; parseMs: number | null; summary: ToolpathSummary | null }) {
  if (!stats) return null;
  return (
    <dl data-testid="perf">
      <Row k="Segments drawn" v={`${stats.extrudeSegments.toLocaleString()} + ${stats.travelSegments.toLocaleString()} travel`} />
      {summary && summary.merged > 0 && <Row k="Merged (collinear)" v={summary.merged.toLocaleString()} />}
      <Row k="Draw calls" v={stats.drawCalls} />
      <Row k="Geometry memory" v={`${(stats.gpuBytes / 1048576).toFixed(1)} MB`} />
      <Row k="Frame" v={stats.fps ? `${stats.frameMs} ms (~${stats.fps} fps)` : "idle"} />
      <Row k="Resolution" v={`${stats.pixelRatio.toFixed(2)}×`} />
      {firstMs !== null && <Row k="First geometry" v={`${(firstMs / 1000).toFixed(2)} s`} />}
      {parseMs !== null && <Row k="Full pass" v={`${(parseMs / 1000).toFixed(2)} s`} />}
      <Row k="Budget" v={basis} mono={false} />
    </dl>
  );
}

/**
 * Preview of an opened G-code file (not a slice of the plate): the toolbar's statistics, from
 * Spoolroom's own analysis of the file. Nothing the file doesn't say is shown; weights name
 * the density they assume. No safety approval, comparison or download: those belong to slices.
 */
export function AnalysisStrip({ analysis, summary, fileName, onPlatePreview }: { analysis: GcodeAnalysis | null; summary: ToolpathSummary | null; fileName: string; onPlatePreview?: () => void }) {
  const est = analysis ? estimateMassMg(toStoredAnalysis(analysis), analysis.reportedDiameterMm ?? 1.75, analysis.reportedDensity ?? 1.24) : null;
  const time = analysis?.durationS ? duration(analysis.durationS) : summary ? `~${duration(summary.timeS)}` : null;
  const layers = summary?.layers ?? analysis?.layerCount ?? null;
  const metric = (value: string, label: string, testId: string, title?: string) => (
    <div className="flex shrink-0 flex-col items-center leading-tight" title={title}>
      <span className="num text-[17px] font-medium" data-testid={testId}>{value}</span>
      <span className="text-[10.5px] text-muted">{label}</span>
    </div>
  );
  return (
    <div className="flex min-w-0 items-center gap-5" data-testid="analysis-strip">
      <span className="hidden shrink-0 items-center rounded-full border border-line px-2 py-0.5 text-[11px] text-muted @min-[620px]:inline-flex" data-testid="opened-file-badge" title={fileName}>Opened G-code</span>
      {time && metric(time, analysis?.durationS ? "print time (slicer)" : "print time (commanded)", "analysis-time")}
      {est?.massMg != null && metric(grams(est.massMg), analysis?.filamentLengthMm ? `filament · ${(analysis.filamentLengthMm / 1000).toFixed(2)} m` : "filament", "analysis-weight", analysis?.reportedDensity ? `At the file's ${analysis.reportedDensity} g/cm³` : "At PLA's 1.24 g/cm³")}
      {layers !== null && metric(String(layers), "layers", "analysis-layers")}
      {analysis?.slicerName && <span className="hidden min-w-0 truncate text-[12px] text-muted @min-[760px]:inline">{[analysis.slicerName, analysis.slicerVersion].filter(Boolean).join(" ")}</span>}
      {onPlatePreview && (
        <button type="button" onClick={onPlatePreview} className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink" data-testid="plate-preview" title="Show the G-code sliced from your plate">
          Plate slice
        </button>
      )}
    </div>
  );
}

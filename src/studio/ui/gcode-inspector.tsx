"use client";

/**
 * Universal G-code Inspector (v2.4) in Preview, for imported files: what the file says about
 * itself (labelled by evidence), and the checks that apply — generic structure checks always,
 * printer checks only for a printer the person picks. Imported files are for inspection: they
 * are never presented as a Spoolroom slice or approved by it.
 */
import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import type { GcodeAnalysis } from "@/lib/gcode";
import { EVIDENCE_LABEL, inspectFile, splitChecks, type FileInspection } from "@/lib/gcode/inspect";
import { itemsFromChecks } from "@/lib/preflight/preflight";
import { validateGeneratedGcode, type GcodeCheck } from "@/lib/slicing/gcode-validate";
import { defaultSettings, SV06_SLICING, type SlicingPrinterProfile } from "@/lib/slicing/settings/presets";
import type { ToolpathSummary } from "@/lib/toolpath/types";
import { PreflightList } from "../prepare/preflight-ui";

/** Larger files are summarised by Preview only (reading them again here would double the memory). */
const MAX_INSPECT_BYTES = 64 * 1024 * 1024;

export function GcodeInspector({ file, analysis, summary, printer }: { file: File; analysis: GcodeAnalysis; summary: ToolpathSummary | null; printer: SlicingPrinterProfile | null }) {
  const [state, setState] = useState<{ file: File; text: string } | { file: File; error: string } | null>(null);
  const [usePrinter, setUsePrinter] = useState(false);
  useEffect(() => {
    let live = true;
    if (file.size > MAX_INSPECT_BYTES) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a size limit, known at once
      setState({ file, error: `This file is ${(file.size / 1048576).toFixed(0)} MB: too large to inspect in detail here. Preview's summary still applies.` });
      return;
    }
    file.text().then((text) => { if (live) setState({ file, text }); }, () => { if (live) setState({ file, error: "Couldn't read the file again." }); });
    return () => { live = false; };
  }, [file]);
  if (!state || state.file !== file) return <p className="text-[12.5px] text-muted">Reading the file…</p>;
  if ("error" in state) return <p className="text-[12.5px] text-muted">{state.error}</p>;
  const info: FileInspection = inspectFile(state.text, analysis, summary);
  const profile = usePrinter && printer ? printer : SV06_SLICING;
  const all: GcodeCheck[] = validateGeneratedGcode(state.text, profile, defaultSettings()).checks;
  const { generic, printer: specific } = splitChecks(all, usePrinter && !!printer);
  const genericRows = itemsFromChecks(generic);
  const specificRows = itemsFromChecks(specific);
  return (
    <div className="flex flex-col gap-3" data-testid="gcode-inspector">
      <p className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] text-muted" data-testid="inspector-imported">
        Imported G-code: for inspection only. Spoolroom didn&apos;t slice it and doesn&apos;t approve it for printing.
      </p>
      <dl className="flex flex-col gap-1" data-testid="inspector-facts">
        {info.facts.map((f) => (
          <div key={f.key} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-2 text-[12.5px]" data-testid="inspector-fact" data-key={f.key} data-evidence={f.evidence}>
            <dt className="text-muted">{f.label}</dt>
            <dd className="min-w-0">
              <span className={cn(f.evidence === "missing" && "text-faint")}>{f.value}</span>
              <span className={cn("ml-1.5 rounded border px-1 py-px align-[1px] text-[9.5px] tracking-wide uppercase", f.evidence === "embedded" ? "border-line text-muted" : f.evidence === "missing" ? "border-dashed border-line text-faint" : "border-accent/40 text-accent")}>{EVIDENCE_LABEL[f.evidence]}</span>
              {f.note && <span className="block text-[11px] text-faint">{f.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {info.embeddedSettings > 0 && <p className="text-[11.5px] text-muted">{info.embeddedSettings} settings embedded by the slicer{info.profile.process ? ` (process “${info.profile.process.replace(/^"|"$/g, "")}”)` : ""}.</p>}

      <div>
        <p className="mb-1 text-[12px] font-medium text-ink-2">File structure checks</p>
        {genericRows.length ? <PreflightList rows={genericRows} focused={null} showObject={false} /> : <p className="text-[12px] text-ok">No structural problem found.</p>}
      </div>
      <div data-testid="inspector-printer-checks">
        <label className="flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={usePrinter} disabled={!printer} onChange={(e) => setUsePrinter(e.target.checked)} data-testid="inspector-use-printer" />
          <span>Check against {printer ? printer.name : "a printer"}{!printer && <span className="text-muted"> (choose a printer first)</span>}</span>
        </label>
        {usePrinter && printer && (specificRows.length ? <div className="mt-1.5"><PreflightList rows={specificRows} focused={null} showObject={false} /></div> : <p className="mt-1 text-[12px] text-ok">Nothing in it conflicts with {printer.name}&apos;s profile.</p>)}
        <p className="mt-1 text-[11px] text-faint">The printer named in a file proves neither that it suits your printer nor that it doesn&apos;t. These checks look for obvious problems only.</p>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { CATEGORY_TITLES, type ProcessingFailure, diagnosticReport, repairUrl } from "@/lib/diagnostics/processing";

/**
 * The body of a file-processing error in Studio: what happened, what to do, and an expandable,
 * copyable diagnostic report (no file contents, name, account or household data).
 */
export function FailureDetails({ failure, file, workflow }: { failure: ProcessingFailure; file: { name: string; size: number }; workflow: "model-import" | "gcode-preview" }) {
  const [copied, setCopied] = useState(false);
  const report = diagnosticReport({ workflow, failure, file });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div data-testid="processing-failure" data-category={failure.category} data-stage={failure.stage}>
      <p className="font-medium text-danger">{CATEGORY_TITLES[failure.category]}</p>
      <p className="mt-0.5 text-danger" role="alert">{failure.message}</p>
      {failure.category === "worker-start" && (
        // A full navigation: the repair response clears this site's cached files (src/proxy.ts).
        <a href={repairUrl()} className="mt-2 inline-block font-medium text-ink underline underline-offset-4" data-testid="repair-studio">
          Repair and reload Studio
        </a>
      )}
      <details className="mt-2 text-[12px] text-muted">
        <summary className="cursor-pointer select-none">Technical details</summary>
        <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg bg-sunken p-2 font-mono text-[11px] whitespace-pre-wrap" data-testid="diagnostic-report">{report}</pre>
        <button type="button" onClick={copy} className="mt-1.5 font-medium text-ink underline underline-offset-4">
          {copied ? "Copied" : "Copy diagnostic report"}
        </button>
      </details>
    </div>
  );
}

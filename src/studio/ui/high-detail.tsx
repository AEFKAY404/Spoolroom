"use client";

import { createPortal } from "react-dom";
import { portalTarget } from "./portal";
import { cn } from "@/components/ui/cn";

/** The person's answer for one opened file (a new file or slice asks again). */
export interface DetailChoice<K> { key: K; approved: boolean }

/**
 * Detailed rendering above the device's recommended segment count needs the person's
 * approval for the file on screen. Returns what to do for the current state:
 *  - "detailed": render in detail (within the recommendation, or approved)
 *  - "ask": show the confirmation (Detailed chosen, over the recommendation, not yet answered)
 *  - "fast": render lines (Fast chosen, or the person declined for this file)
 */
export function detailDecision<K>(o: { quality: "fast" | "detailed"; segments: number; threshold: number; key: K | null; choice: DetailChoice<K> | null; ready: boolean }): "detailed" | "ask" | "fast" {
  if (o.quality === "fast") return "fast";
  if (o.segments <= o.threshold) return "detailed";
  const answered = o.choice !== null && o.key !== null && o.choice.key === o.key;
  if (answered) return o.choice!.approved ? "detailed" : "fast";
  // Ask once the file is complete, so the numbers shown are final.
  return o.ready ? "ask" : "fast";
}

const mb = (b: number) => `${(b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0)} MB`;

export function HighDetailDialog({ threshold, segments, geometryBytes, sampledEvery, onCancel, onConfirm }: {
  threshold: number;
  segments: number;
  /** Geometry buffers already loaded (Detailed reuses them); null if unknown. */
  geometryBytes: number | null;
  /** The loaded preview draws every n-th layer; approving loads every layer. */
  sampledEvery: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const over = Math.round((segments / threshold - 1) * 100);
  const rows: [string, string, string][] = [
    ["Recommended for this device", `${threshold.toLocaleString("en")} segments`, "detail-threshold"],
    ["This model", `${segments.toLocaleString("en")} segments${sampledEvery > 1 ? " drawn" : ""}`, "detail-segments"],
    ["Above the recommendation", `${over}%`, "detail-over"],
  ];
  if (geometryBytes !== null && sampledEvery <= 1) rows.push(["Geometry memory", `${mb(geometryBytes)} (already loaded)`, "detail-memory"]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="detail-title" data-testid="detail-dialog"
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 text-[13px] shadow-[var(--shadow)]">
        <h2 id="detail-title" className="text-[15px] font-semibold">High-detail rendering</h2>
        <p className="mt-1.5 text-ink-2">This model exceeds the recommended rendering limit for your device. Continuing may increase memory usage and reduce viewport performance.</p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {rows.map(([k, v, id]) => (
            <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className={cn("num text-right", id === "detail-over" && "text-warn")} data-testid={id}>{v}</dd></div>
          ))}
        </dl>
        {sampledEvery > 1 && <p className="mt-2 text-[12px] text-muted">The preview currently draws every {sampledEvery === 2 ? "second" : `${sampledEvery}th`} layer; rendering in detail reloads every layer in full.</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-line bg-surface px-3 font-medium hover:bg-surface-2" data-testid="detail-cancel" autoFocus>Cancel</button>
          <button type="button" onClick={onConfirm} className="h-9 rounded-lg bg-accent px-3 font-semibold text-accent-ink" data-testid="detail-confirm">Render in detail</button>
        </div>
      </div>
    </div>,
    portalTarget(),
  );
}

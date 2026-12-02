import { Tag, type Tone } from "@/components/ui/tag";

const LABELS: Record<string, string> = { draft: "saved", queued: "in queue", printing: "printing", completed: "printed", failed: "failed", cancelled: "cancelled" };
const TONES: Record<string, Tone> = { draft: "neutral", queued: "info", printing: "accent", completed: "ok", failed: "danger", cancelled: "neutral" };

export function StatusTag({ status }: { status: string }) {
  return <Tag tone={TONES[status] ?? "neutral"} dot={status === "printing"}>{LABELS[status] ?? status}</Tag>;
}

const METHOD: Record<string, string> = {
  metadata_mass: "slicer weight",
  metadata_length: "slicer length",
  metadata_volume: "slicer volume",
  extrusion: "extrusion",
  manual: "manual",
  estimate: "estimate",
  measured: "measured",
  corrected: "corrected",
  percentage: "≈ by %",
};
export const methodLabel = (m: string | null | undefined) => (m ? (METHOD[m] ?? m) : "—");

/**
 * Where an estimate came from — never called "verified": analysis runs on the
 * submitter's device and Spoolroom recalculates mass from the reported length/volume.
 */
export function estimateLabel(method: string, origin: string | null | undefined, short = false): string {
  if (method === "manual" || origin === "manual") return short ? "entered by hand" : "Entered by hand";
  const src =
    method === "metadata_mass" ? (short ? "slicer weight" : "Slicer-reported weight")
    : method === "extrusion" ? (short ? "toolpath" : "Measured from the toolpath")
    : short ? "slicer length" : "Slicer's filament length × spool density";
  if (origin === "server_analysis") return short ? `${src} · server` : `${src}, analysed on the server (older print)`;
  return short ? `${src} · device` : `${src}, analysed on the submitter's device and recalculated by Spoolroom`;
}

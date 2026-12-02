import { ExternalLink } from "lucide-react";
import { PLATFORMS } from "@/lib/sources";
import { cn } from "@/components/ui/cn";

/** Small monogram for a model's source website (no third-party logos are copied). */
export function SourceMark({ platform, size = 18 }: { platform: string; size?: number }) {
  const p = PLATFORMS[platform] ?? PLATFORMS.other;
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-mono font-semibold text-white" style={{ width: size, height: size, background: p.color, fontSize: size * (p.mark.length > 1 ? 0.42 : 0.55) }}>
      {p.mark}
    </span>
  );
}

/** "Open original model" link with the platform's name. */
export function SourceLink({ url, platform, className, compact }: { url: string; platform: string | null; className?: string; compact?: boolean }) {
  const p = PLATFORMS[platform ?? "other"] ?? PLATFORMS.other;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={cn("inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink", className)} title={`Open the original model on ${p.label}`}>
      <SourceMark platform={platform ?? "other"} />
      {!compact && <span className="underline decoration-line-strong underline-offset-4">{p.label}</span>}
      <ExternalLink size={12} aria-hidden />
      <span className="sr-only">Open original model on {p.label} (opens in a new tab)</span>
    </a>
  );
}

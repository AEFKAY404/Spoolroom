import { cn } from "./cn";

export interface MeterSegment {
  value: number;
  color: string;
  label: string;
  hatched?: boolean;
}

/** Horizontal precision meter with tick marks. Segments are drawn left to right. */
export function Meter({ segments, total, className, height = 10, ticks = true }: { segments: MeterSegment[]; total: number; className?: string; height?: number; ticks?: boolean }) {
  const safe = Math.max(total, 1);
  return (
    <div className={cn("relative", className)}>
      <div className="flex w-full overflow-hidden rounded-[3px] bg-sunken" style={{ height }} role="img" aria-label={segments.map((s) => `${s.label}: ${Math.round((s.value / safe) * 100)}%`).join(", ")}>
        {segments.map((s, i) =>
          s.value > 0 ? (
            <div
              key={i}
              className={cn("h-full transition-[width] duration-700 ease-out", s.hatched && "hatch")}
              style={{ width: `${(s.value / safe) * 100}%`, background: s.hatched ? undefined : s.color, color: s.hatched ? s.color : undefined }}
              title={s.label}
            />
          ) : null,
        )}
      </div>
      {ticks && (
        <div className="mt-1 flex justify-between" aria-hidden>
          {Array.from({ length: 11 }, (_, i) => (
            <span key={i} className={cn("w-px bg-line-strong", i % 5 === 0 ? "h-2" : "h-1")} />
          ))}
        </div>
      )}
    </div>
  );
}

import type { ReactNode } from "react";
import { cn } from "./cn";

/** Big numeric readout: value + unit with a mono caption. */
export function Stat({ label, value, unit, sub, size = "md", tone, className }: { label: ReactNode; value: ReactNode; unit?: ReactNode; sub?: ReactNode; size?: "sm" | "md" | "lg" | "xl"; tone?: "accent" | "danger" | "ok"; className?: string }) {
  const sizes = { sm: "text-2xl", md: "text-[34px]", lg: "text-[52px]", xl: "text-[76px] sm:text-[104px]" };
  const tones = { accent: "text-accent", danger: "text-danger", ok: "text-ok" };
  return (
    <div className={cn("min-w-0", className)}>
      <div className="label">{label}</div>
      <div className={cn("num mt-1 leading-[0.9] font-medium", sizes[size], tone && tones[tone])}>
        {value}
        {unit && <span className="ml-1 align-baseline text-[max(12px,0.38em)] font-normal tracking-normal text-muted">{unit}</span>}
      </div>
      {sub && <div className="mt-2 text-[13px] text-muted">{sub}</div>}
    </div>
  );
}

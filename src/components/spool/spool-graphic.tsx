"use client";

import { useId } from "react";
import { shade } from "@/lib/format";
import { useTween } from "./use-tween";

export interface RingSegment {
  value: number;
  color: string;
  label: string;
  hatched?: boolean;
}

const C = 100;
const HUB = 33;
const MAX = 84;
const RING = 92;
/** Round SVG coordinates so server and browser trig produce identical markup. */
const fx = (n: number) => Math.round(n * 1000) / 1000;

/** Wound radius for a remaining fraction — area (≈ volume) proportional, like a real spool. */
export function woundRadius(fraction: number) {
  const f = Math.min(1, Math.max(0, fraction));
  return Math.sqrt(HUB * HUB + f * (MAX * MAX - HUB * HUB));
}

function arc(r: number, a0: number, a1: number) {
  const p = (a: number) => [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0.toFixed(3)} ${y0.toFixed(3)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(3)} ${y1.toFixed(3)}`;
}

/**
 * Front view of a filament spool. The wound filament shrinks by area as filament is
 * consumed; the outer flange ring shows how the remaining filament is allocated.
 */
export function SpoolGraphic({
  color,
  remainingMg,
  capacityMg,
  segments,
  size = 240,
  label,
  animateFromFull = false,
  className,
}: {
  color: string;
  remainingMg: number;
  capacityMg: number;
  segments?: RingSegment[];
  size?: number;
  label?: string;
  animateFromFull?: boolean;
  className?: string;
}) {
  const id = useId().replace(/:/g, "");
  const fraction = capacityMg > 0 ? remainingMg / capacityMg : 0;
  const f = useTween(fraction, { from: animateFromFull ? 1 : fraction, duration: 1100 });
  const r = woundRadius(f);
  const dark = shade(color, -0.35);
  const light = shade(color, 0.35);
  const stripes = [];
  for (let s = HUB + 2; s < r - 0.5; s += 2.6) stripes.push(s);

  const total = segments?.reduce((a, s) => a + s.value, 0) ?? 0;
  const starts = (segments ?? []).reduce<number[]>((acc, s, i) => [...acc, (acc[i] ?? -Math.PI / 2) + (total > 0 ? (s.value / total) * Math.PI * 2 : 0)], [-Math.PI / 2]);
  const gap = segments && segments.filter((s) => s.value > 0).length > 1 ? 0.035 : 0;

  return (
    <svg
      viewBox="0 0 200 200"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={`${label ? `${label}: ` : ""}${Math.round(fraction * 100)}% of the spool remaining`}
    >
      <defs>
        <radialGradient id={`gloss-${id}`} cx="38%" cy="30%" r="75%">
          <stop offset="0%" stopColor={light} stopOpacity="0.9" />
          <stop offset="55%" stopColor={color} stopOpacity="1" />
          <stop offset="100%" stopColor={dark} stopOpacity="1" />
        </radialGradient>
        <pattern id={`hatch-${id}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="2" height="4" fill="currentColor" />
        </pattern>
      </defs>

      {/* Dial ticks */}
      <g stroke="var(--line-strong)" strokeLinecap="round">
        {Array.from({ length: 72 }, (_, i) => {
          const a = (i / 72) * Math.PI * 2 - Math.PI / 2;
          const major = i % 6 === 0;
          const r0 = major ? 96 : 97.5;
          return <line key={i} x1={fx(C + r0 * Math.cos(a))} y1={fx(C + r0 * Math.sin(a))} x2={fx(C + 99.5 * Math.cos(a))} y2={fx(C + 99.5 * Math.sin(a))} strokeWidth={major ? 0.9 : 0.5} />;
        })}
      </g>

      {/* Flange */}
      <circle cx={C} cy={C} r={RING + 2.5} fill="var(--surface-2)" stroke="var(--line)" strokeWidth="0.75" />
      <circle cx={C} cy={C} r={MAX + 1.5} fill="var(--bg-sunken)" />

      {/* Allocation ring */}
      {segments && total > 0 ? (
        <g fill="none" strokeWidth="3.2" strokeLinecap="butt">
          <circle cx={C} cy={C} r={RING - 1} stroke="var(--line)" strokeWidth="3.2" />
          {segments.map((s, i) => {
            if (s.value <= 0) return null;
            const sweep = (s.value / total) * Math.PI * 2;
            const angle = starts[i];
            const a0 = angle + gap / 2;
            const a1 = angle + Math.max(sweep - gap / 2, gap / 2 + 0.001);
            if (sweep >= Math.PI * 2 - 0.0001) {
              return <circle key={i} cx={C} cy={C} r={RING - 1} stroke={s.hatched ? `url(#hatch-${id})` : s.color} style={{ color: s.color }}><title>{s.label}</title></circle>;
            }
            return (
              <path key={i} d={arc(RING - 1, a0, a1)} stroke={s.hatched ? `url(#hatch-${id})` : s.color} style={{ color: s.color }}>
                <title>{s.label}</title>
              </path>
            );
          })}
        </g>
      ) : (
        <circle cx={C} cy={C} r={RING - 1} fill="none" stroke="var(--line)" strokeWidth="3.2" />
      )}

      {/* Wound filament */}
      {f > 0.0005 && (
        <g>
          <circle cx={C} cy={C} r={fx(r)} fill={`url(#gloss-${id})`} />
          <g fill="none" stroke={dark} strokeOpacity="0.28" strokeWidth="0.6">
            {stripes.map((s) => (
              <circle key={s} cx={C} cy={C} r={fx(s)} />
            ))}
          </g>
          <circle cx={C} cy={C} r={fx(r)} fill="none" stroke={dark} strokeOpacity="0.55" strokeWidth="0.8" />
          {/* loose filament end */}
          <path d={`M ${fx(C + r * Math.cos(-0.5))} ${fx(C + r * Math.sin(-0.5))} q 6 -2 9 3`} stroke={color} strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </g>
      )}

      {/* Hub */}
      <circle cx={C} cy={C} r={HUB} fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="0.8" />
      {Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        return <circle key={i} cx={fx(C + 21 * Math.cos(a))} cy={fx(C + 21 * Math.sin(a))} r={5.2} fill="var(--bg-sunken)" stroke="var(--line)" strokeWidth="0.6" />;
      })}
      <circle cx={C} cy={C} r={9.5} fill="var(--bg)" stroke="var(--line-strong)" strokeWidth="0.8" />
    </svg>
  );
}

/** Tiny spool swatch used in lists and selectors. */
export function SpoolDot({ color, fraction = 1, size = 28 }: { color: string; fraction?: number; size?: number }) {
  const r = woundRadius(fraction);
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} aria-hidden className="shrink-0">
      <circle cx={C} cy={C} r={96} fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="6" />
      {fraction > 0 && <circle cx={C} cy={C} r={fx(r)} fill={color} />}
      <circle cx={C} cy={C} r={HUB} fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="5" />
      <circle cx={C} cy={C} r={10} fill="var(--bg-sunken)" />
    </svg>
  );
}

"use client";

import { CircleDot, Eye, Grid3x3, Layers, Route, Scan, SquareDashed } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ViewPreset } from "../engine/camera";
import type { Appearance } from "../engine/model-renderer";
import { cn } from "@/components/ui/cn";

export type ViewToggles = { grid: boolean; volume: boolean; travel: boolean; bounds: boolean; ortho: boolean; seams?: boolean };

/** Small cube glyphs: one face filled marks the view direction (no letter icons). */
function ViewGlyph({ face }: { face: "top" | "front" | "side" | "iso" | "ortho" }) {
  const top = "M12 3 20 7.5 12 12 4 7.5Z";
  const left = "M4 7.5 12 12v9l-8-4.5Z";
  const right = "M20 7.5 12 12v9l8-4.5Z";
  if (face === "ortho") {
    return (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden>
        <rect x="4" y="4" width="16" height="16" rx="1" /><path d="M4 12h16M12 4v16" strokeOpacity=".5" />
      </svg>
    );
  }
  const fill = face === "top" ? top : face === "front" ? left : face === "side" ? right : null;
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden>
      {fill && <path d={fill} fill="currentColor" fillOpacity=".55" stroke="none" />}
      <path d={top} /><path d={left} /><path d={right} />
    </svg>
  );
}

const APPEARANCES: { v: Appearance; label: string }[] = [
  { v: "solid", label: "Solid" }, { v: "overhangs", label: "Overhangs" }, { v: "xray", label: "X-ray" }, { v: "wireframe", label: "Wireframe" }, { v: "normals", label: "Normals" },
];

/**
 * Camera cluster above the orientation cube (bottom right of the viewport): fit, the four
 * presets, orthographic, and a View popover for display options. Orbit, pan and zoom are
 * on the mouse (drag, right-drag, wheel), so they have no buttons.
 */
export function ViewControls({ camera, toggles, setToggles, preview, quality, setQuality, appearance, setAppearance }: {
  camera: (p: ViewPreset | "fit") => void;
  toggles: ViewToggles;
  setToggles: (f: (t: ViewToggles) => ViewToggles) => void;
  preview: boolean;
  quality?: "fast" | "detailed";
  setQuality?: (q: "fast" | "detailed") => void;
  appearance?: Appearance;
  setAppearance?: (a: Appearance) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", down); window.removeEventListener("keydown", key); };
  }, [open]);
  const b = (on = false) => cn("flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink", on && "bg-ink text-bg hover:bg-ink hover:text-bg");
  const flip = (k: keyof ViewToggles) => setToggles((t) => ({ ...t, [k]: !t[k] }));
  const row = (k: keyof ViewToggles, label: string, icon: ReactNode) => (
    <button type="button" role="switch" aria-checked={!!toggles[k]} onClick={() => flip(k)} aria-label={label}
      className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-surface-2">
      <span className="text-muted">{icon}</span><span className="flex-1">{label}</span>
      <span className={cn("h-4 w-7 rounded-full p-0.5 transition-colors", toggles[k] ? "bg-accent" : "bg-line-strong")}><span className={cn("block size-3 rounded-full bg-surface transition-transform", toggles[k] && "translate-x-3")} /></span>
    </button>
  );
  const seg = <T extends string>(label: string, value: T, set: (v: T) => void, opts: { v: T; label: string }[]) => (
    <div className="px-2 pt-2">
      <p className="mb-1 text-[11.5px] text-muted">{label}</p>
      <div className={cn("rounded-lg border border-line bg-sunken p-0.5", opts.length > 3 ? "grid grid-cols-3 gap-0.5" : "flex")} role="radiogroup" aria-label={label}>
        {opts.map((o) => (
          <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => set(o.v)}
            className={cn("flex-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium", value === o.v ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}>{o.label}</button>
        ))}
      </div>
    </div>
  );
  return (
    <div ref={ref} className="absolute right-3 bottom-[112px] z-10" data-testid="view-controls">
      <div className="flex items-center gap-0.5 rounded-xl border border-line bg-surface/92 p-0.5 shadow-[var(--shadow)] backdrop-blur" role="toolbar" aria-label="Camera">
        <button type="button" className={b()} onClick={() => camera("fit")} aria-label="Fit model" title="Fit model"><Scan size={16} /></button>
        <button type="button" className={b()} onClick={() => camera("top")} aria-label="Top view" title="Top view"><ViewGlyph face="top" /></button>
        <button type="button" className={b()} onClick={() => camera("front")} aria-label="Front view" title="Front view"><ViewGlyph face="front" /></button>
        <button type="button" className={b()} onClick={() => camera("right")} aria-label="Side view" title="Side view"><ViewGlyph face="side" /></button>
        <button type="button" className={b()} onClick={() => camera("iso")} aria-label="Perspective view" title="3D view"><ViewGlyph face="iso" /></button>
        <button type="button" className={b(toggles.ortho)} onClick={() => flip("ortho")} aria-label="Orthographic projection" aria-pressed={toggles.ortho} title="Orthographic"><ViewGlyph face="ortho" /></button>
        <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
        <button type="button" className={b(open)} onClick={() => setOpen((o) => !o)} aria-label="View options" aria-expanded={open} title="View options" data-testid="view-options"><Eye size={16} /></button>
      </div>
      {open && (
        <div className="absolute right-0 bottom-full mb-1.5 w-60 rounded-xl border border-line bg-surface p-1.5 pb-2 shadow-[var(--shadow)]" role="dialog" aria-label="View options" data-testid="view-popover">
          {row("grid", "Grid", <Grid3x3 size={14} />)}
          {row("volume", "Build volume", <SquareDashed size={14} />)}
          {preview && row("travel", "Travel moves", <Route size={14} />)}
          {preview && row("seams", "Seams", <CircleDot size={14} />)}
          {row("bounds", "Model bounds", <Layers size={14} />)}
          {preview && quality && setQuality && seg("Rendering quality", quality, setQuality, [{ v: "fast", label: "Fast" }, { v: "detailed", label: "Detailed" }])}
          {!preview && appearance && setAppearance && seg("Model appearance", appearance, setAppearance, APPEARANCES)}
        </div>
      )}
    </div>
  );
}

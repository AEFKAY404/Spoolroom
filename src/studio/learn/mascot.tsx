"use client";

/**
 * The guide (Spoolroom Learn): one component for every appearance. Callers name a semantic state,
 * a size and an outfit; the versioned manifest picks the artwork (mascot-manifest.ts).
 *
 * Placement: the guide never covers controls. It tries a few anchors around the Studio canvas
 * (past the left tool rail) and takes the first that overlaps no visible control, alert or dialog,
 * checking again whenever the page changes. Only the character and its card take clicks.
 *
 * Motion is presentational CSS (entrance, a short float, a celebration bounce), off when the person
 * turns animations off or the system asks for reduced motion.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { mascotAnimates, useGuidance } from "./guidance";
import {
  loadMascotManifest, MASCOT, mascotManifest, onMascotManifest, resolveMascot,
  type MascotAsset, type MascotExpression, type MascotOutfit, type MascotSize, type MascotState,
} from "./mascot-manifest";

/** The manifest, loaded on first use only. */
function useManifest(enabled: boolean) {
  const m = useSyncExternalStore(onMascotManifest, mascotManifest, () => null);
  useEffect(() => {
    if (!enabled || m) return;
    // A frame later: a mount that only lasts through hydration (stored preferences not read yet)
    // fetches nothing — Independent mode loads no artwork.
    const f = requestAnimationFrame(() => { void loadMascotManifest(); });
    return () => cancelAnimationFrame(f);
  }, [enabled, m]);
  return m;
}

/** The artwork alone (inline: dialogs, the library). Nothing when the guide is hidden or unavailable. */
export function MascotArt({ state, size = "compact", outfit = "premium", expression, scale = 1, className, motion }: {
  state: MascotState; size?: MascotSize; outfit?: MascotOutfit; expression?: MascotExpression; scale?: number; className?: string;
  motion?: "float" | "bounce";
}) {
  const prefs = useGuidance();
  const m = useManifest(prefs.mascot);
  const [failed, setFailed] = useState<string | null>(null);
  if (!prefs.mascot || !m) return null;
  let asset: MascotAsset | null = resolveMascot(m, state, size, outfit, expression);
  if (asset && failed === asset.path && asset.fallback) asset = m.assets[asset.fallback] ?? null;
  if (!asset || failed === asset.path) return null;
  const h = Math.round(asset.display.height * scale);
  const w = Math.round((asset.width / asset.height) * h);
  const animate = mascotAnimates(prefs);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static, versioned local artwork
    <img src={asset.path} alt="" width={w} height={h} draggable={false} decoding="async" onError={() => setFailed(asset!.path)}
      className={cn("shrink-0 select-none", animate && motion === "float" && "sr-guide-float", animate && motion === "bounce" && "sr-guide-bounce", className)}
      style={{ width: w, height: h, objectPosition: `${asset.anchor.x * 100}% ${asset.anchor.y * 100}%` }}
      data-mascot-asset={asset.path} data-mascot-kind={asset.kind} />
  );
}

export interface MascotProps {
  state?: MascotState;
  /** @deprecated use state */
  pose?: MascotState;
  expression?: MascotExpression;
  outfit?: MascotOutfit;
  /** full: the character (welcome, lessons); compact: a sticker or bust (hints, small notes). */
  size?: MascotSize;
  /** Short dialogue shown beside the character (plain text; never in artwork). */
  dialogue?: React.ReactNode;
  /** Changing this replays the dialogue transition (e.g. the lesson step). */
  dialogueKey?: string | number;
  scale?: number;
  visible?: boolean;
  onHide?: () => void;
  /** Controls under the dialogue (lesson buttons). */
  children?: React.ReactNode;
}

export function Mascot({ state, pose, expression = "neutral", outfit = "premium", size = "full", dialogue, dialogueKey, scale = 1, visible = true, onHide, children }: MascotProps) {
  const s = state ?? pose ?? "idle";
  const prefs = useGuidance();
  const root = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(true);
  // Opened from the chip: stays open where it is until the content changes.
  const [forcedFor, setForcedFor] = useState<unknown>(null);
  const forced = forcedFor !== null && forcedFor === (dialogueKey ?? s);
  const collapsed = !roomy && !forced;
  usePlacement(root, visible, collapsed, forced, setRoomy);
  if (!visible) return null;
  const animate = mascotAnimates(prefs);
  if (collapsed) {
    // No free spot for the whole guide: a small chip instead of covering a control.
    return (
      <div ref={root} className="pointer-events-none fixed z-[65] *:pointer-events-auto" style={{ left: 16, bottom: 16, visibility: "hidden" }}
        data-testid="mascot" data-collapsed="true" data-state={s} role="complementary" aria-label={MASCOT.name}>
        <button type="button" onClick={() => setForcedFor(dialogueKey ?? s)} className="flex items-center gap-1.5 rounded-full border border-line bg-surface/97 py-1 pr-3 pl-1 text-[12px] font-medium shadow-[var(--shadow)]" data-testid="mascot-expand">
          <MascotArt state={s === "warning" ? "warning" : "idle"} size="compact" scale={0.45} />{MASCOT.name}
        </button>
      </div>
    );
  }
  return (
    <div ref={root} className={cn("pointer-events-none fixed z-[65] flex max-w-[min(380px,calc(100vw-2rem))] items-end gap-2 *:pointer-events-auto", animate && "sr-guide-enter")}
      style={{ left: 16, bottom: 16, visibility: "hidden" }}
      data-testid="mascot" data-pose={s} data-state={s} data-expression={expression} data-outfit={outfit} data-size={size} role="complementary" aria-label={MASCOT.name}>
      <MascotArt state={s} size={size} outfit={outfit} expression={expression} scale={scale}
        motion={s === "celebrating" || s === "encouraging" ? "bounce" : size === "full" ? "float" : undefined} />
      {(dialogue || children) && (
        <div key={dialogueKey} className={cn("relative rounded-xl border border-line bg-surface/97 px-3 py-2 text-[12.5px] leading-snug shadow-[var(--shadow)] backdrop-blur", animate && "sr-guide-say")} role="status" data-testid="mascot-dialogue">
          {onHide && <button type="button" onClick={onHide} className="absolute top-1 right-1 rounded p-0.5 text-muted hover:text-ink" aria-label="Hide"><X size={12} /></button>}
          {dialogue && <div className={cn(onHide && "pr-4")}>{dialogue}</div>}
          {children}
        </div>
      )}
    </div>
  );
}

// ---- placement -------------------------------------------------------------------------------------

/** What the guide must never cover. */
const AVOID = 'button, a[href], input, select, textarea, [role="slider"], [role="alert"], [role="dialog"], [role="toolbar"], [data-guide-avoid]';
const GAP = 12;

interface Rect { left: number; top: number; right: number; bottom: number }
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** The Studio canvas the guide belongs to: the topmost visible one (a lesson's practice canvas). */
function region(): Rect {
  const all = [...document.querySelectorAll<HTMLElement>('[data-testid="studio-canvas"]')].filter((el) => !el.closest('[aria-hidden="true"]'));
  const el = all[all.length - 1];
  const r = el?.getBoundingClientRect();
  if (r && r.width > 0 && r.height > 0) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  return { left: 0, top: 56, right: innerWidth, bottom: innerHeight };
}

/** Candidate positions, in order of preference. The left tool rail is skipped on wide canvases. */
function candidates(reg: Rect, w: number, h: number): Rect[] {
  const rail = reg.right - reg.left >= 640 ? 72 : GAP;
  const left = reg.left + rail, right = reg.right - w - GAP;
  const top = reg.top + GAP, bottom = reg.bottom - h - GAP;
  const spots: [number, number][] = [
    [left, bottom], [left, top], [right, bottom - 56], [right, top + 48], [left, reg.top + (reg.bottom - reg.top - h) / 2],
  ];
  return spots.map(([x, y]) => {
    const cx = Math.min(Math.max(x, 8), innerWidth - w - 8), cy = Math.min(Math.max(y, 8), innerHeight - h - 8);
    return { left: cx, top: cy, right: cx + w, bottom: cy + h };
  });
}

/** Positions the guide; returns false when no spot is free for its full size (it then collapses). */
function place(el: HTMLDivElement, full: { w: number; h: number } | null, forced: boolean): boolean {
  const box = el.getBoundingClientRect();
  const w = box.width, h = box.height;
  if (!w || !h) return true;
  // Hidden while measuring, so hit tests see what is underneath.
  el.style.visibility = "hidden";
  const obstacles: Rect[] = [];
  for (const o of document.querySelectorAll<HTMLElement>(AVOID)) {
    if (el.contains(o)) continue;
    const r = o.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.width * r.height > innerWidth * innerHeight * 0.5) continue;
    // Only what is actually on top at that spot (not controls under a lesson's practice workspace).
    const x = Math.min(Math.max((r.left + r.right) / 2, 0), innerWidth - 1), y = Math.min(Math.max((r.top + r.bottom) / 2, 0), innerHeight - 1);
    const hit = document.elementFromPoint(x, y);
    if (hit && !o.contains(hit) && !hit.contains(o)) continue;
    obstacles.push(r);
  }
  const best = (bw: number, bh: number) => {
    let spot: Rect | null = null, score = Infinity;
    for (const c of candidates(region(), bw, bh)) {
      const sc = obstacles.reduce((a, o) => a + overlap(c, o), 0);
      if (sc < score) { spot = c; score = sc; }
      if (sc === 0) break;
    }
    return { spot, score };
  };
  // Collapsed: would the full guide fit now?
  const fits = full ? best(full.w, full.h).score === 0 : true;
  const { spot } = best(w, h);
  if (spot) {
    el.style.left = `${Math.round(spot.left)}px`;
    el.style.top = `${Math.round(spot.top)}px`;
    el.style.bottom = "auto";
  }
  el.style.visibility = "visible";
  return forced || (full ? fits : best(w, h).score === 0);
}

/** Places the guide and reports whether it has room for its full size. */
function usePlacement(ref: React.RefObject<HTMLDivElement | null>, visible: boolean, collapsed: boolean, forced: boolean, setRoomy: (v: boolean) => void) {
  const full = useRef<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    let frame = 0, last = 0;
    const run = () => {
      if (!collapsed) { const b = el.getBoundingClientRect(); if (b.width && b.height) full.current = { w: b.width, h: b.height }; }
      setRoomy(place(el, collapsed ? full.current : null, forced));
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        last = performance.now();
        run();
      });
    };
    run();
    const mo = new MutationObserver((records) => {
      if (records.every((r) => el.contains(r.target))) return;
      // At most a few times a second while the page is busy (playback, dragging).
      if (performance.now() - last < 120) { setTimeout(schedule, 120); return; }
      schedule();
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-hidden", "open"] });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    addEventListener("resize", schedule);
    return () => { mo.disconnect(); ro.disconnect(); removeEventListener("resize", schedule); cancelAnimationFrame(frame); };
  }, [ref, visible, collapsed, forced, setRoomy]);
}

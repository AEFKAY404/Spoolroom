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
import { frameHold, nextFrame } from "./sprite-timing";
import { X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { mascotAnimates, useGuidance } from "./guidance";
import {
  atlasCell, loadMascotManifest, MASCOT, mascotManifest, onMascotManifest, resolveAnimation, resolveMascot,
  type MascotAsset, type MascotAtlas, type MascotExpression, type MascotOutfit, type MascotSize, type MascotState,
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

/**
 * The artwork alone (inline: dialogs, the Learn pages). Nothing when the guide is hidden or the
 * art is unavailable (the open-source build ships without it).
 *
 * `animation`: "idle" breathes, "blink" blinks now and then, "talk" talks for `talkMs` and then
 * blinks. Animation needs full size and the standing state (the atlases show the standing duck);
 * otherwise, and with animations off or reduced motion, the static pose shows.
 */
export function MascotArt({ state, size = "compact", outfit = "premium", expression, scale = 1, className, motion, animation, talkMs = 2400, after = "blink", height, eager, fluid }: {
  state: MascotState; size?: MascotSize; outfit?: MascotOutfit; expression?: MascotExpression; scale?: number; className?: string;
  motion?: "float" | "bounce";
  animation?: "idle" | "blink" | "talk";
  talkMs?: number;
  /** After talking: blink now and then (quiet), breathe (the page's main character), or settle into the state's pose. */
  after?: "blink" | "idle" | "pose";
  /** Display height in CSS pixels (overrides the asset's intended size × scale). */
  height?: number;
  /** Load at once (the page's main character) instead of lazily. */
  eager?: boolean;
  /** Fill the parent (a square box the caller sizes with CSS); `height` then only picks the atlas resolution. */
  fluid?: boolean;
}) {
  const prefs = useGuidance();
  const m = useManifest(prefs.mascot);
  const [failed, setFailed] = useState<string | null>(null);
  const [talked, setTalked] = useState(false);
  useEffect(() => {
    if (animation !== "talk" || after !== "pose") return;
    const t = setTimeout(() => setTalked(true), talkMs);
    return () => clearTimeout(t);
  }, [animation, after, talkMs]);
  if (!prefs.mascot || !m) return null;
  const asset: MascotAsset | null = resolveMascot(m, state, size, outfit, expression);
  if (!asset || failed === asset.path) return null;
  const h = Math.round(height ?? asset.display.height * scale);
  const w = Math.round((asset.width / asset.height) * h);
  const animate = mascotAnimates(prefs);
  if (animate && animation && size === "full" && !(after === "pose" && talked)) {
    const atlas = (id: MascotAtlas["id"]) => resolveAnimation(m, asset.outfit, id);
    const first = animation === "idle" ? atlas("idle-breathing") : animation === "talk" ? atlas("talking") : atlas("blinking");
    if (first) return <SpritePlayer first={first} then={animation === "talk" ? (after === "pose" ? null : atlas(after === "idle" ? "idle-breathing" : "blinking")) : null} firstMs={animation === "talk" ? talkMs : Infinity} size={h} fluid={fluid} poster={asset} className={className} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static, versioned local artwork
    <img src={asset.path} alt="" width={w} height={h} draggable={false} decoding="async" loading={eager ? "eager" : "lazy"} onError={() => setFailed(asset.path)}
      className={cn("shrink-0 select-none", animate && motion === "float" && "sr-guide-float", animate && motion === "bounce" && "sr-guide-bounce", className)}
      style={fluid ? { width: "100%", height: "100%", objectFit: "contain" } : { width: w, height: h }}
      data-mascot-asset={asset.path} data-mascot-kind={asset.kind} />
  );
}

/**
 * Plays an atlas (row-major cells, per-frame holds). The first animation runs for `firstMs`, then
 * `then` (talking → blinking). Stops while offscreen or the tab is hidden; the poster (the same
 * registration) shows until the atlas has loaded and if it can't.
 */
function SpritePlayer({ first, then, firstMs, size, fluid, poster, className }: { first: MascotAtlas; then: MascotAtlas | null; firstMs: number; size: number; fluid?: boolean; poster: MascotAsset; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(first);
  const [frame, setFrame] = useState(0);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(true);
  const src = size <= 160 ? current.small : current.path;
  // Load the atlas before showing it (no flash of an empty cell).
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => { if (live) setReady(true); };
    img.onerror = () => { if (live) setReady(false); };
    img.src = src;
    return () => { live = false; };
  }, [src]);
  // Offscreen or hidden: stop.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let visible = true, shown = !document.hidden;
    const update = () => setRunning(visible && shown);
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { visible = es.some((x) => x.isIntersecting); update(); }) : null;
    io?.observe(el);
    const vis = () => { shown = !document.hidden; update(); };
    document.addEventListener("visibilitychange", vis);
    return () => { io?.disconnect(); document.removeEventListener("visibilitychange", vis); };
  }, []);
  // Talking is bounded: after firstMs, switch to the follow-up animation (or hold the first frame).
  useEffect(() => {
    if (!Number.isFinite(firstMs) || current !== first) return;
    const t = setTimeout(() => { setFrame(0); if (then) setCurrent(then); else setRunning(false); }, firstMs);
    return () => clearTimeout(t);
  }, [first, then, firstMs, current]);
  useEffect(() => {
    if (!running || !ready) return;
    const hold = frameHold(current, frame, Math.random());
    const t = setTimeout(() => setFrame((f) => nextFrame(current, f)), hold);
    return () => clearTimeout(t);
  }, [running, ready, current, frame]);
  const { col, row } = atlasCell(current, frame);
  return (
    <div ref={ref} role="presentation" className={cn("relative shrink-0 select-none", className)} style={fluid ? { width: "100%", height: "100%" } : { width: size, height: size }}
      data-mascot-asset={poster.path} data-mascot-kind={poster.kind} data-mascot-animation={current.id} data-frame={frame}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static, versioned local artwork */}
      {!ready && <img src={poster.path} alt="" width={size} height={size} draggable={false} className="absolute inset-0 h-full w-full" />}
      {ready && <div aria-hidden className="absolute inset-0" style={{
        backgroundImage: `url(${src})`, backgroundRepeat: "no-repeat",
        // Percentages: the cell fills the box whatever its CSS size (row-major cells).
        backgroundSize: `${current.columns * 100}% ${current.rows * 100}%`,
        backgroundPosition: `${current.columns > 1 ? (col / (current.columns - 1)) * 100 : 0}% ${current.rows > 1 ? (row / (current.rows - 1)) * 100 : 0}%`,
      }} />}
    </div>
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
  /** Talk briefly (the real talking frames) whenever the dialogue changes, then settle into the pose. */
  talk?: boolean;
  scale?: number;
  visible?: boolean;
  onHide?: () => void;
  /** Controls under the dialogue (lesson buttons). */
  children?: React.ReactNode;
}

export function Mascot({ state, pose, expression = "neutral", outfit = "premium", size = "full", dialogue, dialogueKey, talk, scale = 1, visible = true, onHide, children }: MascotProps) {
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
      <MascotArt key={talk ? String(dialogueKey) : undefined} state={s} size={size} outfit={outfit} expression={expression} scale={scale}
        animation={talk && size === "full" ? "talk" : undefined} after="pose" talkMs={1800}
        height={size === "full" ? Math.round(130 * scale) : size === "compact" ? Math.round(64 * scale) : undefined}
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

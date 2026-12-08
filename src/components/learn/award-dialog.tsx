"use client";

/**
 * The award inspector and card studio (one dialog, two tabs), loaded only when opened.
 *
 * Inspect: the award's model in the package's studio lighting — drag, touch or arrow keys to turn
 * it, named views, a macro view, mechanical separation, earned and prototype finishes, the reveal
 * replayed. Nothing turns by itself. Without WebGL, or without the artwork in this build, the
 * static product views (or a drawn emblem) stand in.
 *
 * Card: a share card painted in this browser in three sizes and nine themes, exported as a PNG,
 * copied, or handed to the system share sheet. Only an earned award gets a plain award card; any
 * other is marked as a design preview.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Copy, Download, Image as ImageIcon, RotateCcw, Share2, Sparkles, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { lessonById } from "@/studio/learn/lessons";
import { useProgress } from "@/studio/learn/progress";
import { useGuidance } from "@/studio/learn/guidance";
import { loadMascotManifest, resolveMascot } from "@/studio/learn/mascot-manifest";
import {
  achievementById, designById, designFor, DIRECTIONS, qualification, setDesign, SHARE_THEMES, useAwardsRecord, type AchievementId, type ShareTheme,
} from "@/studio/learn/awards";
import { loadImage, useAwardManifest, type AwardArt, type AwardView } from "@/studio/learn/award-assets";
import { CARD_FORMATS, cardFileName, paintAwardCard, SERIES01_THEMES, type CardFormat } from "@/studio/learn/award-card";
import type { Angle, AwardViewer } from "@/studio/learn/award-viewer";
import { acquireViewer, releaseViewer } from "./award-viewer-host";

const VIEW_ANGLES: Record<"quarter" | "front" | "side" | "rear" | "macro", Angle> = {
  quarter: { yaw: -0.38, pitch: 0.29 },
  front: { yaw: 0, pitch: 0 },
  side: { yaw: -Math.PI / 2, pitch: 0 },
  rear: { yaw: Math.PI - 0.19, pitch: 0.16 },
  macro: { yaw: -0.51, pitch: 0.33 },
};
type ViewName = keyof typeof VIEW_ANGLES | "custom";
const VIEW_LABELS: [ViewName, string][] = [["quarter", "Three-quarter"], ["front", "Front"], ["side", "Side"], ["rear", "Rear"], ["macro", "Macro"]];
const FORMAT_LABELS: Record<CardFormat, string> = { square: "Square · 1080 × 1080", portrait: "Story · 1080 × 1920", landscape: "Link · 1200 × 630" };
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
export const formatAwardDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(d);
};

export default function AwardDialog({ id, initialMode = "inspect", onClose }: { id: AchievementId; initialMode?: "inspect" | "share"; onClose: () => void }) {
  const a = achievementById(id)!;
  const record = useAwardsRecord();
  const progress = useProgress();
  const manifest = useAwardManifest();
  const earned = record.earned[id];
  const designId = designFor(a, record);
  const design = designById(designId)!;
  const art = manifest?.designs[designId] ?? null;
  const [mode, setMode] = useState(initialMode);
  const [viewer, setViewer] = useState<AwardViewer | null | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);

  // One renderer, while the dialog is open.
  useEffect(() => {
    let live = true, got = false;
    acquireViewer().then((v) => {
      if (!live) { if (v) releaseViewer(); return; }
      got = !!v;
      setViewer(v);
    });
    return () => { live = false; if (got) releaseViewer(); };
  }, []);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); prev?.focus?.(); };
  }, [onClose]);

  const q = qualification(a, progress);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="award-dialog-title" data-testid="award-dialog" data-award={id} data-earned={!!earned}
        className="relative flex max-h-[100dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl bg-[var(--surface)] text-ink shadow-2xl outline-none sm:max-h-[92dvh] sm:rounded-3xl">
        <header className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] px-5 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[11.5px] tracking-wider text-muted">{a.serial}-{design.variant} · {a.kind === "path" ? "PATH MASTERY" : "LESSON AWARD"}</p>
            <h2 id="award-dialog-title" className="lw-display text-[24px] leading-tight">{a.title}</h2>
          </div>
          <div role="tablist" aria-label="Award views" className="flex rounded-xl bg-[var(--surface-2)] p-1 text-[13px] font-semibold">
            {(["inspect", "share"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`award-tab-${m}`}
                className={cn("rounded-lg px-3 py-1.5", mode === m ? "bg-[var(--surface)] shadow-sm" : "text-muted hover:text-ink")}>
                {m === "inspect" ? <><Box size={14} className="mr-1 inline" aria-hidden />Inspect</> : <><Share2 size={14} className="mr-1 inline" aria-hidden />Share card</>}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-muted hover:bg-[var(--surface-2)] hover:text-ink" aria-label="Close" data-testid="award-close"><X size={18} /></button>
        </header>
        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[1fr_300px]">
          <div className="min-h-[320px] bg-[var(--surface-2)]">
            {mode === "inspect"
              ? <Inspector id={id} art={art} manifestMissing={manifest === null} viewer={viewer} earned={!!earned} designId={designId} />
              : <CardStudio id={id} art={art} viewer={viewer} />}
          </div>
          <aside className="space-y-4 border-t border-[var(--line)] p-5 text-[13.5px] md:border-t-0 md:border-l">
            <div>
              <p className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold", earned ? "bg-[var(--lw-yellow)] text-[var(--lw-plum)]" : "bg-[var(--surface-2)] text-muted")} data-testid="award-status">
                {earned ? <><Sparkles size={12} aria-hidden /> Earned {formatAwardDate(earned.at)}</> : `Not yet earned · ${q.done.length} of ${q.done.length + q.remaining.length} lessons`}
              </p>
              <p className="mt-2 text-ink-2">{a.description}</p>
              {!earned && <p className="mt-2 text-ink-2"><span className="font-semibold text-ink">How to earn it:</span> {a.criteria}</p>}
            </div>
            <div>
              <p className="text-[12px] font-bold tracking-wider text-muted uppercase">{a.kind === "path" ? "Path lessons" : "Lessons"}</p>
              <ul className="mt-1 space-y-1">
                {[...q.done, ...q.remaining].map((lid) => {
                  const l = lessonById(lid);
                  const done = q.done.includes(lid);
                  return l ? <li key={lid} className="flex items-center gap-2"><span aria-hidden className={cn("size-2 rounded-full", done ? "bg-[var(--lw-teal)]" : "border border-[var(--line)]")} /><a className="underline-offset-2 hover:underline" href={`/slice#learn=${lid}`}>{l.title}</a><span className="sr-only">{done ? "(done)" : "(not done)"}</span></li> : null;
                })}
              </ul>
            </div>
            <fieldset>
              <legend className="text-[12px] font-bold tracking-wider text-muted uppercase">Design</legend>
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                {a.designs.map((did) => {
                  const d = designById(did)!;
                  return (
                    <button key={did} type="button" onClick={() => setDesign(id, did)} aria-pressed={did === designId} data-testid={`award-design-${d.variant}`}
                      className={cn("rounded-xl border px-2 py-1.5 text-left text-[12px] leading-tight", did === designId ? "border-[var(--accent)] bg-[var(--surface-2)]" : "border-[var(--line)] hover:bg-[var(--surface-2)]")}>
                      <span className="block font-mono text-[10.5px] text-muted">{d.variant} · {DIRECTIONS[d.direction].title}</span>
                      <span className="font-semibold">{d.concept}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[12px] text-muted">{design.materials}. Changing the design never changes whether or when you earned it.</p>
            </fieldset>
            {earned && mode === "inspect" && <button type="button" onClick={() => setMode("share")} className="lw-press inline-flex items-center gap-1.5 rounded-xl bg-[var(--lw-orange)] px-3 py-2 font-bold text-[var(--lw-plum)]" data-testid="award-share"><Share2 size={15} aria-hidden />Share this award</button>}
          </aside>
        </div>
      </div>
    </div>
  );
}

// ---- inspector ----------------------------------------------------------------------------------

function Inspector({ id, art, manifestMissing, viewer, earned, designId }: { id: AchievementId; art: AwardArt | null; manifestMissing: boolean; viewer: AwardViewer | null | undefined; earned: boolean; designId: string }) {
  const a = achievementById(id)!;
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewName>("quarter");
  const [explode, setExplode] = useState(0);
  const [finish, setFinish] = useState<"earned" | "prototype">(earned ? "earned" : "prototype");
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("");
  const st = useRef({ angle: { ...VIEW_ANGLES.quarter }, explode: 0, target: 0, reveal: null as number | null, frame: 0, last: 0 });
  const live = !!viewer && !!art && !failed;

  // Load the model of the chosen design.
  useEffect(() => {
    if (!viewer || !art) return;
    let on = true;
    viewer.load(art.model).then((ok) => { if (on && ok) { setLoaded(art.model); } }).catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [viewer, art]);

  const drawRef = useRef<(now: number) => void>(() => {});
  const draw = useCallback((now: number) => {
    const s = st.current;
    s.frame = 0;
    const el = stage.current;
    if (!viewer || !el || loaded !== art?.model) return;
    if (viewer.renderer.domElement.parentElement !== el) el.prepend(viewer.renderer.domElement);
    let again = false;
    if (reduced()) s.explode = s.target;
    else if (Math.abs(s.explode - s.target) > 0.012) { s.explode += (s.target - s.explode) * Math.min(1, (now - (s.last || now - 16)) / 87); again = true; }
    else s.explode = s.target;
    s.last = now;
    let scale = (view === "macro" ? 2.04 : art.camera.orthographicScale) + s.explode * 0.73;
    let angle = s.angle;
    if (s.reveal !== null) {
      const time = Math.min(1, Math.max(0, (now - s.reveal) / a.reveal.duration));
      viewer.setFinish(viewer.setReveal(a.reveal.kind, time));
      scale += 0.55 * Math.sin(Math.PI * time);
      angle = { ...angle, yaw: angle.yaw - 0.15 * Math.sin(Math.PI * time) };
      if (time >= 1) { s.reveal = null; setStatus(a.reveal.caption); viewer.setFinish(finish === "earned"); } else again = true;
    } else {
      viewer.setFinish(finish === "earned");
      viewer.setAssembly(s.explode, finish !== "earned");
    }
    const r = Math.min(devicePixelRatio || 1, 1.75);
    viewer.render(el.clientWidth * r, el.clientHeight * r, scale, angle, "Studio");
    if (again) s.frame = requestAnimationFrame((t) => drawRef.current(t));
  }, [viewer, loaded, art, view, finish, a]);
  useEffect(() => { drawRef.current = draw; }, [draw]);
  const schedule = useCallback(() => { if (!st.current.frame) st.current.frame = requestAnimationFrame((t) => drawRef.current(t)); }, []);
  useEffect(() => { schedule(); }, [schedule, draw]);
  useEffect(() => { schedule(); }, [schedule, explode, designId]);
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => schedule());
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule]);
  useEffect(() => () => {
    cancelAnimationFrame(st.current.frame);
    st.current.frame = 0;
    viewer?.renderer.domElement.remove();
  }, [viewer]);

  const pick = (v: keyof typeof VIEW_ANGLES) => { st.current.angle = { ...VIEW_ANGLES[v] }; st.current.reveal = null; setView(v); setStatus(""); schedule(); };
  const turn = (dy: number, dp: number) => {
    const s = st.current;
    s.reveal = null;
    s.angle = { yaw: s.angle.yaw + dy, pitch: Math.max(-1.35, Math.min(1.35, s.angle.pitch + dp)) };
    setView("custom");
    schedule();
  };
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const replay = () => {
    st.current.angle = { ...VIEW_ANGLES.quarter }; setView("quarter"); setExplode(0); st.current.target = st.current.explode = 0;
    if (reduced()) { setStatus(a.reveal.caption); schedule(); return; }
    st.current.reveal = performance.now(); setStatus("Assembling…"); schedule();
  };

  const staticView: AwardView = !earned || finish === "prototype" ? "unfinished" : explode > 0.5 ? "exploded" : view === "custom" ? "quarter" : view;
  return (
    <div className="flex h-full flex-col">
      <div className="relative min-h-[300px] flex-1 touch-none select-none sm:min-h-[420px]" ref={stage}
        tabIndex={live ? 0 : -1} role={live ? "img" : undefined}
        aria-label={live ? `${a.title} award model. Drag or use the arrow keys to turn it; Home resets the view.` : undefined}
        data-testid="award-stage" data-mode={live ? (loaded ? "model" : "loading") : art ? "static" : "emblem"}
        onKeyDown={(e) => {
          const k: Record<string, [number, number]> = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.09], ArrowDown: [0, 0.09] };
          if (k[e.key]) { e.preventDefault(); turn(...k[e.key]); } else if (e.key === "Home") { e.preventDefault(); pick("quarter"); }
        }}
        onPointerDown={(e) => { if (!live || drag.current || e.button !== 0) return; drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d || d.id !== e.pointerId) return; turn((e.clientX - d.x) * 0.012, (e.clientY - d.y) * 0.009); d.x = e.clientX; d.y = e.clientY; }}
        onPointerUp={(e) => { if (drag.current?.id === e.pointerId) drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}>
        {!live && art && (
          // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
          <img src={art.views[staticView]} alt={`${a.title}, ${staticView === "unfinished" ? "prototype finish" : `${staticView} view`}`} className="absolute inset-0 m-auto h-full max-h-[520px] w-full object-contain p-4" data-testid="award-static" />
        )}
        {!art && <Emblem serial={a.serial} title={a.title} note={manifestMissing ? "The award artwork isn't included in this build." : "Loading the award…"} />}
        {live && !loaded && <p className="absolute inset-x-0 bottom-3 text-center text-[12px] text-muted">Loading the model…</p>}
        <p className="sr-only" aria-live="polite">{status}</p>
        {status && <p className="pointer-events-none absolute inset-x-0 top-3 text-center font-mono text-[11.5px] tracking-wider text-muted uppercase" data-testid="award-caption">{status}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] p-3 text-[12.5px]">
        {VIEW_LABELS.map(([v, label]) => (
          <button key={v} type="button" onClick={() => pick(v as keyof typeof VIEW_ANGLES)} aria-pressed={view === v} data-testid={`award-view-${v}`}
            className={cn("rounded-lg border px-2 py-1", view === v ? "border-[var(--accent)] bg-[var(--surface)]" : "border-[var(--line)] hover:bg-[var(--surface)]")}>{label}</button>
        ))}
        <button type="button" onClick={() => { pick("quarter"); setExplode(0); st.current.target = 0; }} className="rounded-lg border border-[var(--line)] px-2 py-1 hover:bg-[var(--surface)]" data-testid="award-reset"><RotateCcw size={12} className="mr-1 inline" aria-hidden />Reset</button>
        <label className="ml-auto flex items-center gap-1.5">Separate
          <input type="range" min={0} max={1.5} step={0.05} value={explode} onChange={(e) => { const v = Number(e.target.value); setExplode(v); st.current.target = v; st.current.reveal = null; schedule(); }} className="w-24" aria-label="Mechanical separation" data-testid="award-explode" />
        </label>
        {earned && (
          <button type="button" onClick={() => { setFinish(finish === "earned" ? "prototype" : "earned"); schedule(); }} className="rounded-lg border border-[var(--line)] px-2 py-1 hover:bg-[var(--surface)]" aria-pressed={finish === "prototype"} data-testid="award-finish">
            {finish === "earned" ? "Show prototype finish" : "Show earned finish"}
          </button>
        )}
        {earned && <button type="button" onClick={replay} disabled={!live} className="rounded-lg border border-[var(--line)] px-2 py-1 hover:bg-[var(--surface)] disabled:opacity-50" data-testid="award-replay"><Sparkles size={12} className="mr-1 inline" aria-hidden />Replay reveal</button>}
      </div>
    </div>
  );
}

export function Emblem({ serial, title, note }: { serial: string; title: string; note?: string }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center" data-testid="award-emblem">
      <svg viewBox="0 0 120 120" className="size-32 text-ink" aria-hidden>
        <polygon points="60,6 98,22 114,60 98,98 60,114 22,98 6,60 22,22" fill="none" stroke="currentColor" strokeWidth="3" />
        <circle cx="60" cy="60" r="30" fill="none" stroke="var(--lw-orange)" strokeWidth="3" />
        <text x="60" y="64" textAnchor="middle" fontSize="11" fontFamily="ui-monospace, monospace" fill="currentColor">{serial}</text>
      </svg>
      <p className="lw-display text-[18px]">{title}</p>
      {note && <p className="max-w-xs text-[12.5px] text-muted">{note}</p>}
    </div>
  );
}

// ---- card studio --------------------------------------------------------------------------------

function CardStudio({ id, art, viewer }: { id: AchievementId; art: AwardArt | null; viewer: AwardViewer | null | undefined }) {
  const a = achievementById(id)!;
  const record = useAwardsRecord();
  const prefs = useGuidance();
  const earned = record.earned[id];
  const design = designById(designFor(a, record))!;
  const [format, setFormat] = useState<CardFormat>("square");
  const [theme, setTheme] = useState<ShareTheme>(a.shareTheme);
  const [angle, setAngle] = useState<"quarter" | "front" | "side" | "rear">("quarter");
  const [source, setSource] = useState<"static" | "live">("static");
  const [showDate, setShowDate] = useState(true);
  const [name, setName] = useState("");
  const [mascot, setMascot] = useState(false);
  const [status, setStatus] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const liveOk = !!viewer && !!art;
  const cleanName = name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);

  /** Paint into `canvas` (async: images load first). Returns false if nothing could be drawn. */
  const paint = useCallback(async (canvas: HTMLCanvasElement) => {
    let pic: CanvasImageSource | null = null, detail: CanvasImageSource | null = null;
    const exploded = theme === "Exploded View", macro = theme === "Macro Detail";
    if (art && source === "live" && viewer && (await viewer.load(art.model).catch(() => false))) {
      const copy = (src: HTMLCanvasElement) => { const c = document.createElement("canvas"); c.width = src.width; c.height = src.height; c.getContext("2d")!.drawImage(src, 0, 0); return c; };
      viewer.setFinish(!!earned);
      viewer.setAssembly(exploded ? 1.5 : 0, !earned);
      pic = copy(viewer.render(1200, 1200, exploded ? 4.28 : art.camera.orthographicScale, VIEW_ANGLES[angle], theme === "Graphite" ? "Raking light" : "Studio"));
      if (macro) { viewer.setAssembly(0, !earned); detail = copy(viewer.render(1200, 1200, 2.0, VIEW_ANGLES[angle], "Studio")); }
    } else if (art) {
      const v: AwardView = !earned ? "unfinished" : exploded ? "exploded" : angle;
      pic = await loadImage(art.views[v]);
      if (macro && earned) detail = await loadImage(art.views.macro);
    }
    let mascotImg: CanvasImageSource | null = null;
    if (mascot && prefs.mascot) {
      const m = await loadMascotManifest();
      const asset = m && resolveMascot(m, a.mascot.state, "full", a.mascot.outfit);
      if (asset) mascotImg = await loadImage(asset.path);
    }
    paintAwardCard(canvas, {
      achievement: a, design, earned: !!earned, art: pic, detail, format, theme, mascot: mascotImg,
      date: earned && showDate ? formatAwardDate(earned.at) : undefined, name: earned ? cleanName || undefined : undefined,
    });
    return true;
  }, [a, art, design, earned, format, theme, angle, source, showDate, cleanName, mascot, prefs.mascot, viewer]);

  useEffect(() => {
    const c = preview.current;
    if (!c) return;
    let on = true;
    const off = document.createElement("canvas");
    paint(off).then(() => {
      if (!on) return;
      c.width = off.width; c.height = off.height;
      c.getContext("2d")!.drawImage(off, 0, 0);
    });
    return () => { on = false; };
  }, [paint]);

  const blob = async (): Promise<Blob | null> => {
    const c = document.createElement("canvas");
    await paint(c);
    return new Promise((r) => c.toBlob((b) => r(b), "image/png"));
  };
  const download = async (b?: Blob | null) => {
    b ??= await blob();
    if (!b) { setStatus("Couldn't make the image."); return; }
    const url = URL.createObjectURL(b);
    const link = document.createElement("a");
    link.href = url; link.download = cardFileName(a, format);
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus(`Saved ${cardFileName(a, format)}.`);
  };
  const copy = async () => {
    const b = await blob();
    try {
      if (!b || typeof ClipboardItem !== "function" || !navigator.clipboard?.write) throw new Error("unsupported");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]);
      setStatus("Image copied.");
    } catch { setStatus("This browser can't copy images — downloading it instead."); await download(b); }
  };
  const share = async () => {
    const b = await blob();
    if (!b) return;
    const file = new File([b], cardFileName(a, format), { type: "image/png" });
    try {
      if (!navigator.canShare?.({ files: [file] })) throw new Error("unsupported");
      await navigator.share({ files: [file], title: `${a.title} · Spoolroom Learn` });
      setStatus("Shared.");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      setStatus("Sharing files isn't available here — downloading the image instead.");
      await download(b);
    }
  };

  const [w, h] = CARD_FORMATS[format];
  const groups = useMemo(() => [SHARE_THEMES.filter((t) => !SERIES01_THEMES.includes(t)), SERIES01_THEMES], []);
  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex min-h-[260px] flex-1 items-center justify-center">
        <canvas ref={preview} width={w} height={h} className="max-h-[56dvh] max-w-full rounded-xl shadow-lg" style={{ aspectRatio: `${w} / ${h}` }}
          role="img" aria-label={`${a.title} share card, ${theme}, ${w} by ${h} pixels${earned ? "" : ", design preview"}`} data-testid="award-card-preview" data-format={format} data-theme={theme} data-earned={!!earned} />
      </div>
      {!earned && <p className="rounded-lg bg-[var(--surface)] px-3 py-2 text-[12.5px] text-ink-2">Not earned yet: this card is marked as a design preview. {a.criteria}</p>}
      <div className="grid gap-2 text-[12.5px] sm:grid-cols-2">
        <label className="flex flex-col gap-0.5">Size
          <select value={format} onChange={(e) => setFormat(e.target.value as CardFormat)} className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5" data-testid="card-format">
            {(Object.keys(CARD_FORMATS) as CardFormat[]).map((f) => <option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">Theme
          <select value={theme} onChange={(e) => setTheme(e.target.value as ShareTheme)} className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5" data-testid="card-theme">
            <optgroup label="Series 03">{groups[0].map((t) => <option key={t}>{t}</option>)}</optgroup>
            <optgroup label="Series 01">{groups[1].map((t) => <option key={t}>{t}</option>)}</optgroup>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">Angle
          <select value={angle} onChange={(e) => setAngle(e.target.value as typeof angle)} className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5" data-testid="card-angle" disabled={!earned && source === "static"}>
            <option value="quarter">Three-quarter</option><option value="front">Front</option><option value="side">Side</option><option value="rear">Rear</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5">Artwork
          <select value={source} onChange={(e) => setSource(e.target.value as typeof source)} className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5" data-testid="card-source" disabled={!liveOk}>
            <option value="static">Studio render</option><option value="live">Live 3D render</option>
          </select>
        </label>
        {earned && (
          <label className="flex flex-col gap-0.5 sm:col-span-2">Display name (optional, not saved)
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Sam" className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5" data-testid="card-name" />
          </label>
        )}
        {earned && <label className="flex items-center gap-2"><input type="checkbox" checked={showDate} onChange={(e) => setShowDate(e.target.checked)} data-testid="card-date" />Show the date earned</label>}
        {prefs.mascot && <label className="flex items-center gap-2"><input type="checkbox" checked={mascot} onChange={(e) => setMascot(e.target.checked)} data-testid="card-mascot" />Include the guide</label>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => download()} className="lw-press inline-flex items-center gap-1.5 rounded-xl bg-[var(--lw-orange)] px-3 py-2 text-[13px] font-bold text-[var(--lw-plum)]" data-testid="card-download"><Download size={15} aria-hidden />Download PNG</button>
        <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-2 text-[13px] font-semibold hover:bg-[var(--surface)]" data-testid="card-copy"><Copy size={15} aria-hidden />Copy image</button>
        <button type="button" onClick={share} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-2 text-[13px] font-semibold hover:bg-[var(--surface)]" data-testid="card-share"><Share2 size={15} aria-hidden />Share…</button>
        <p className="text-[12px] text-muted" aria-live="polite" data-testid="card-status">{status || <><ImageIcon size={12} className="mr-1 inline" aria-hidden />Made on this device · nothing is uploaded</>}</p>
      </div>
    </div>
  );
}

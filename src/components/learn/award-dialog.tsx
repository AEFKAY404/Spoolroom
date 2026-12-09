"use client";

/**
 * An award, up close: a focused black view with the award as a real 3D object. Drag, swipe or use
 * the arrow keys to turn it; it opens at its authored three-quarter angle. Below it: the title, a
 * short description, the date it was earned or what is still needed, and a Share button for
 * earned awards. Without WebGL, or without the artwork in this build, the approved still renders
 * (or a drawn emblem) stand in.
 *
 * Share: the one fixed card, an optional name, then the system share sheet (or Download PNG).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Download, Share as ShareIcon, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { lessonById } from "@/studio/learn/lessons";
import { useProgress } from "@/studio/learn/progress";
import { achievementById, criteriaLine, earnedLine, qualification, useAwardsRecord, type AchievementId } from "@/studio/learn/awards";
import { loadImage, useAwardManifest, type AwardArt } from "@/studio/learn/award-assets";
import { cardFileName, paintAwardCard } from "@/studio/learn/award-card";
import type { Angle, AwardViewer } from "@/studio/learn/award-viewer";
import { acquireViewer, releaseViewer } from "./award-viewer-host";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
export const formatAwardDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(d);
};

export default function AwardDialog({ id, initialMode = "inspect", onClose }: { id: AchievementId; initialMode?: "inspect" | "share"; onClose: () => void }) {
  const a = achievementById(id)!;
  const record = useAwardsRecord();
  const progress = useProgress();
  const manifest = useAwardManifest();
  const earned = record.earned[id];
  const art = manifest?.awards[id] ?? null;
  const [mode, setMode] = useState<"inspect" | "share">(earned ? initialMode : "inspect");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); prev?.focus?.(); };
  }, [onClose]);

  const q = qualification(a, progress);
  const lessons = [...q.done, ...q.remaining];
  const next = q.remaining[0] ?? lessons[0];
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="award-title" data-testid="award-dialog" data-award={id} data-earned={!!earned}
      className="award-surface fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-black text-white outline-none">
      <header className="flex items-center justify-between px-4 py-3 sm:px-6">
        {mode === "share"
          ? <button type="button" onClick={() => setMode("inspect")} className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-[15px] text-[#f5f5f7] hover:bg-white/10" data-testid="award-back"><ArrowLeft size={18} aria-hidden />Award</button>
          : <button type="button" onClick={onClose} className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-[15px] text-[#f5f5f7] hover:bg-white/10" data-testid="award-close" aria-label="Close"><X size={18} aria-hidden /><span className="sr-only sm:not-sr-only">Close</span></button>}
        {earned && mode === "inspect" && (
          <button type="button" onClick={() => setMode("share")} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[15px] text-[#f5f5f7] hover:bg-white/10" data-testid="award-share"><ShareIcon size={17} aria-hidden />Share</button>
        )}
      </header>
      {mode === "inspect" ? (
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center px-5 pb-10">
          <Stage art={art} earned={!!earned} title={a.title} manifestMissing={manifest === null} />
          <h2 id="award-title" className="mt-2 text-center text-[28px] leading-tight font-semibold tracking-tight sm:text-[34px]">{a.title}</h2>
          <p className="mt-2 max-w-lg text-center text-[15.5px] leading-snug text-[#a1a1a6]">
            {earned ? <>{earnedLine(a)} Earned {formatAwardDate(earned.at)}.</> : a.description}
          </p>
          {earned ? (
            <p className="mt-1 max-w-lg text-center text-[14px] text-[#6e6e73]">{a.description}</p>
          ) : (
            <div className="mt-5 w-full max-w-sm" data-testid="award-requirements">
              <p className="text-center text-[14px] text-[#a1a1a6]">{criteriaLine(a)}</p>
              <p className="mt-3 text-center text-[13px] text-[#6e6e73]">{q.done.length} of {lessons.length} {lessons.length === 1 ? "lesson" : "lessons"}</p>
              <div className="mx-auto mt-1.5 h-1 w-40 overflow-hidden rounded-full bg-white/15" aria-hidden><div className="h-full rounded-full bg-[#f5f5f7]" style={{ width: `${(q.done.length / Math.max(1, lessons.length)) * 100}%` }} /></div>
              {lessons.length <= 6 && (
                <ul className="mt-4 space-y-1.5 text-[14px]">
                  {lessons.map((lid) => {
                    const l = lessonById(lid);
                    const done = q.done.includes(lid);
                    return l ? (
                      <li key={lid} className="flex items-center justify-between gap-3">
                        <span className={done ? "text-[#6e6e73] line-through decoration-white/25" : "text-[#f5f5f7]"}>{l.title}</span>
                        <span className="shrink-0 text-[12.5px] text-[#6e6e73]">{done ? "Done" : "To do"}</span>
                      </li>
                    ) : null;
                  })}
                </ul>
              )}
            </div>
          )}
          {next && (
            <a href={`/slice#learn=${next}`} className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-[14.5px] font-medium text-[#f5f5f7] hover:bg-white/15" data-testid="award-lesson">
              {earned ? "Replay the lesson" : q.done.length ? "Continue: " : "Start: "}{earned ? "" : lessonById(next)?.title}<ArrowRight size={15} aria-hidden />
            </a>
          )}
        </div>
      ) : (
        <SharePanel id={id} art={art} />
      )}
    </div>
  );
}

// ---- the 3D stage --------------------------------------------------------------------------------

function Stage({ art, earned, title, manifestMissing }: { art: AwardArt | null; earned: boolean; title: string; manifestMissing: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<AwardViewer | null | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const st = useRef({ angle: { yaw: 0, pitch: 0 } as Angle, target: { yaw: 0, pitch: 0 } as Angle, frame: 0, last: 0 });
  const drawRef = useRef<(now: number) => void>(() => {});
  const finishKey = earned ? "earned" : "unearned";

  useEffect(() => {
    let live = true, got = false;
    acquireViewer().then((v) => { if (!live) { if (v) releaseViewer(); return; } got = !!v; setViewer(v); });
    return () => { live = false; if (got) releaseViewer(); };
  }, []);
  useEffect(() => {
    if (!viewer || !art) return;
    let on = true;
    viewer.load(art.model).then((ok) => {
      if (!on || !ok) return;
      viewer.setFinish(earned, art.muted);
      const cam = { yaw: art.camera.yaw, pitch: art.camera.pitch };
      st.current.target = { ...cam };
      // Settle into the authored three-quarter angle when it opens.
      st.current.angle = reduced() ? { ...cam } : { yaw: cam.yaw - .5, pitch: cam.pitch };
      setReady(true);
    }).catch(() => { if (on) setViewer(null); });
    return () => { on = false; };
  }, [viewer, art, earned]);

  const draw = useCallback((now: number) => {
    const s = st.current;
    s.frame = 0;
    const el = stage.current;
    if (!viewer || !el || !art || !ready) return;
    if (viewer.renderer.domElement.parentElement !== el) el.prepend(viewer.renderer.domElement);
    const dt = Math.min(64, now - (s.last || now - 16));
    s.last = now;
    const k = Math.min(1, dt / 140);
    const dy = s.target.yaw - s.angle.yaw, dp = s.target.pitch - s.angle.pitch;
    let again = false;
    if (Math.abs(dy) > .001 || Math.abs(dp) > .001) { s.angle = { yaw: s.angle.yaw + dy * k, pitch: s.angle.pitch + dp * k }; again = true; }
    else s.angle = { ...s.target };
    const r = Math.min(devicePixelRatio || 1, 2);
    viewer.render(el.clientWidth * r, el.clientHeight * r, art.camera.orthographicScale, s.angle);
    if (again) s.frame = requestAnimationFrame((t) => drawRef.current(t));
  }, [viewer, art, ready]);
  useEffect(() => { drawRef.current = draw; }, [draw]);
  const schedule = useCallback(() => { if (!st.current.frame) st.current.frame = requestAnimationFrame((t) => drawRef.current(t)); }, []);
  useEffect(() => { schedule(); }, [schedule, draw]);
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => schedule());
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule]);
  useEffect(() => () => { cancelAnimationFrame(st.current.frame); st.current.frame = 0; viewer?.renderer.domElement.remove(); }, [viewer]);

  const turn = (dy: number, dp: number, direct = false) => {
    const s = st.current;
    s.target = { yaw: s.target.yaw + dy, pitch: Math.max(-1.2, Math.min(1.2, s.target.pitch + dp)) };
    if (direct) s.angle = { ...s.target };
    schedule();
  };
  const reset = () => { if (art) { st.current.target = { yaw: art.camera.yaw, pitch: art.camera.pitch }; schedule(); } };
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const live = !!viewer && !!art;

  return (
    <div className="relative aspect-square w-full max-w-[560px] touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-white/40" ref={stage}
      tabIndex={0} role="img" aria-roledescription={live ? "3D award" : undefined}
      aria-label={`${title} award${earned ? "" : ", not yet earned"}.${live ? " Drag, or use the arrow keys, to turn it; Home turns it back." : ""}`}
      data-testid="award-stage" data-mode={live ? (ready ? "model" : "loading") : art ? "static" : "emblem"}
      onKeyDown={(e) => {
        const k: Record<string, [number, number]> = { ArrowLeft: [-.18, 0], ArrowRight: [.18, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] };
        if (k[e.key] && live) { e.preventDefault(); turn(...k[e.key]); } else if (e.key === "Home") { e.preventDefault(); reset(); }
      }}
      onDoubleClick={reset}
      onPointerDown={(e) => { if (!live || drag.current || e.button !== 0) return; drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { const d = drag.current; if (!d || d.id !== e.pointerId) return; turn((e.clientX - d.x) * .012, (e.clientY - d.y) * .009, true); d.x = e.clientX; d.y = e.clientY; }}
      onPointerUp={(e) => { if (drag.current?.id === e.pointerId) drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}>
      {(!live || !ready) && art && (
        // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
        <img src={art.hero[finishKey]} alt="" className="absolute inset-0 h-full w-full object-contain" data-testid="award-static" draggable={false} />
      )}
      {!art && <Emblem note={manifestMissing ? "The award artwork isn't included in this build." : undefined} />}
    </div>
  );
}

export function Emblem({ note, size = 180 }: { note?: string; size?: number }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center" data-testid="award-emblem">
      <svg viewBox="0 0 120 120" style={{ width: size, height: size }} className="text-[#8e8e93]" aria-hidden>
        <polygon points="60,6 98,22 114,60 98,98 60,114 22,98 6,60 22,22" fill="none" stroke="currentColor" strokeWidth="3" />
        <circle cx="60" cy="60" r="32" fill="none" stroke="currentColor" strokeWidth="3" />
      </svg>
      {note && <p className="max-w-xs text-[13px] text-[#6e6e73]">{note}</p>}
    </div>
  );
}

// ---- share ---------------------------------------------------------------------------------------

function SharePanel({ id, art }: { id: AchievementId; art: AwardArt | null }) {
  const a = achievementById(id)!;
  const record = useAwardsRecord();
  const earned = record.earned[id]!;
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const preview = useRef<HTMLCanvasElement>(null);
  const cleanName = name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
  const canCopy = typeof window !== "undefined" && typeof ClipboardItem === "function" && !!navigator.clipboard?.write;
  const [canShare] = useState(() => {
    try { return typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [new File([new Blob()], "a.png", { type: "image/png" })] }); } catch { return false; }
  });

  const paint = useCallback(async (canvas: HTMLCanvasElement) => {
    const pic = art ? await loadImage(art.hero.earned) : null;
    paintAwardCard(canvas, { title: a.title, earned: earnedLine(a), art: pic, date: formatAwardDate(earned.at), name: cleanName || undefined });
  }, [a, art, earned.at, cleanName]);
  useEffect(() => {
    const c = preview.current;
    if (!c) return;
    let on = true;
    const off = document.createElement("canvas");
    paint(off).then(() => { if (on) { c.width = off.width; c.height = off.height; c.getContext("2d")!.drawImage(off, 0, 0); } });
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
    link.href = url; link.download = cardFileName(id);
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus("Saved to your downloads.");
  };
  const share = async () => {
    const b = await blob();
    if (!b) return;
    const file = new File([b], cardFileName(id), { type: "image/png" });
    try {
      if (!navigator.canShare?.({ files: [file] })) throw new Error("unsupported");
      await navigator.share({ files: [file], title: a.title });
      setStatus("");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      await download(b);
    }
  };
  const copy = async () => {
    const b = await blob();
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": b! })]);
      setStatus("Image copied.");
    } catch { setStatus("Couldn't copy the image here — use Download instead."); }
  };

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center gap-5 px-5 pb-10">
      <canvas ref={preview} width={1080} height={1080} className="aspect-square w-full max-w-[400px] rounded-2xl ring-1 ring-white/10"
        role="img" aria-label={`Share card: ${a.title}${cleanName ? `, ${cleanName}` : ""}`} data-testid="award-card-preview" />
      <label className="w-full max-w-[400px]">
        <span className="sr-only">Your name (optional)</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Add your name (optional)" autoComplete="off"
          className="w-full rounded-xl border border-white/15 bg-white/[.06] px-4 py-3 text-[16px] text-white placeholder:text-[#6e6e73] focus:border-white/40 focus:outline-none" data-testid="card-name" />
      </label>
      <div className="flex w-full max-w-[400px] flex-col gap-2.5">
        {canShare && (
          <button type="button" onClick={share} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white text-[16px] font-semibold text-black hover:bg-white/90" data-testid="card-share"><ShareIcon size={18} aria-hidden />Share</button>
        )}
        <button type="button" onClick={() => download()} className={cn("inline-flex h-12 items-center justify-center gap-2 rounded-full text-[16px] font-semibold", canShare ? "bg-white/10 text-white hover:bg-white/15" : "bg-white text-black hover:bg-white/90")} data-testid="card-download"><Download size={18} aria-hidden />Download PNG</button>
        {canCopy && <button type="button" onClick={copy} className="inline-flex h-10 items-center justify-center gap-2 rounded-full text-[14.5px] text-[#a1a1a6] hover:text-white" data-testid="card-copy"><Copy size={15} aria-hidden />Copy image</button>}
      </div>
      <p className="text-center text-[12.5px] text-[#6e6e73]" aria-live="polite" data-testid="card-status">{status || "Made on this device. Nothing is uploaded."}</p>
    </div>
  );
}

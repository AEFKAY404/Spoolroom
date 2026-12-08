"use client";

/**
 * The unlock reveal, shown once per earned award: the guide congratulates, the unfinished award
 * appears, its parts assemble in the award's own reveal (stack, open, lift, cut, converge or
 * mastery), the finish comes in, it settles in three-quarter view, then the title and the choices
 * (Share, View award, Continue learning). Several awards play one after another. Skip goes to the
 * end. With reduced motion, or without WebGL or the artwork, the finished award is shown still.
 * No sound. The host only opens this when no other dialog is open and nothing is slicing.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Box, Share2, SkipForward } from "lucide-react";
import { MascotArt } from "@/studio/learn/mascot";
import { achievementById, designById, designFor, markRevealed, useAwardsRecord, type AchievementId } from "@/studio/learn/awards";
import { useAwardManifest } from "@/studio/learn/award-assets";
import type { AwardViewer } from "@/studio/learn/award-viewer";
import { acquireViewer, releaseViewer } from "./award-viewer-host";
import { Emblem, formatAwardDate } from "./award-dialog";

type Phase = "greet" | "assemble" | "settle" | "done";
const QUARTER = { yaw: -0.38, pitch: 0.29 };
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function AwardReveal({ ids, onOpen, onClose }: { ids: AchievementId[]; onOpen: (id: AchievementId, mode: "inspect" | "share") => void; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const id = ids[index];
  const a = achievementById(id)!;
  const record = useAwardsRecord();
  const manifest = useAwardManifest();
  const art = manifest?.designs[designFor(a, record)] ?? null;
  const design = designById(designFor(a, record))!;
  const [viewer, setViewer] = useState<AwardViewer | null | undefined>(() => (still() ? null : undefined));
  const [phase, setPhase] = useState<Phase>(still() ? "done" : "greet");
  const [ready, setReady] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  // Seen as soon as it is shown: never replayed, even if the page closes mid-reveal.
  useEffect(() => { markRevealed([id]); }, [id]);
  useEffect(() => {
    let live = true, got = false;
    if (still()) return;
    acquireViewer().then((v) => { if (!live) { if (v) releaseViewer(); return; } got = !!v; setViewer(v); });
    return () => { live = false; if (got) releaseViewer(); };
  }, []);
  useEffect(() => {
    if (!viewer || !art) return;
    let on = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new award loads its own model
    setReady(false);
    viewer.load(art.model).then((ok) => { if (on && ok) setReady(true); }).catch(() => { if (on) setViewer(null); });
    return () => { on = false; };
  }, [viewer, art]);
  useEffect(() => { box.current?.focus(); }, [index]);

  const render = useCallback((time: number, settle: number) => {
    const el = stage.current;
    if (!viewer || !el || !art) return;
    const c = viewer.renderer.domElement;
    if (c.parentElement !== el) el.prepend(c);
    viewer.setFinish(viewer.setReveal(a.reveal.kind, time));
    if (time >= 1) { viewer.setAssembly(0, false); viewer.setFinish(true); }
    const r = Math.min(devicePixelRatio || 1, 1.75);
    const swing = 0.15 * Math.sin(Math.PI * time) + 0.5 * (1 - settle);
    viewer.render(el.clientWidth * r, el.clientHeight * r, art.camera.orthographicScale + 0.55 * Math.sin(Math.PI * time), { yaw: QUARTER.yaw - swing, pitch: QUARTER.pitch }, "Studio", 0.4 * (1 - settle));
  }, [viewer, art, a]);

  // The sequence: greet (the guide) → assemble (authored reveal) → settle (ease into three-quarter) → done.
  useEffect(() => {
    if (phase === "greet") { const t = setTimeout(() => setPhase("assemble"), 1100); return () => clearTimeout(t); }
    if (phase === "done") { if (ready) render(1, 1); return; }
    if (!ready) {
      if (viewer === null || (manifest !== undefined && !art)) { const t = setTimeout(() => setPhase("done"), 900); return () => clearTimeout(t); }
      return;
    }
    const start = performance.now();
    const length = phase === "assemble" ? a.reveal.duration : 700;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / length);
      if (phase === "assemble") render(t, 0); else render(1, 1 - (1 - t) ** 3);
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else setPhase(phase === "assemble" ? "settle" : "done");
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [phase, ready, viewer, art, manifest, a, render]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); viewer?.renderer.domElement.remove(); }, [viewer]);

  const next = () => {
    if (index + 1 < ids.length) { setIndex(index + 1); setPhase(still() ? "done" : "greet"); }
    else onClose();
  };
  const earned = record.earned[id];
  const showModel = !!viewer && !!art && phase !== "greet";
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[rgba(20,14,12,.72)] p-3" data-testid="award-reveal" data-award={id} data-phase={phase}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="award-reveal-title" className="relative w-full max-w-lg overflow-hidden rounded-3xl bg-[var(--surface)] text-ink shadow-2xl outline-none"
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        {phase !== "done" && (
          <button type="button" onClick={() => { cancelAnimationFrame(frame.current); setPhase("done"); }} className="absolute top-3 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-semibold text-muted hover:text-ink" data-testid="award-reveal-skip">
            Skip <SkipForward size={12} aria-hidden />
          </button>
        )}
        {ids.length > 1 && <p className="absolute top-3 left-4 z-10 font-mono text-[11px] text-muted">{index + 1} of {ids.length}</p>}
        <div className="relative aspect-square w-full bg-[radial-gradient(circle_at_50%_45%,#fbfaf5,#dedcd3)]">
          <div ref={stage} className="absolute inset-0" aria-hidden />
          {phase === "greet" && (
            <div className="lw-pop absolute inset-0 flex flex-col items-center justify-center gap-2">
              <MascotArt state="celebrating" size="full" outfit="playful" animation="talk" after="pose" talkMs={1000} height={220} eager />
              <p className="lw-display text-[22px] text-[var(--lw-plum)]">You earned an award!</p>
            </div>
          )}
          {!showModel && phase !== "greet" && (art
            // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
            ? <img src={art.views.quarter} alt="" className="absolute inset-0 h-full w-full object-contain p-6" data-testid="award-reveal-static" />
            : <Emblem serial={a.serial} title="" />)}
          {(phase === "settle" || phase === "done") && <p className="absolute inset-x-0 bottom-3 text-center font-mono text-[11px] tracking-wider text-[#4d5554] uppercase">{a.reveal.caption}</p>}
        </div>
        <div className="space-y-3 p-5" aria-live="polite">
          {phase === "done" ? (
            <>
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[11.5px] tracking-wider text-muted">{a.serial}-{design.variant} · {earned ? `EARNED ${formatAwardDate(earned.at).toUpperCase()}` : ""}</p>
                  <h2 id="award-reveal-title" className="lw-display text-[26px] leading-tight">{a.title}</h2>
                </div>
                <MascotArt state={a.mascot.state} size="full" outfit={a.mascot.outfit} height={84} />
              </div>
              <p className="text-[14px] text-ink-2">{a.description}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { onOpen(id, "share"); }} className="lw-press inline-flex items-center gap-1.5 rounded-xl bg-[var(--lw-orange)] px-3 py-2 text-[13.5px] font-bold text-[var(--lw-plum)]" data-testid="award-reveal-share"><Share2 size={15} aria-hidden />Share</button>
                <button type="button" onClick={() => { onOpen(id, "inspect"); }} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] px-3 py-2 text-[13.5px] font-semibold hover:bg-[var(--surface-2)]" data-testid="award-reveal-view"><Box size={15} aria-hidden />View award</button>
                <button type="button" onClick={next} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[13.5px] font-semibold text-ink-2 hover:text-ink" data-testid="award-reveal-continue">{index + 1 < ids.length ? "Next award" : "Continue learning"} <ArrowRight size={15} aria-hidden /></button>
              </div>
            </>
          ) : (
            <p id="award-reveal-title" className="lw-display text-[20px]">{phase === "greet" ? "Something new for your cabinet…" : `${a.title}`}</p>
          )}
        </div>
      </div>
    </div>
  );
}

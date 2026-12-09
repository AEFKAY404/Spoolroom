"use client";

/**
 * The unlock, shown once per earned award: the screen goes black, the award arrives with the
 * package's reveal (a turn into its three-quarter angle with a light sweeping across the metal),
 * then its title, a short message and two choices: Share, or Continue learning. Several awards
 * play one after another in the same sequence. The guide, if it's on, congratulates beside the
 * text; the award stays the focus. No sound, no confetti. Reduced motion shows the finished
 * award still. The host only opens this when no other dialog is open and nothing is slicing.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Share as ShareIcon } from "lucide-react";
import { MascotArt } from "@/studio/learn/mascot";
import { achievementById, earnedLine, markRevealed, type AchievementId } from "@/studio/learn/awards";
import { useAwardManifest } from "@/studio/learn/award-assets";
import { REVEAL_MS, revealAt, type AwardViewer } from "@/studio/learn/award-viewer";
import { acquireViewer, releaseViewer } from "./award-viewer-host";
import { Emblem } from "./award-dialog";

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function AwardReveal({ ids, onShare, onClose }: { ids: AchievementId[]; onShare: (id: AchievementId) => void; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const id = ids[index];
  const a = achievementById(id)!;
  const manifest = useAwardManifest();
  const art = manifest?.awards[id] ?? null;
  const [viewer, setViewer] = useState<AwardViewer | null | undefined>(() => (still() ? null : undefined));
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState(still());
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef(0);

  // Seen as soon as it is shown: never replayed, even if the page closes mid-reveal.
  useEffect(() => { markRevealed([id]); }, [id]);
  useEffect(() => {
    if (still()) return;
    let live = true, got = false;
    acquireViewer().then((v) => { if (!live) { if (v) releaseViewer(); return; } got = !!v; setViewer(v); });
    return () => { live = false; if (got) releaseViewer(); };
  }, []);
  useEffect(() => {
    if (!viewer || !art) return;
    let on = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new award loads its own model
    setReady(false);
    viewer.load(art.model).then((ok) => { if (on && ok) { viewer.setFinish(true); setReady(true); } }).catch(() => { if (on) setViewer(null); });
    return () => { on = false; };
  }, [viewer, art]);
  useEffect(() => { box.current?.focus(); }, [index]);

  const paint = useCallback((t: number) => {
    const el = stage.current;
    if (!viewer || !el || !art) return;
    const c = viewer.renderer.domElement;
    if (c.parentElement !== el) el.prepend(c);
    const r = revealAt(t);
    el.style.opacity = String(r.opacity);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    viewer.render(el.clientWidth * dpr, el.clientHeight * dpr, art.camera.orthographicScale, { yaw: art.camera.yaw, pitch: art.camera.pitch }, { shift: r.shift, scale: r.scale });
  }, [viewer, art]);

  // The motion, once the model is ready; without a model the still render fades in (CSS) and the text follows.
  useEffect(() => {
    if (done) { if (ready) paint(1); return; }
    if (viewer === null || (manifest !== undefined && !art)) { const t = setTimeout(() => setDone(true), 700); return () => clearTimeout(t); }
    if (!ready) return;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / REVEAL_MS);
      paint(t);
      if (t < 1) frame.current = requestAnimationFrame(tick);
      else setDone(true);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [done, ready, viewer, art, manifest, paint]);
  useEffect(() => () => { cancelAnimationFrame(frame.current); viewer?.renderer.domElement.remove(); }, [viewer]);

  const next = () => {
    if (index + 1 < ids.length) { setIndex(index + 1); setDone(still()); }
    else onClose();
  };
  const showStill = !viewer || !art || !ready;
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="award-reveal-title" data-testid="award-reveal" data-award={id} data-phase={done ? "done" : "reveal"}
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center overflow-y-auto bg-black px-5 py-8 text-white outline-none"
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      onClick={() => { if (!done) { cancelAnimationFrame(frame.current); setDone(true); } }}>
      {ids.length > 1 && <p className="absolute top-4 left-1/2 -translate-x-1/2 text-[13px] text-[#6e6e73]">{index + 1} of {ids.length}</p>}
      <div ref={stage} className="relative aspect-square w-[min(78vw,52vh,460px)]">
        {showStill && art && (
          // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
          <img key={id} src={art.hero.earned} alt="" className="sr-award-arrive absolute inset-0 h-full w-full object-contain" data-testid="award-reveal-static" />
        )}
        {manifest === null && <Emblem size={200} />}
      </div>
      <div className={`mt-4 flex max-w-md flex-col items-center text-center transition-opacity duration-500 ${done ? "opacity-100" : "opacity-0"}`} aria-hidden={!done}>
        <p className="text-[13px] font-medium tracking-[.12em] text-[#a1a1a6] uppercase">Award earned</p>
        <h2 id="award-reveal-title" className="mt-1.5 text-[30px] leading-tight font-semibold tracking-tight">{a.title}</h2>
        <p className="mt-2 text-[15.5px] leading-snug text-[#a1a1a6]">Congratulations. {earnedLine(a)}</p>
        <div className="mt-3 flex items-center gap-2" aria-hidden>
          <MascotArt state={a.mascot.state} size="full" outfit={a.mascot.outfit} height={72} />
        </div>
        <div className="mt-4 flex w-full max-w-xs flex-col gap-2.5">
          <button type="button" onClick={(e) => { e.stopPropagation(); onShare(id); }} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white text-[16px] font-semibold text-black hover:bg-white/90" data-testid="award-reveal-share" tabIndex={done ? 0 : -1}><ShareIcon size={18} aria-hidden />Share</button>
          <button type="button" onClick={(e) => { e.stopPropagation(); next(); }} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white/10 text-[16px] font-semibold text-white hover:bg-white/15" data-testid="award-reveal-continue" tabIndex={done ? 0 : -1}>
            {index + 1 < ids.length ? "Next award" : "Continue learning"} <ArrowRight size={17} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

/**
 * Spoolroom Learn, the world (v2.11.1): a character-led page that invites people to try a lesson.
 * The duck hosts; three illustrated worlds hold the real lessons from the registry; progress,
 * "continue", badges and celebrations come from what this browser has actually completed.
 *
 * Light by design: no Studio code, no slicing engine. Lessons open in Studio with a full page
 * load (Studio needs cross-origin isolation). The guide's artwork loads lazily; without it (the
 * open-source build, or the guide turned off) every section still works and reads well.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Clock, FlaskConical, Monitor, Play, RotateCcw, Sparkles, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { lessonById } from "@/studio/learn/lessons";
import type { Lesson } from "@/studio/learn/lesson-types";
import { MascotArt } from "@/studio/learn/mascot";
import { EDUCATION_STATES, type MascotOutfit, type MascotState } from "@/studio/learn/mascot-manifest";
import { useProgress, type Progress } from "@/studio/learn/progress";
import {
  WORLDS, FEATURED_CHALLENGE, artOf, badges, continueLesson, isDone, isStarted, lessonsOf, nextLesson, primaryLesson, recentLessons, worldOf, worldProgress, type World,
} from "@/studio/learn/journey";

const href = (id: string) => `/slice#learn=${id}`;
const isEdu = (s: MascotState) => (EDUCATION_STATES as readonly string[]).includes(s);
/** Educational activities are Maker art; other covers keep the world's outfit. */
const coverOutfit = (l: Lesson): MascotOutfit => (isEdu(artOf(l).state) ? "maker" : worldOf(l).outfit);
const WORLD_COLOURS: Record<World["id"], { band: string; chip: string; ink: string }> = {
  beginner: { band: "var(--lw-yellow)", chip: "#ffe7a3", ink: "#381716" },
  intermediate: { band: "var(--lw-teal)", chip: "#cfe3dc", ink: "#fff4dc" },
  advanced: { band: "var(--lw-coral)", chip: "#f8d2bd", ink: "#381716" },
};

function Prop({ id, className, style }: { id: string; className?: string; style?: React.CSSProperties }) {
  const [ok, setOk] = useState(true);
  if (!ok) return null;
  // eslint-disable-next-line @next/next/no-img-element -- small versioned SVG from the mascot package
  return <img src={`/mascot/v2/props/${id}.svg`} alt="" aria-hidden className={className} style={style} loading="lazy" onError={() => setOk(false)} />;
}

const TIPS = [
  "Hey, maker! Ready to turn an idea into something real?",
  "Every print starts with a layer. Want to see how they stack up?",
  "Practice models are made to be broken. Your own projects stay safe.",
  "Most prints need less infill than you'd think. Want to test it?",
  "Stuck on a lesson? Pause it, peek at your own Studio, come back.",
];

export function LearnWorld() {
  const p = useProgress();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- progress lives in this browser: render it after hydration
  useEffect(() => setMounted(true), []);
  const progress: Progress = mounted ? p : { v: 1, lessons: {} };
  const [open, setOpen] = useState<Lesson | null>(null);
  const primary = primaryLesson(progress);
  return (
    <div className="learn-world overflow-x-clip" data-testid="learn-world">
      <Hero progress={progress} primary={primary} onOpen={setOpen} />
      <StartBand progress={progress} onOpen={setOpen} />
      <div id="journey" className="scroll-mt-16">
        {WORLDS.map((w) => <WorldSection key={w.id} world={w} progress={progress} onOpen={setOpen} />)}
      </div>
      <Badges progress={progress} />
      <HowItWorks />
      {open && <Postcard lesson={open} progress={progress} onClose={() => setOpen(null)} onOpen={setOpen} />}
      {mounted && <Celebration progress={progress} />}
    </div>
  );
}

// ---- hero --------------------------------------------------------------------------------------

function Hero({ progress, primary, onOpen }: { progress: Progress; primary: { lesson: Lesson; returning: boolean }; onOpen: (l: Lesson) => void }) {
  const [tip, setTip] = useState(0);
  const total = WORLDS.reduce((n, w) => n + worldProgress(progress, w).total, 0);
  const done = WORLDS.reduce((n, w) => n + worldProgress(progress, w).done, 0);
  const cont = continueLesson(progress);
  return (
    <section className="relative" aria-labelledby="learn-title">
      <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 pt-10 pb-14 sm:px-8 md:grid-cols-[1.05fr_1fr] md:pt-16 md:pb-20">
        <div>
          <p className="inline-flex -rotate-1 items-center gap-1.5 rounded-full bg-[var(--lw-teal)] px-3 py-1 text-[12.5px] font-semibold text-[var(--lw-ivory)]"><Sparkles size={13} aria-hidden /> Spoolroom Learn · free, no account</p>
          <h1 id="learn-title" className="lw-display mt-5 text-[44px] leading-[0.98] sm:text-[64px]">
            Little lessons.<br />
            <span className="relative inline-block">Big things<svg aria-hidden viewBox="0 0 300 20" preserveAspectRatio="none" className="absolute -bottom-2 left-0 h-3 w-full text-[var(--lw-orange)]"><path d="M3 14 C 60 3, 120 3, 170 10 S 260 17, 297 6" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" /></svg></span> to make.
          </h1>
          <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-2">
            Learn 3D printing by doing it — in the real Studio, with the real slicing engine, on practice models made to be poked, cut and sliced. Your own plate and projects stay untouched.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <a href={href(primary.lesson.id)} className="lw-press inline-flex h-12 items-center gap-2 rounded-2xl bg-[var(--lw-orange)] px-6 text-[15.5px] font-bold text-[var(--lw-plum)]" data-testid="learn-primary">
              {cont ? "Continue learning" : primary.returning ? "Next lesson" : "Start your adventure"} <ArrowRight size={17} aria-hidden />
            </a>
            <a href="#journey" className="inline-flex h-12 items-center rounded-2xl px-4 text-[14.5px] font-semibold text-ink-2 underline decoration-[var(--lw-dash)] decoration-2 underline-offset-4 hover:text-ink">Explore the map</a>
          </div>
          <p className="mt-3 text-[13px] text-muted" data-testid="learn-primary-note">
            {cont ? <>Pick up “{artOf(cont).hook}” where you left it · {done} of {total} lessons done</> : primary.returning ? <>{done} of {total} lessons done · next up: {artOf(primary.lesson).hook}</> : <>First stop: {primary.lesson.title} · {primary.lesson.minutes} min</>}
          </p>
          <ul className="mt-7 flex flex-wrap gap-2 text-[12.5px] font-medium" aria-label="What Learn is">
            {["Learn by doing", "Real slicing, real results", "No experience needed", "Your own pace", "Free · no account"].map((t, i) => (
              <li key={t} className="rounded-lg border border-[var(--line)] bg-[var(--lw-paper)] px-2.5 py-1 shadow-sm" style={{ transform: `rotate(${[-1.5, 1, -0.5, 1.5, -1][i]}deg)` }}>{t}</li>
            ))}
          </ul>
        </div>
        <HeroScene tip={tip === 0 && cont ? `Welcome back! Ready to finish “${artOf(cont).hook}”?` : TIPS[tip]} onDuck={() => setTip((t) => (t + 1) % TIPS.length)} onFeature={() => { const l = lessonById(FEATURED_CHALLENGE.lessonId); if (l) onOpen(l); }} />
      </div>
    </section>
  );
}

/** The workshop: pegboard, shelf of spools, a build plate the duck stands on, props floating by. */
function HeroScene({ tip, onDuck, onFeature }: { tip: string; onDuck: () => void; onFeature: () => void }) {
  return (
    <div className="relative mx-auto aspect-[10/9] w-full max-w-[520px]" aria-label="The Spoolroom guide in its workshop" role="img">
      <svg viewBox="0 0 500 450" className="absolute inset-0 h-full w-full" aria-hidden>
        <circle cx="270" cy="215" r="190" fill="var(--lw-yellow)" opacity=".9" />
        <rect x="300" y="40" width="170" height="150" rx="18" fill="var(--lw-teal)" />
        {Array.from({ length: 6 }, (_, r) => Array.from({ length: 7 }, (_, c) => <circle key={`${r}-${c}`} cx={318 + c * 22} cy={58 + r * 22} r="3" fill="#163f3b" />))}
        <path d="M330 92 h40 M392 70 v60" stroke="var(--lw-ivory)" strokeWidth="6" strokeLinecap="round" />
        <rect x="415" y="110" width="30" height="46" rx="6" fill="var(--lw-coral)" stroke="var(--lw-plum)" strokeWidth="3" />
        <rect x="300" y="226" width="180" height="10" rx="5" fill="var(--lw-plum)" />
        {[[334, "var(--lw-coral)"], [382, "var(--lw-teal)"], [430, "var(--lw-brass)"]].map(([x, c]) => (
          <g key={x as number}><circle cx={x as number} cy="202" r="24" fill={c as string} stroke="var(--lw-plum)" strokeWidth="3" /><circle cx={x as number} cy="202" r="8" fill="var(--lw-ivory)" stroke="var(--lw-plum)" strokeWidth="3" /></g>
        ))}
        <ellipse cx="260" cy="402" rx="170" ry="30" fill="var(--lw-plum)" opacity=".9" />
        <ellipse cx="260" cy="394" rx="170" ry="30" fill="#2b2f33" />
        {Array.from({ length: 9 }, (_, i) => <line key={i} x1={110 + i * 37} y1="374" x2={100 + i * 40} y2="418" stroke="#4b5257" strokeWidth="1.5" />)}
        <path d="M60 300 q30 -30 60 0 t60 0" fill="none" stroke="var(--lw-orange)" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 12" />
      </svg>
      <Prop id="mini-printer" className="lw-bob lw-sticker absolute top-[52%] left-[2%] w-[19%] rounded-2xl bg-[var(--lw-ivory)] p-1.5" style={{ ["--r" as string]: "-6deg" }} />
      <Prop id="printed-cube" className="lw-bob absolute top-[6%] left-[46%] w-[11%]" style={{ animationDelay: "-2s", ["--r" as string]: "8deg" }} />
      <Prop id="filament-spool" className="lw-bob absolute right-[1%] bottom-[24%] w-[16%]" style={{ animationDelay: "-3.5s", ["--r" as string]: "-4deg" }} />
      <button type="button" onClick={onDuck} className="absolute bottom-[4%] left-[48%] aspect-square h-[74%] -translate-x-1/2 rounded-full focus-visible:outline-3 focus-visible:outline-[var(--lw-orange)]" aria-label="Say hello to the guide" data-testid="learn-hero-duck">
        <MascotArt key={tip} state="greeting" size="full" outfit="playful" animation="talk" after="idle" talkMs={2200} height={330} eager fluid />
      </button>
      <div key={tip} className="lw-pop lw-sticker absolute top-[2%] left-[0%] max-w-[62%] rounded-2xl bg-[var(--lw-ivory)] px-4 py-3 text-[15px] leading-snug font-semibold text-[var(--lw-plum)]" role="status" data-testid="learn-hero-bubble">
        {tip}
        <span aria-hidden className="absolute -bottom-3 left-[62%] size-5 rotate-45 border-r-2 border-b-2 border-[var(--lw-plum)] bg-[var(--lw-ivory)]" />
      </div>
      <button type="button" onClick={onFeature} className="lw-press absolute right-[2%] bottom-[2%] rounded-xl bg-[var(--lw-teal)] px-3 py-2 text-left text-[12px] leading-tight font-semibold text-[var(--lw-ivory)]">
        <FlaskConical size={13} className="mb-0.5" aria-hidden />Today&apos;s challenge
      </button>
    </div>
  );
}

// ---- start band: recommended, continue, featured challenge, recently explored --------------------

function StartBand({ progress, onOpen }: { progress: Progress; onOpen: (l: Lesson) => void }) {
  const cont = continueLesson(progress);
  const next = nextLesson(progress);
  const challenge = lessonById(FEATURED_CHALLENGE.lessonId)!;
  const recent = recentLessons(progress);
  const first = cont ?? next ?? lessonById("studio-tour")!;
  return (
    <section className="mx-auto max-w-6xl px-5 pb-6 sm:px-8" aria-label="Where to start">
      <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
        <button type="button" onClick={() => onOpen(first)} className="lw-stop lw-paper group relative flex items-center gap-4 overflow-hidden rounded-3xl p-5 text-left" data-testid="learn-start-card">
          <span className="lw-tape top-2 left-6" aria-hidden />
          <span className="flex size-28 shrink-0 items-end justify-center rounded-2xl bg-[var(--lw-yellow)]"><MascotArt state={artOf(first).state} size="full" outfit={coverOutfit(first)} height={112} /></span>
          <span className="min-w-0">
            <span className="text-[12px] font-bold tracking-wide text-[var(--lw-coral)] uppercase">{cont ? "Continue where you left off" : progress && Object.keys(progress.lessons).length ? "Up next" : "Start here"}</span>
            <span className="lw-display mt-1 block text-[24px] leading-tight">{artOf(first).hook}</span>
            <span className="mt-1 block text-[13.5px] text-ink-2">{first.objective}</span>
            <span className="mt-2 inline-flex items-center gap-3 text-[12.5px] text-muted"><span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden />{first.minutes} min</span><span>{worldOf(first).title}</span></span>
          </span>
        </button>
        <button type="button" onClick={() => onOpen(challenge)} className="lw-stop relative flex flex-col justify-between overflow-hidden rounded-3xl border-2 border-[var(--lw-plum)] bg-[var(--lw-teal)] p-5 text-left text-[var(--lw-ivory)] shadow-[0_6px_0_var(--lw-plum)]" data-testid="learn-challenge">
          <span className="flex items-center gap-2 text-[12px] font-bold tracking-wide text-[var(--lw-yellow)] uppercase"><FlaskConical size={14} aria-hidden /> Featured challenge</span>
          <span className="lw-display mt-2 block pr-24 text-[23px] leading-tight">{FEATURED_CHALLENGE.question}</span>
          <span className="mt-2 block pr-24 text-[13px] opacity-90">{FEATURED_CHALLENGE.text}</span>
          <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--lw-yellow)]">Try it in the Lab lesson <ArrowRight size={14} aria-hidden /></span>
          <span className="pointer-events-none absolute -right-2 -bottom-3"><MascotArt state="lab-experiment" size="full" outfit="maker" height={150} /></span>
        </button>
      </div>
      {recent.length > 0 && (
        <p className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-muted" data-testid="learn-recent">
          Recently explored:
          {recent.map((l) => <button key={l.id} type="button" onClick={() => onOpen(l)} className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-0.5 text-ink-2 hover:text-ink">{isDone(progress, l.id) ? "✓ " : ""}{artOf(l).hook}</button>)}
        </p>
      )}
    </section>
  );
}

// ---- worlds ------------------------------------------------------------------------------------

function WorldSection({ world, progress, onOpen }: { world: World; progress: Progress; onOpen: (l: Lesson) => void }) {
  const lessons = lessonsOf(world);
  const wp = worldProgress(progress, world);
  const [focus, setFocus] = useState<Lesson | null>(null);
  const c = WORLD_COLOURS[world.id];
  const hostState = focus ? artOf(focus).state : world.host;
  const hostOutfit = focus ? coverOutfit(focus) : world.outfit;
  return (
    <section className="relative py-14" aria-labelledby={`world-${world.id}`} data-testid={`learn-world-${world.id}`}>
      <WorldBackdrop world={world} />
      <div className="relative mx-auto max-w-6xl px-5 sm:px-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="flex items-end gap-4">
            <div className="relative hidden size-[170px] shrink-0 items-end justify-center sm:flex" aria-hidden>
              <span className="absolute inset-x-2 bottom-0 top-8 rounded-[40%] opacity-90" style={{ background: c.band }} />
              <span key={`${hostState}-${hostOutfit}`} className="lw-pop relative -mb-2"><MascotArt state={hostState} size="full" outfit={hostOutfit} height={205} /></span>
            </div>
            <div>
              <p className="text-[12.5px] font-bold tracking-[0.14em] text-[var(--lw-coral)] uppercase">World {world.number}</p>
              <h2 id={`world-${world.id}`} className="lw-display text-[34px] leading-none sm:text-[44px]">{world.title}</h2>
              <p className="mt-2 max-w-xl text-[15px] text-ink-2"><span className="font-semibold text-ink">{world.tagline}.</span> {world.summary}</p>
            </div>
          </div>
          <SpoolMeter done={wp.done} total={wp.total} colour={c.band} label={`${world.title}: ${wp.done} of ${wp.total} lessons done`} />
        </div>
        <Trail lessons={lessons} progress={progress} world={world} onOpen={onOpen} onFocus={setFocus} />
      </div>
    </section>
  );
}

/** Each world's own scenery, drawn with a few shapes (no image requests). */
function WorldBackdrop({ world }: { world: World }) {
  if (world.id === "beginner") return (
    <svg aria-hidden className="absolute inset-0 -z-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 1000 600">
      <path d="M0 470 C 200 400, 380 520, 560 450 S 860 390, 1000 450 V600 H0Z" fill="var(--lw-paper-2)" />
      <path d="M0 520 C 240 470, 420 580, 640 520 S 900 480, 1000 520 V600 H0Z" fill="var(--lw-paper)" opacity=".9" />
    </svg>
  );
  if (world.id === "intermediate") return (
    <div aria-hidden className="absolute inset-0 -z-0" style={{ background: "radial-gradient(color-mix(in srgb, var(--lw-teal) 20%, transparent) 2px, transparent 2.5px) 0 0 / 26px 26px, linear-gradient(var(--surface), var(--bg))" }} />
  );
  return (
    <div aria-hidden className="absolute inset-0 -z-0" style={{ background: "linear-gradient(color-mix(in srgb, var(--lw-coral) 18%, transparent) 1px, transparent 1px) 0 0 / 100% 28px, linear-gradient(90deg, color-mix(in srgb, var(--lw-coral) 18%, transparent) 1px, transparent 1px) 0 0 / 28px 100%, var(--bg)" }} />
  );
}

/** Progress as a spool of filament that fills up (no streaks, no pressure). */
function SpoolMeter({ done, total, colour, label }: { done: number; total: number; colour: string; label: string }) {
  const r = 26, f = total ? done / total : 0;
  return (
    <div className="flex items-center gap-3" role="img" aria-label={label} data-testid="world-progress" data-done={done}>
      <svg viewBox="0 0 64 64" className="size-16" aria-hidden>
        <circle cx="32" cy="32" r={r + 4} fill="var(--lw-paper)" stroke="var(--lw-plum)" strokeWidth="3" />
        <circle cx="32" cy="32" r={r - 6} fill="none" stroke={colour} strokeWidth="12" strokeDasharray={`${2 * Math.PI * (r - 6) * f} 999`} transform="rotate(-90 32 32)" />
        <circle cx="32" cy="32" r="7" fill="var(--lw-ivory)" stroke="var(--lw-plum)" strokeWidth="3" />
      </svg>
      <span className="text-[13px] leading-tight text-ink-2"><b className="lw-display text-[22px] text-ink">{done}</b> / {total}<br />lessons done</span>
    </div>
  );
}

/** Lesson stops, connected by a dashed trail drawn through their centres (any layout, any width). */
function Trail({ lessons, progress, world, onOpen, onFocus }: { lessons: Lesson[]; progress: Progress; world: World; onOpen: (l: Lesson) => void; onFocus: (l: Lesson | null) => void }) {
  const box = useRef<HTMLOListElement>(null);
  const [path, setPath] = useState("");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      const b = el.getBoundingClientRect();
      const pts = [...el.querySelectorAll<HTMLElement>("[data-stop]")].map((s) => { const r = s.getBoundingClientRect(); return [r.left - b.left + r.width / 2, r.top - b.top + 46] as const; });
      if (pts.length < 2) { setPath(""); return; }
      let d = `M${pts[0][0]} ${pts[0][1]}`;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const my = (y0 + y1) / 2;
        d += Math.abs(y1 - y0) < 30 ? ` C${(x0 + x1) / 2} ${y0 - 26}, ${(x0 + x1) / 2} ${y1 - 26}, ${x1} ${y1}` : ` C${x0} ${my}, ${x1} ${my}, ${x1} ${y1}`;
      }
      setPath(d);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lessons.length]);
  return (
    <div className="relative mt-8">
      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {path && <path d={path} className="lw-trail" fill="none" stroke="var(--lw-dash)" strokeWidth="4" strokeLinecap="round" strokeDasharray="2 12" />}
      </svg>
      <ol ref={box} className="relative grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4" data-testid={`learn-path-${world.id}`}>
        {lessons.map((l, i) => (
          <li key={l.id} data-stop className={cn(i % 2 === 1 && "sm:translate-y-6")} style={{ rotate: `${[-1.1, 0.7, -0.4, 1][i % 4]}deg` }}>
            <Stop lesson={l} index={i} progress={progress} onOpen={onOpen} onFocus={onFocus} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function Stop({ lesson, index, progress, onOpen, onFocus }: { lesson: Lesson; index: number; progress: Progress; onOpen: (l: Lesson) => void; onFocus: (l: Lesson | null) => void }) {
  const a = artOf(lesson);
  const done = isDone(progress, lesson.id), started = isStarted(progress, lesson.id);
  const w = worldOf(lesson);
  return (
    <a href={href(lesson.id)} onClick={(e) => { e.preventDefault(); onOpen(lesson); }} onMouseEnter={() => onFocus(lesson)} onMouseLeave={() => onFocus(null)} onFocus={() => onFocus(lesson)} onBlur={() => onFocus(null)}
      className="lw-stop lw-paper relative block h-full rounded-3xl p-3 pt-2" data-testid={`learn-lesson-${lesson.id}`} data-status={done ? "done" : started ? "started" : "new"}>
      <span className="flex items-start justify-between">
        <span className="num flex size-8 items-center justify-center rounded-full border-2 border-[var(--lw-plum)] bg-[var(--lw-ivory)] text-[13px] font-bold text-[var(--lw-plum)]">{index + 1}</span>
        {done ? <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lw-teal)] px-2 py-0.5 text-[11px] font-bold text-[var(--lw-ivory)]"><Check size={11} aria-hidden /> Done</span>
          : started ? <span className="rounded-full bg-[var(--lw-orange)] px-2 py-0.5 text-[11px] font-bold text-[var(--lw-plum)]">In progress</span>
            : <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-[11px] font-semibold text-muted">New</span>}
      </span>
      <span className="relative mx-auto mt-1 flex h-[128px] items-end justify-center">
        <span className="absolute inset-x-2 bottom-0 h-20 rounded-[50%]" style={{ background: WORLD_COLOURS[w.id].chip }} aria-hidden />
        <span className="relative -mb-3"><MascotArt state={a.state} size="full" outfit={coverOutfit(lesson)} height={158} /></span>
        {a.prop && <Prop id={a.prop} className="absolute right-1 bottom-1 w-10 drop-shadow" />}
      </span>
      <span className="lw-display mt-2 block text-[16.5px] leading-snug">{a.hook}</span>
      <span className="mt-0.5 block text-[12px] text-muted">{lesson.title}</span>
      <span className="mt-2 flex items-center gap-2 text-[11.5px] text-muted">
        <span className="inline-flex items-center gap-1"><Clock size={11} aria-hidden />{lesson.minutes} min</span>
        <span aria-label={`Difficulty ${w.difficulty} of 3`}>{"●".repeat(w.difficulty)}<span className="opacity-30">{"●".repeat(3 - w.difficulty)}</span></span>
        {lesson.needs === "slicing" && <span className="inline-flex items-center gap-0.5" title="Slices on the real engine: computer or tablet"><Monitor size={11} aria-hidden /> slices</span>}
      </span>
    </a>
  );
}

// ---- lesson postcard ------------------------------------------------------------------------------

function Postcard({ lesson, progress, onClose, onOpen }: { lesson: Lesson; progress: Progress; onClose: () => void; onOpen: (l: Lesson) => void }) {
  const a = artOf(lesson), w = worldOf(lesson);
  const done = isDone(progress, lesson.id), started = isStarted(progress, lesson.id);
  const [phone, setPhone] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- device capability, known only in the browser
    setPhone(matchMedia("(pointer: coarse) and (max-width: 767px)").matches);
    ref.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  const after = nextLesson(progress, lesson.id);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-3 sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="postcard-title" className="lw-paper lw-pop relative max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-3xl p-5 outline-none sm:p-6" data-testid="learn-postcard">
        <button type="button" onClick={onClose} className="absolute top-3 right-3 rounded-full p-1.5 text-muted hover:bg-[var(--surface-2)] hover:text-ink" aria-label="Close"><X size={18} /></button>
        <div className="grid gap-5 sm:grid-cols-[180px_1fr]">
          <div className="relative flex h-[190px] items-end justify-center rounded-2xl" style={{ background: WORLD_COLOURS[w.id].chip }}>
            <MascotArt state={a.state} size="full" outfit={coverOutfit(lesson)} height={185} />
            {a.prop && <Prop id={a.prop} className="absolute right-2 bottom-2 w-14" />}
          </div>
          <div>
            <p className="text-[12px] font-bold tracking-wide text-[var(--lw-coral)] uppercase">World {w.number} · {w.title}</p>
            <h3 id="postcard-title" className="lw-display mt-1 text-[28px] leading-tight">{a.hook}</h3>
            <p className="mt-0.5 text-[13px] text-muted">{lesson.title}</p>
            <p className="mt-3 text-[14.5px] text-ink-2"><b className="text-ink">You&apos;ll learn:</b> {lesson.objective}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-[12.5px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1"><Clock size={12} aria-hidden /> about {lesson.minutes} min</span>
              <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1">{["", "Beginner", "Intermediate", "Advanced"][w.difficulty]}</span>
              <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1">{lesson.steps.length} step{lesson.steps.length > 1 ? "s" : ""}</span>
              {done && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lw-teal)] px-2.5 py-1 text-[var(--lw-ivory)]"><Check size={12} aria-hidden /> Done</span>}
            </div>
          </div>
        </div>
        <div className="mt-5">
          <p className="text-[13px] font-bold text-ink">What you&apos;ll do</p>
          <ol className="mt-2 space-y-1.5">
            {lesson.steps.map((s, i) => (
              <li key={i} className="flex gap-2 text-[13.5px] text-ink-2"><span className="num mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--lw-yellow)] text-[11px] font-bold text-[var(--lw-plum)]">{i + 1}</span><span><b className="text-ink">{s.title}.</b> {s.text}</span></li>
            ))}
          </ol>
        </div>
        <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-ink-2" data-testid="postcard-requirements">
          {lesson.needs === "slicing"
            ? phone ? "This lesson slices with the real engine, which needs a computer or tablet. You can open it here, but the slicing steps won't run on this phone." : "Runs the real slicing engine in this browser (computer or tablet; it downloads once, about 28 MB)."
            : "Runs in Studio on a practice model. Works on computers and tablets; phones can follow along."}
          {" "}Your own plate, projects and settings stay untouched.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <a href={href(lesson.id)} className="lw-press inline-flex h-11 items-center gap-2 rounded-2xl bg-[var(--lw-orange)] px-5 text-[15px] font-bold text-[var(--lw-plum)]" data-testid="postcard-start">
            {done ? <><RotateCcw size={16} aria-hidden /> Play again</> : started ? <><Play size={16} aria-hidden /> Continue lesson</> : <><Play size={16} aria-hidden /> {phone && lesson.needs === "slicing" ? "Open anyway" : "Start lesson"}</>}
          </a>
          {after && after.id !== lesson.id && <button type="button" onClick={() => onOpen(after)} className="text-[13px] font-semibold text-ink-2 underline decoration-[var(--lw-dash)] underline-offset-4">Or: {artOf(after).hook}</button>}
        </div>
      </div>
    </div>
  );
}

// ---- badges -------------------------------------------------------------------------------------

function Badges({ progress }: { progress: Progress }) {
  const list = useMemo(() => badges(progress), [progress]);
  const got = list.filter((b) => b.earned).length;
  return (
    <section className="mx-auto max-w-6xl px-5 py-14 sm:px-8" aria-labelledby="badges-title" data-testid="learn-badges">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-end gap-3">
          <span className="hidden sm:block" aria-hidden><MascotArt state={got ? "proud" : "curious"} size="full" outfit="premium" height={130} /></span>
          <div>
          <p className="text-[12.5px] font-bold tracking-[0.14em] text-[var(--lw-coral)] uppercase">Your workshop shelf</p>
          <h2 id="badges-title" className="lw-display text-[32px] leading-none sm:text-[40px]">Badges you&apos;ve made</h2>
          </div>
        </div>
        <p className="text-[13px] text-muted">{got} of {list.length} · kept in this browser · mementos of lessons you finished, not certifications</p>
      </div>
      <ul className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {list.map((b) => (
          <li key={b.id} className={cn("relative flex flex-col items-center rounded-3xl p-3 text-center", b.earned ? "lw-paper" : "border-2 border-dashed border-[var(--line)]")} data-testid={`badge-${b.id}`} data-earned={b.earned}>
            <span className={cn("flex size-24 items-end justify-center overflow-hidden rounded-full border-[3px]", b.earned ? "border-[var(--lw-plum)] bg-[var(--lw-yellow)]" : "border-[var(--line)] bg-[var(--surface-2)] opacity-60 grayscale")}>
              <MascotArt state={b.state} size="full" outfit={b.outfit} height={92} />
            </span>
            <span className="lw-display mt-2 text-[14.5px] leading-tight">{b.title}</span>
            <span className="mt-0.5 text-[11.5px] text-muted">{b.earned ? `Earned ${b.date}` : b.id === "first-steps" ? b.text : `${b.got} of ${b.lessons.length} · ${b.text}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="border-t border-[var(--line)]" aria-labelledby="how-title">
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-12 text-[14px] sm:px-8 md:grid-cols-3">
        <h2 id="how-title" className="sr-only">How lessons work</h2>
        {[
          ["Real tools, safe practice", "Each lesson opens Studio with a practice model of its own. Your plate, projects, printers and recipes are never touched."],
          ["Done means done", "A step finishes when you actually do it — rotate, slice, cut — not when you click Next. Pause any time and come back."],
          ["Yours, on this device", "Progress and badges stay in this browser. No account, nothing uploaded. Turn the guide or its animations off in Studio's guidance preferences."],
        ].map(([t, d]) => <div key={t}><p className="lw-display text-[18px]">{t}</p><p className="mt-1 text-ink-2">{d}</p></div>)}
      </div>
    </section>
  );
}

// ---- celebration (back from a lesson) ------------------------------------------------------------

const SEEN = "spoolroom.learn.seen.v1";
function Celebration({ progress }: { progress: Progress }) {
  const [news, setNews] = useState<Lesson[] | null>(null);
  useEffect(() => {
    const done = Object.entries(progress.lessons).filter(([, x]) => x.status === "done").map(([id]) => id);
    let seen: string[] | null = null;
    try { seen = JSON.parse(localStorage.getItem(SEEN) ?? "null"); } catch { /* not remembered */ }
    try { localStorage.setItem(SEEN, JSON.stringify(done)); } catch { /* not remembered */ }
    // The first visit with this version only records; later visits celebrate what's new.
    if (!Array.isArray(seen)) return;
    const fresh = done.filter((id) => !seen!.includes(id)).map(lessonById).filter((l): l is Lesson => !!l);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-off reaction to newly saved progress
    if (fresh.length) setNews(fresh);
  }, [progress]);
  if (!news) return null;
  const last = news[news.length - 1];
  const world = worldOf(last);
  const worldDone = worldProgress(progress, world).share === 1;
  const next = nextLesson(progress, last.id);
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md sm:right-6 sm:left-auto" role="status" data-testid="learn-celebration">
      <div className="lw-paper lw-pop relative flex items-end gap-3 rounded-3xl p-4 pr-10">
        <button type="button" onClick={() => setNews(null)} className="absolute top-2 right-2 rounded-full p-1 text-muted hover:text-ink" aria-label="Close"><X size={16} /></button>
        <MascotArt state="celebrating" size="full" outfit="playful" height={110} />
        <div className="pb-1">
          <p className="lw-display text-[19px] leading-tight">{worldDone ? `You finished ${world.title}!` : news.length > 1 ? `${news.length} lessons done — nice work.` : `“${artOf(last).hook}” — done.`}</p>
          <p className="mt-1 text-[13px] text-ink-2">{worldDone ? "A new badge is on your shelf." : last.recap[0]}</p>
          {next && <a href={href(next.id)} className="mt-2 inline-flex items-center gap-1 text-[13.5px] font-bold text-[var(--accent)]">Next: {artOf(next).hook} <ArrowRight size={14} aria-hidden /></a>}
        </div>
      </div>
    </div>
  );
}

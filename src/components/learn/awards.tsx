"use client";

/**
 * Award pieces used across Learn: thumbnails, the host that plays unlock reveals and opens an
 * award, the Learn page's award band, the lesson postcard's award line and the award collection
 * (/learn/awards). Every award surface is pure black, whatever the site's theme.
 *
 * Light: no three.js here. The inspector, share sheet and reveal load on demand.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { lessonById } from "@/studio/learn/lessons";
import { useProgress, type Progress } from "@/studio/learn/progress";
import {
  ACHIEVEMENTS, AWARD_GROUPS, awardsForLesson, nextAward, pendingReveals, qualification, syncAwards, useAwardsRecord,
  type Achievement, type AchievementId, type AwardsRecord,
} from "@/studio/learn/awards";
import { useAwardManifest } from "@/studio/learn/award-assets";

const AwardDialog = dynamic(() => import("./award-dialog"), { ssr: false });
const AwardReveal = dynamic(() => import("./award-reveal"), { ssr: false });

const OPEN = "spoolroom:award-open";
/** Open an award (or its share sheet) from anywhere on a page that has an <AwardHost />. */
export function openAward(id: AchievementId, mode: "inspect" | "share" = "inspect") {
  window.dispatchEvent(new CustomEvent(OPEN, { detail: { id, mode } }));
}
const lessonHref = (id: string) => `/slice#learn=${id}`;
const ofLessons = (done: number, total: number) => `${done} of ${total} ${total === 1 ? "lesson" : "lessons"}`;
const dateOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(d); };

/** Something modal is open, or the engine is slicing: an unlock waits. */
function busy() {
  return !!document.querySelector('[aria-modal="true"], [data-testid="slice-cancel"], [data-testid="slice-progress"]');
}

/**
 * Keeps awards in step with progress, plays pending unlock reveals when nothing else is in the
 * way, and opens awards. `reveal={false}` opens awards only.
 */
export function AwardHost({ reveal = true }: { reveal?: boolean }) {
  const p = useProgress();
  const record = useAwardsRecord();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState<{ id: AchievementId; mode: "inspect" | "share" } | null>(null);
  const [playing, setPlaying] = useState<AchievementId[] | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- awards live in this browser: after hydration
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { if (mounted) syncAwards(p); }, [mounted, p]);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent).detail);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  const pending = mounted && reveal ? pendingReveals(record) : [];
  const key = pending.join(",");
  useEffect(() => {
    if (!key || playing || open) return;
    const ids = key.split(",") as AchievementId[];
    const t = setInterval(() => { if (!busy()) { clearInterval(t); setPlaying(ids); } }, 600);
    return () => clearInterval(t);
  }, [key, playing, open]);
  return (
    <>
      {playing && <AwardReveal ids={playing} onClose={() => setPlaying(null)} onShare={(id) => { setPlaying(null); setOpen({ id, mode: "share" }); }} />}
      {open && <AwardDialog id={open.id} initialMode={open.mode} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The award's still: its earned or muted (unearned) three-quarter render, or a drawn emblem. */
export function AwardThumb({ a, earned, size = 112, className, fluid }: { a: Achievement; earned: boolean; size?: number; className?: string; fluid?: boolean }) {
  const manifest = useAwardManifest();
  const art = manifest?.awards[a.id];
  const [broken, setBroken] = useState(false);
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={fluid ? { width: `min(${size}px, 40vw)`, aspectRatio: "1 / 1" } : { width: size, height: size }} data-earned={earned}>
      {art && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
        <img src={art.thumbs[earned ? "earned" : "unearned"]} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)} draggable={false} className="h-full w-full object-contain" />
      ) : (
        <svg viewBox="0 0 120 120" className={cn("h-full w-full", earned ? "text-[#d1d1d6]" : "text-[#48484a]")} aria-hidden>
          <polygon points="60,8 97,23 112,60 97,97 60,112 23,97 8,60 23,23" fill="none" stroke="currentColor" strokeWidth="4" />
          <circle cx="60" cy="60" r="30" fill="none" stroke="currentColor" strokeWidth="4" />
        </svg>
      )}
    </span>
  );
}

function useMountedProgress(): { p: Progress; record: AwardsRecord; mounted: boolean } {
  const p = useProgress();
  const record = useAwardsRecord();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- render local progress after hydration
  useEffect(() => setMounted(true), []);
  return mounted ? { p, record, mounted } : { p: { v: 1, lessons: {} }, record: { v: 1, registry: 2, earned: {} }, mounted };
}

/** One award in a grid: the object, its name, and its date or progress. No card around it. */
function Tile({ a, p, record, size = 184, testid }: { a: Achievement; p: Progress; record: AwardsRecord; size?: number; testid?: string }) {
  const e = record.earned[a.id];
  const q = qualification(a, p);
  const total = q.done.length + q.remaining.length;
  return (
    <li className="flex flex-col items-center text-center" data-testid={testid ?? `award-tile-${a.id}`} data-earned={!!e}>
      <button type="button" onClick={() => openAward(a.id)} className="group flex flex-col items-center rounded-3xl p-1 outline-none focus-visible:ring-2 focus-visible:ring-white/50" aria-label={`${a.title}, ${e ? `earned ${dateOf(e.at)}` : ofLessons(q.done.length, total)}`} data-testid={`award-open-${a.id}`}>
        <AwardThumb a={a} earned={!!e} size={size} fluid className="transition-transform duration-300 group-hover:scale-[1.04] motion-reduce:transition-none" />
        <span className="mt-2 max-w-[170px] text-[14.5px] leading-tight font-medium text-[#f5f5f7]">{a.title}</span>
        <span className="mt-0.5 text-[13px] text-[#8e8e93]">{e ? dateOf(e.at) : ofLessons(q.done.length, total)}</span>
        {!e && <span className="mt-1.5 h-[3px] w-20 overflow-hidden rounded-full bg-white/12" aria-hidden><span className="block h-full rounded-full bg-[#f5f5f7]" style={{ width: `${(q.done.length / Math.max(1, total)) * 100}%` }} /></span>}
      </button>
    </li>
  );
}

/** /learn/awards: the collection. */
export function AwardsCabinet() {
  const { p, record, mounted } = useMountedProgress();
  const got = ACHIEVEMENTS.filter((a) => record.earned[a.id]);
  const recent = [...got].sort((x, y) => record.earned[y.id].at.localeCompare(record.earned[x.id].at)).slice(0, 4);
  return (
    <div className="award-surface min-h-dvh bg-black text-white" data-testid="awards-cabinet" data-ready={mounted}>
      <div className="mx-auto max-w-5xl px-5 pt-8 pb-20 sm:px-8">
        <a href="/learn" className="text-[15px] text-[#a1a1a6] hover:text-white">‹ Learn</a>
        <h1 className="mt-4 text-[40px] leading-none font-semibold tracking-tight sm:text-[52px]">Awards</h1>
        <p className="mt-3 text-[15px] text-[#8e8e93]" data-testid="awards-total">{got.length} of {ACHIEVEMENTS.length} earned</p>
        {recent.length > 0 && <Section title="Recently earned" awards={recent} p={p} record={record} prefix="recent" />}
        {AWARD_GROUPS.map((g) => <Section key={g.id} title={g.title} awards={ACHIEVEMENTS.filter((a) => a.group === g.id)} p={p} record={record} />)}
        <p className="mt-16 max-w-2xl text-[13px] leading-relaxed text-[#6e6e73]">
          Awards come from finishing lessons in Studio, never from opening one. They stay in this browser with your lesson progress: no account, nothing uploaded, nothing locked. Resetting your lesson progress also clears your awards.
        </p>
      </div>
      <AwardHost />
    </div>
  );
}

function Section({ title, awards, p, record, prefix }: { title: string; awards: Achievement[]; p: Progress; record: AwardsRecord; prefix?: string }) {
  return (
    <section className="mt-12" aria-label={title}>
      <h2 className="text-[20px] font-semibold tracking-tight text-[#f5f5f7]">{title}</h2>
      <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-9 sm:grid-cols-3 lg:grid-cols-4">
        {awards.map((a) => <Tile key={a.id} a={a} p={p} record={record} testid={prefix ? `${prefix}-${a.id}` : undefined} />)}
      </ul>
    </section>
  );
}

/** The Learn page's award band: a black strip with the next award, recently earned and the way in. */
export function AwardsShelf() {
  const { p, record } = useMountedProgress();
  const got = ACHIEVEMENTS.filter((a) => record.earned[a.id]);
  const recent = [...got].sort((x, y) => record.earned[y.id].at.localeCompare(record.earned[x.id].at)).slice(0, 3);
  const next = nextAward(p, record);
  const masteries = ACHIEVEMENTS.filter((a) => a.group === "mastery");
  return (
    <section className="award-surface bg-black text-white" aria-labelledby="awards-title" data-testid="learn-awards">
      <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium tracking-[.12em] text-[#8e8e93] uppercase">Awards</p>
            <h2 id="awards-title" className="mt-1 text-[32px] leading-none font-semibold tracking-tight sm:text-[40px]">Earn something to keep</h2>
          </div>
          <p className="text-[14px] text-[#8e8e93]" data-testid="learn-awards-count">{got.length} of {ACHIEVEMENTS.length} earned</p>
        </div>
        <div className="mt-10 grid items-center gap-10 md:grid-cols-[1.1fr_1fr]">
          {next ? (
            <div className="flex flex-wrap items-center gap-6" data-testid="learn-next-award" data-award={next.a.id}>
              <button type="button" onClick={() => openAward(next.a.id)} className="rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-white/50" aria-label={`${next.a.title}: see the award`}>
                <AwardThumb a={next.a} earned={false} size={176} />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-[#8e8e93]">Next award</p>
                <p className="mt-0.5 text-[24px] leading-tight font-semibold">{next.a.title}</p>
                <p className="mt-1 text-[14px] text-[#a1a1a6]">{ofLessons(next.done.length, next.done.length + next.remaining.length)} · {next.remaining.length === 1 ? "one to go" : `${next.remaining.length} to go`}</p>
                <ul className="mt-2 space-y-1">
                  {next.remaining.slice(0, 3).map((id) => { const l = lessonById(id); return l ? <li key={id}><a href={lessonHref(id)} className="inline-flex items-center gap-1 text-[14.5px] font-medium text-[#f5f5f7] hover:underline">{l.title} <ArrowRight size={13} aria-hidden /></a></li> : null; })}
                </ul>
              </div>
            </div>
          ) : <p className="text-[22px] font-semibold">Every award is yours. Wonderful work.</p>}
          <div>
            <p className="text-[13px] text-[#8e8e93]">{recent.length ? "Recently earned" : "Path mastery"}</p>
            <ul className="mt-3 flex flex-wrap gap-5">
              {(recent.length ? recent : masteries).map((a) => {
                const q = qualification(a, p);
                return (
                  <li key={a.id}>
                    <button type="button" onClick={() => openAward(a.id)} className="flex w-[104px] flex-col items-center text-center outline-none focus-visible:ring-2 focus-visible:ring-white/50" data-testid={`learn-award-${a.id}`}>
                      <AwardThumb a={a} earned={!!record.earned[a.id]} size={92} />
                      <span className="mt-1 text-[12.5px] leading-tight font-medium text-[#f5f5f7]">{a.title}</span>
                      <span className="text-[11.5px] text-[#8e8e93]">{record.earned[a.id] ? dateOf(record.earned[a.id].at) : `${q.done.length} of ${q.done.length + q.remaining.length}`}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <a href="/learn/awards" className="mt-6 inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-5 text-[15px] font-semibold text-black hover:bg-white/90" data-testid="learn-open-cabinet">See all awards <ArrowRight size={15} aria-hidden /></a>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A small black collectible for the Learn hero: the next award to earn (or the latest one). */
export function HeroCollectible() {
  const { p, record, mounted } = useMountedProgress();
  const next = nextAward(p, record);
  const latest = ACHIEVEMENTS.filter((a) => record.earned[a.id]).sort((x, y) => record.earned[y.id].at.localeCompare(record.earned[x.id].at))[0];
  const a = next?.a ?? latest ?? ACHIEVEMENTS[0];
  if (!mounted) return null;
  const earned = !!record.earned[a.id];
  return (
    <button type="button" onClick={() => openAward(a.id)} className="lw-press absolute top-[30%] right-[0%] flex w-[30%] min-w-[120px] flex-col items-center rounded-2xl bg-black p-2.5 text-center shadow-xl" data-testid="learn-hero-award" data-award={a.id}>
      <AwardThumb a={a} earned={earned} size={92} />
      <span className="mt-0.5 text-[10.5px] font-medium tracking-[.1em] text-[#8e8e93] uppercase">{earned ? "Latest award" : "Next award"}</span>
      <span className="text-[12.5px] leading-tight font-semibold text-white">{a.title}</span>
    </button>
  );
}

/** For the lesson postcard: the award(s) this lesson earns or counts toward. */
export function LessonAwards({ lessonId }: { lessonId: string }) {
  const { p, record, mounted } = useMountedProgress();
  if (!mounted) return null;
  const list = awardsForLesson(lessonId).filter((a) => a.kind !== "curriculum").slice(0, 2);
  if (!list.length) return null;
  return (
    <ul className="award-surface mt-3 flex flex-col gap-2 rounded-2xl bg-black p-3 text-white" data-testid="postcard-awards">
      {list.map((a) => {
        const q = qualification(a, p);
        const e = record.earned[a.id];
        const only = q.remaining.length === 1 && q.remaining[0] === lessonId;
        return (
          <li key={a.id}>
            <button type="button" onClick={() => openAward(a.id)} className="flex w-full items-center gap-3 text-left" data-testid={`postcard-award-${a.id}`}>
              <AwardThumb a={a} earned={!!e} size={52} />
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold">{a.title}</span>
                <span className="block text-[12.5px] text-[#a1a1a6]">
                  {e ? `Earned ${dateOf(e.at)}` : only ? "Finish this lesson to earn it" : `Counts toward it · ${ofLessons(q.done.length, q.done.length + q.remaining.length)}`}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

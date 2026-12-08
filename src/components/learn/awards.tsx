"use client";

/**
 * Award pieces used across Learn: thumbnails, the host that plays unlock reveals and opens the
 * inspector, the Learn page's award section and the award cabinet (/learn/awards).
 *
 * Light: no three.js here. The inspector, card studio and reveal load on demand.
 */
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Box, Share2, Sparkles } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { lessonById } from "@/studio/learn/lessons";
import { useProgress, type Progress } from "@/studio/learn/progress";
import { MascotArt } from "@/studio/learn/mascot";
import {
  ACHIEVEMENTS, designFor, nextAward, pendingReveals, qualification, syncAwards, useAwardsRecord,
  type Achievement, type AchievementId, type AwardsRecord,
} from "@/studio/learn/awards";
import { useAwardManifest } from "@/studio/learn/award-assets";

const AwardDialog = dynamic(() => import("./award-dialog"), { ssr: false });
const AwardReveal = dynamic(() => import("./award-reveal"), { ssr: false });

const OPEN = "spoolroom:award-open";
/** Open an award's inspector (or card studio) from anywhere on a page that has an <AwardHost />. */
export function openAward(id: AchievementId, mode: "inspect" | "share" = "inspect") {
  window.dispatchEvent(new CustomEvent(OPEN, { detail: { id, mode } }));
}
const lessonHref = (id: string) => `/slice#learn=${id}`;
const dateOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(d); };

/** Something modal is open, or the engine is slicing: an unlock waits. */
function busy() {
  return !!document.querySelector('[aria-modal="true"]:not([data-award-ui]), [data-testid="slice-cancel"], [data-testid="slice-progress"]');
}

/**
 * Keeps awards in step with progress, plays pending unlock reveals when nothing else is in the
 * way, and hosts the inspector. `reveal={false}` hosts the inspector only.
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
    <div data-award-ui>
      {playing && <AwardReveal ids={playing} onClose={() => setPlaying(null)} onOpen={(id, mode) => { setPlaying(null); setOpen({ id, mode }); }} />}
      {open && <AwardDialog id={open.id} initialMode={open.mode} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function AwardThumb({ a, record, size = 112, className }: { a: Achievement; record: AwardsRecord; size?: number; className?: string }) {
  const manifest = useAwardManifest();
  const art = manifest?.designs[designFor(a, record)];
  const earned = !!record.earned[a.id];
  const [broken, setBroken] = useState(false);
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }} data-earned={earned}>
      {art && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- versioned local artwork
        <img src={art.thumb} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)} draggable={false}
          className={cn("h-full w-full object-contain transition", !earned && "opacity-70 [filter:grayscale(.92)_contrast(.9)_brightness(1.05)]")} />
      ) : (
        <svg viewBox="0 0 120 120" className={cn("h-full w-full", earned ? "text-[var(--lw-plum)]" : "text-[var(--line)]")} aria-hidden>
          <polygon points="60,8 97,23 112,60 97,97 60,112 23,97 8,60 23,23" fill={earned ? "var(--lw-yellow)" : "none"} stroke="currentColor" strokeWidth="4" />
          <text x="60" y="65" textAnchor="middle" fontSize="13" fontFamily="ui-monospace, monospace" fill="currentColor">{a.serial}</text>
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
  return mounted ? { p, record, mounted } : { p: { v: 1, lessons: {} }, record: { v: 1, registry: 1, earned: {}, design: {} }, mounted };
}

function RemainingList({ ids }: { ids: string[] }) {
  return (
    <ul className="mt-1 space-y-0.5 text-[13px]">
      {ids.map((id) => { const l = lessonById(id); return l ? <li key={id}><a href={lessonHref(id)} className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline">{l.title} <ArrowRight size={12} aria-hidden /></a></li> : null; })}
    </ul>
  );
}

/** The Learn page's award section: totals, the next award and what's left for it, recently earned. */
export function AwardsShelf() {
  const { p, record } = useMountedProgress();
  const got = ACHIEVEMENTS.filter((a) => record.earned[a.id]);
  const recent = [...got].sort((x, y) => record.earned[y.id]!.at.localeCompare(record.earned[x.id]!.at)).slice(0, 3);
  const next = nextAward(p, record);
  return (
    <section className="mx-auto max-w-6xl px-5 py-14 sm:px-8" aria-labelledby="awards-title" data-testid="learn-awards">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12.5px] font-bold tracking-[0.14em] text-[var(--lw-coral)] uppercase">Your award cabinet</p>
          <h2 id="awards-title" className="lw-display text-[32px] leading-none sm:text-[40px]">Awards you&apos;ve earned</h2>
        </div>
        <p className="text-[13px] text-muted" data-testid="learn-awards-count">{got.length} of {ACHIEVEMENTS.length} · earned by finishing lessons, kept in this browser</p>
      </div>
      <div className="mt-7 grid gap-5 md:grid-cols-[1.2fr_1fr]">
        {next ? (
          <div className="lw-paper flex flex-wrap items-center gap-4 rounded-3xl p-5" data-testid="learn-next-award" data-award={next.a.id}>
            <button type="button" onClick={() => openAward(next.a.id)} className="rounded-2xl focus-visible:outline-3 focus-visible:outline-[var(--lw-orange)]" aria-label={`Inspect the ${next.a.title} award`}>
              <AwardThumb a={next.a} record={record} size={120} />
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-bold tracking-wider text-muted uppercase">Next award</p>
              <p className="lw-display text-[22px] leading-tight">{next.a.title}</p>
              <p className="mt-1 text-[13px] text-ink-2">{next.done.length} of {next.done.length + next.remaining.length} lessons done · {next.remaining.length === 1 ? "one lesson to go:" : `${next.remaining.length} lessons to go:`}</p>
              <RemainingList ids={next.remaining.slice(0, 4)} />
              {next.remaining.length > 4 && <p className="text-[12px] text-muted">and {next.remaining.length - 4} more</p>}
            </div>
          </div>
        ) : (
          <div className="lw-paper flex items-center gap-4 rounded-3xl p-5"><MascotArt state="proud" size="full" outfit="playful" height={110} /><p className="lw-display text-[20px]">Every award is in your cabinet. Wonderful work.</p></div>
        )}
        <div className="rounded-3xl border-2 border-dashed border-[var(--line)] p-5">
          <p className="text-[12px] font-bold tracking-wider text-muted uppercase">Recently earned</p>
          {recent.length ? (
            <ul className="mt-2 flex flex-wrap gap-3">
              {recent.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => openAward(a.id)} className="flex flex-col items-center rounded-2xl p-1 text-center hover:bg-[var(--surface-2)]" data-testid={`learn-recent-award-${a.id}`}>
                    <AwardThumb a={a} record={record} size={84} />
                    <span className="mt-1 text-[12.5px] font-semibold">{a.title}</span>
                    <span className="text-[11px] text-muted">{dateOf(record.earned[a.id]!.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-[13.5px] text-ink-2">Nothing yet — your first award comes with <a className="font-semibold text-[var(--accent)] hover:underline" href={lessonHref("first-slice")}>Your first slice</a>.</p>}
          <a href="/learn/awards" className="lw-press mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[var(--lw-teal)] px-3 py-2 text-[13.5px] font-bold text-[var(--lw-ivory)]" data-testid="learn-open-cabinet">Open the award cabinet <ArrowRight size={14} aria-hidden /></a>
        </div>
      </div>
    </section>
  );
}

/** A compact collectible for the Learn hero: the next award (or the latest one earned). */
export function HeroCollectible() {
  const { p, record, mounted } = useMountedProgress();
  const next = nextAward(p, record);
  const latest = [...ACHIEVEMENTS].filter((a) => record.earned[a.id]).sort((x, y) => record.earned[y.id]!.at.localeCompare(record.earned[x.id]!.at))[0];
  const a = next?.a ?? latest ?? ACHIEVEMENTS[0];
  if (!mounted) return null;
  return (
    <button type="button" onClick={() => openAward(a.id)} className="lw-press lw-sticker absolute top-[30%] right-[0%] flex w-[30%] min-w-[118px] flex-col items-center rounded-2xl bg-[var(--lw-ivory)] p-2 text-center" data-testid="learn-hero-award" data-award={a.id}>
      <AwardThumb a={a} record={record} size={88} />
      <span className="text-[10.5px] font-bold tracking-wider text-[var(--lw-coral)] uppercase">{record.earned[a.id] ? "Latest award" : "Next award"}</span>
      <span className="text-[12.5px] leading-tight font-semibold text-[var(--lw-plum)]">{a.title}</span>
    </button>
  );
}

/** /learn/awards: the cabinet. */
export function AwardsCabinet() {
  const { p, record, mounted } = useMountedProgress();
  const lessonAwards = ACHIEVEMENTS.filter((a) => a.kind === "lesson");
  const pathAwards = ACHIEVEMENTS.filter((a) => a.kind === "path");
  const got = ACHIEVEMENTS.filter((a) => record.earned[a.id]).length;
  const recent = useMemo(() => ACHIEVEMENTS.filter((a) => record.earned[a.id]).sort((x, y) => record.earned[y.id]!.at.localeCompare(record.earned[x.id]!.at)).slice(0, 3), [record]);
  return (
    <div className="learn-world" data-testid="awards-cabinet" data-ready={mounted}>
      <section className="mx-auto max-w-6xl px-5 pt-10 pb-6 sm:px-8 md:pt-14">
        <a href="/learn" className="text-[13px] font-semibold text-muted hover:text-ink">← Spoolroom Learn</a>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="lw-display text-[40px] leading-none sm:text-[54px]">The award cabinet</h1>
            <p className="mt-3 max-w-xl text-[15.5px] text-ink-2">Six machined collectibles, each earned by finishing real lessons in Studio — never by opening one. Turn them over, look closely, and make a card to share.</p>
          </div>
          <div className="min-w-[220px]" data-testid="awards-total">
            <p className="text-[13px] font-semibold">{got} of {ACHIEVEMENTS.length} earned</p>
            <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)]" role="progressbar" aria-valuemin={0} aria-valuemax={ACHIEVEMENTS.length} aria-valuenow={got} aria-label="Awards earned">
              <div className="h-full rounded-full bg-[var(--lw-orange)]" style={{ width: `${(got / ACHIEVEMENTS.length) * 100}%` }} />
            </div>
          </div>
        </div>
        {recent.length > 0 && (
          <p className="mt-5 flex flex-wrap items-center gap-2 text-[13.5px]" data-testid="awards-recent">
            <Sparkles size={14} className="text-[var(--lw-orange)]" aria-hidden /><span className="font-semibold">Recently earned:</span>
            {recent.map((a, i) => <span key={a.id}>{i ? "· " : ""}{a.title} <span className="text-muted">({dateOf(record.earned[a.id]!.at)})</span></span>)}
          </p>
        )}
      </section>
      <Shelf title="Lesson awards" text="Earned by finishing particular lessons." awards={lessonAwards} p={p} record={record} />
      <Shelf title="Path mastery" text="Earned by finishing every lesson in a path. Once earned, it stays — even when new lessons join the path later." awards={pathAwards} p={p} record={record} />
      <section className="mx-auto max-w-6xl px-5 pb-16 text-[13px] text-muted sm:px-8">
        <p>Awards are kept in this browser with your lesson progress: no account, nothing uploaded, no streaks or deadlines, and every lesson stays open. Resetting your lesson progress also clears your awards, because they only come from finished lessons. Cards are drawn on this device.</p>
      </section>
      <AwardHost />
    </div>
  );
}

function Shelf({ title, text, awards, p, record }: { title: string; text: string; awards: Achievement[]; p: Progress; record: AwardsRecord }) {
  return (
    <section className="mx-auto max-w-6xl px-5 py-6 sm:px-8" aria-label={title}>
      <h2 className="lw-display text-[26px]">{title}</h2>
      <p className="text-[13.5px] text-muted">{text}</p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {awards.map((a) => <CabinetTile key={a.id} a={a} p={p} record={record} />)}
      </ul>
    </section>
  );
}

function CabinetTile({ a, p, record }: { a: Achievement; p: Progress; record: AwardsRecord }) {
  const earned = record.earned[a.id];
  const q = qualification(a, p);
  return (
    <li className={cn("relative flex flex-col rounded-3xl p-4", earned ? "lw-paper" : "border-2 border-dashed border-[var(--line)] bg-[var(--surface)]")} data-testid={`award-tile-${a.id}`} data-earned={!!earned}>
      <div className="flex items-center justify-center rounded-2xl bg-[radial-gradient(circle_at_50%_45%,#fbfaf5,#e4e2da)] py-3">
        <button type="button" onClick={() => openAward(a.id)} aria-label={`Inspect ${a.title}`} className="rounded-xl focus-visible:outline-3 focus-visible:outline-[var(--lw-orange)]">
          <AwardThumb a={a} record={record} size={168} />
        </button>
      </div>
      <p className="mt-3 font-mono text-[11px] tracking-wider text-muted">{a.serial} · {a.kind === "path" ? "PATH MASTERY" : "LESSON AWARD"}</p>
      <h3 className="lw-display text-[21px] leading-tight">{a.title}</h3>
      <p className={cn("mt-1 text-[12.5px] font-semibold", earned ? "text-[var(--lw-teal)]" : "text-muted")}>{earned ? `Earned ${dateOf(earned.at)}` : `${q.done.length} of ${q.done.length + q.remaining.length} lessons done`}</p>
      <p className="mt-1.5 text-[13px] text-ink-2">{earned ? a.description : <><span className="font-semibold text-ink">How to earn it:</span> {a.criteria}</>}</p>
      {!earned && <RemainingList ids={q.remaining.slice(0, 3)} />}
      <div className="mt-auto flex gap-2 pt-3">
        <button type="button" onClick={() => openAward(a.id)} className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-2.5 py-1.5 text-[12.5px] font-semibold hover:bg-[var(--surface-2)]" data-testid={`award-inspect-${a.id}`}><Box size={13} aria-hidden />Inspect</button>
        {earned && <button type="button" onClick={() => openAward(a.id, "share")} className="inline-flex items-center gap-1 rounded-xl border border-[var(--line)] px-2.5 py-1.5 text-[12.5px] font-semibold hover:bg-[var(--surface-2)]" data-testid={`award-share-${a.id}`}><Share2 size={13} aria-hidden />Share</button>}
      </div>
    </li>
  );
}

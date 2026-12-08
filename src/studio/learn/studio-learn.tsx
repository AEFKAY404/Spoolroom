"use client";

/**
 * Studio with Spoolroom Learn. The person's own Studio stays mounted and untouched; a lesson runs
 * in a second, isolated practice Studio on top of it (its own plate store and engine client,
 * guest capabilities, no project saving, preferences kept in memory — src/lib/local-store.ts).
 * Pausing shows the person's Studio again; ending a lesson discards the practice workspace.
 *
 * The welcome card, guidance preferences, the lesson library and every unsolicited hint go
 * through one guidance policy (guidance.ts). Nothing here can block slicing or hide a safety
 * warning or export confirmation.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Award, BookOpen, CheckCircle2, ChevronLeft, ChevronRight, Circle, GraduationCap, Pause, Play, Search, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { enterPracticeStorage, leavePracticeStorage, pausePracticeStorage, resumePracticeStorage } from "@/lib/local-store";
import { practiceStudio } from "../capabilities";
import { isMac, useCommands, useRegisterCommands, type Command } from "../commands/registry";
import { openCommandPalette } from "../commands/palette";
import { StudioShell } from "../ui/studio-shell";
import { onStudio, type StudioEvent } from "./events";
import { allows, GUIDANCE_MODES, mascotVisible, setGuidance, useGuidance, type GuidanceMode } from "./guidance";
import { LESSONS, LESSON_PATHS, lessonById } from "./lessons";
import type { Lesson } from "./lesson-types";
import { Mascot, MascotArt } from "./mascot";
import { MASCOT, outfitFor } from "./mascot-manifest";
import type { StudioProbe } from "./probe";
import { completeLesson, progress, resetProgress, setLessonStep, startLesson, useProgress } from "./progress";
import { artOf, nextLesson } from "./journey";
import { endLesson, pauseLesson, resumeLesson, startLessonSession, useLearnSession } from "./session";
import { PUBLIC_PRINTERS } from "@/lib/printers/catalog";
import { ExplainHost, presetLab } from "../explain/explain-host";
import type { LabParamId } from "@/lib/lab/lab";
import { Hints } from "./hints";
import { achievementById, syncAwards, type AchievementId } from "./awards";
import { AwardHost, openAward } from "@/components/learn/awards";

type ShellProps = ComponentProps<typeof StudioShell>;
const ENGINE = process.env.NEXT_PUBLIC_SLICING_ENGINE === "available";
const available = (l: Lesson) => (l.needs === "slicing" ? ENGINE : true);

export function StudioWithLearn(props: ShellProps) {
  const session = useLearnSession();
  const prefs = useGuidance();
  const [dialog, setDialog] = useState<null | "prefs" | "library">(null);
  const inLesson = !!session.lesson && !session.paused;
  const mainActive = (props.active ?? true) && !inLesson;

  // A lesson link (/learn → /slice#learn=<id>) opens that lesson once.
  useEffect(() => {
    const m = /^#learn=([a-z0-9-]{1,60})$/.exec(window.location.hash);
    if (m && lessonById(m[1])) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      startLessonSession(m[1], m[1] === "studio-tour");
    }
  }, []);

  const commands: Command[] = useMemo(() => [
    { id: "learn-library", title: "Open Spoolroom Learn", group: "Learn", keywords: "lessons tutorials academy", run: () => setDialog("library") },
    { id: "learn-tour", title: "Take the Studio tour", group: "Learn", keywords: "onboarding tutorial", run: () => startLessonSession("studio-tour", true) },
    { id: "guidance-prefs", title: "Guidance and learning preferences…", group: "Preferences", keywords: "mascot hints tips mode", run: () => setDialog("prefs") },
    ...GUIDANCE_MODES.map((m): Command => ({ id: `guidance-${m.id}`, title: `Guidance: ${m.label}`, group: "Preferences", keywords: "mode help tips", unavailable: prefs.mode === m.id ? "Already in this mode." : null, run: () => setGuidance({ mode: m.id }) })),
    { id: "mascot-toggle", title: prefs.mascot ? `Hide ${MASCOT.name}` : `Show ${MASCOT.name}`, group: "Preferences", keywords: "mascot guide", run: () => setGuidance({ mascot: !prefs.mascot }) },
    ...LESSONS.filter(available).map((l): Command => ({ id: `lesson-${l.id}`, title: `Lesson: ${l.title}`, group: "Learn", keywords: `${l.path} ${l.objective}`, run: () => startLessonSession(l.id, l.id === "studio-tour") })),
  ], [prefs.mode, prefs.mascot]);
  useRegisterCommands("learn", commands, mainActive);

  const learnButton = (<>
    <button type="button" onClick={openCommandPalette} className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-muted hover:bg-surface-2 hover:text-ink" aria-label="Search commands" title="Search every command, setting and lesson (Ctrl/⌘ K)" data-testid="palette-button">
      <Search size={15} /><kbd suppressHydrationWarning className="hidden rounded border border-line px-1 text-[10.5px] min-[1280px]:inline">{isMac() ? "⌘K" : "Ctrl K"}</kbd>
    </button>
    <button type="button" onClick={() => setDialog("library")} className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink" aria-label="Spoolroom Learn" title="Lessons, the Studio tour and guidance preferences" data-testid="learn-button">
      <GraduationCap size={16} /><span className="hidden min-[1280px]:inline">Learn</span>
    </button>
  </>);

  return (
    <>
      <StudioShell {...props} active={mainActive} headerExtra={learnButton} />
      {mainActive && !prefs.welcomed && <Welcome onLibrary={() => setDialog("library")} />}
      <ExplainHost active={mainActive || inLesson} />
      {prefs.welcomed && <Hints active={mainActive} />}
      {dialog === "prefs" && <PrefsDialog onClose={() => setDialog(null)} />}
      {dialog === "library" && <LibraryDialog onClose={() => setDialog(null)} onPrefs={() => setDialog("prefs")} />}
      {session.lesson && <Practice key={session.lesson} lessonId={session.lesson} paused={session.paused} />}
      {session.lesson && session.paused && (
        <div className="fixed bottom-4 left-4 z-[65] flex items-center gap-2 rounded-xl border border-line bg-surface/97 px-3 py-2 text-[12.5px] shadow-[var(--shadow)]" role="status" data-testid="lesson-paused">
          <span className="text-muted">Lesson paused: {lessonById(session.lesson)?.title}</span>
          <button type="button" onClick={resumeLesson} className="inline-flex items-center gap-1 rounded-md bg-ink px-2 py-1 text-[12px] font-medium text-bg" data-testid="lesson-resume"><Play size={12} /> Resume</button>
          <button type="button" onClick={endLesson} className="rounded-md px-2 py-1 text-[12px] text-muted hover:text-ink">End</button>
        </div>
      )}
    </>
  );
}

// ---- first-time welcome: choose a guidance mode -------------------------------------------------
function Welcome({ onLibrary }: { onLibrary: () => void }) {
  const [mode, setMode] = useState<GuidanceMode>("assisted");
  const finish = (tour: boolean) => {
    setGuidance({ mode, welcomed: true });
    if (tour) startLessonSession("studio-tour", true);
  };
  return (
    <Mascot outfit={outfitFor("onboarding")} state="greeting" expression="happy" scale={0.9}
      dialogue={<><p className="pr-4 font-medium">Welcome to Studio.</p><p className="text-muted">I can walk you through things, point out problems now and then, or stay out of the way. How much guidance would you like?</p></>}
      onHide={() => setGuidance({ welcomed: true })}>
      <div className="mt-2 flex flex-col gap-1" role="radiogroup" aria-label="Guidance" data-testid="welcome">
        {GUIDANCE_MODES.map((m) => (
          <label key={m.id} className={cn("flex cursor-pointer gap-2 rounded-lg border px-2 py-1.5", mode === m.id ? "border-accent bg-accent/8" : "border-line")}>
            <input type="radio" name="guidance" checked={mode === m.id} onChange={() => setMode(m.id)} className="mt-0.5" data-testid={`welcome-${m.id}`} />
            <span><span className="font-medium">{m.label}{m.id === "assisted" ? " (recommended)" : ""}</span><span className="block text-[11.5px] text-muted">{m.summary}</span></span>
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ENGINE && <button type="button" onClick={() => finish(true)} className="rounded-lg bg-ink px-2.5 py-1 text-[12px] font-medium text-bg" data-testid="welcome-tour">Take the tour</button>}
        <button type="button" onClick={() => finish(false)} className="rounded-lg border border-line px-2.5 py-1 text-[12px]" data-testid="welcome-done">Start using Studio</button>
        <button type="button" onClick={() => { finish(false); onLibrary(); }} className="px-1 text-[12px] text-muted underline underline-offset-4">Browse lessons</button>
      </div>
      <p className="mt-1.5 text-[11px] text-faint">Change this any time: Learn → Preferences, or Ctrl/⌘ K.</p>
    </Mascot>
  );
}

// ---- preferences ---------------------------------------------------------------------------------
function PrefsDialog({ onClose }: { onClose: () => void }) {
  const prefs = useGuidance();
  const [confirm, setConfirm] = useState(false);
  return (
    <Modal title="Guidance and learning" onClose={onClose} testid="guidance-prefs">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[12px] font-medium text-ink-2">Guidance</legend>
        {GUIDANCE_MODES.map((m) => (
          <label key={m.id} className={cn("flex cursor-pointer gap-2 rounded-lg border px-2.5 py-2 text-[13px]", prefs.mode === m.id ? "border-accent bg-accent/8" : "border-line")}>
            <input type="radio" name="mode" checked={prefs.mode === m.id} onChange={() => setGuidance({ mode: m.id })} className="mt-0.5" data-testid={`mode-${m.id}`} />
            <span><span className="font-medium">{m.label}</span><span className="block text-[12px] text-muted">{m.summary}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="mt-3 flex flex-col gap-1.5 text-[13px]">
        <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.mascot} onChange={(e) => setGuidance({ mascot: e.target.checked })} data-testid="pref-mascot" /> Show {MASCOT.name}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.mascotAnimations} onChange={(e) => setGuidance({ mascotAnimations: e.target.checked })} data-testid="pref-animations" /> Animate {MASCOT.name} (off whenever your system asks for reduced motion)</label>
      </div>
      <div className="mt-3 border-t border-line pt-3 text-[12.5px]">
        <p className="text-muted">Lessons, explanations and the command palette (Ctrl/⌘ K) are always available, in every mode. Guidance never changes what Studio can do, and safety warnings always show.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="rounded-md border border-line px-2 py-1" onClick={() => setGuidance({ dismissed: [] })}>Show dismissed tips again</button>
          {confirm ? <button type="button" className="rounded-md border border-danger/50 px-2 py-1 text-danger" onClick={() => { resetProgress(); setConfirm(false); }} data-testid="progress-reset-confirm">Reset all lesson progress</button>
            : <button type="button" className="rounded-md border border-line px-2 py-1" onClick={() => setConfirm(true)}>Reset lesson progress…</button>}
        </div>
      </div>
    </Modal>
  );
}

// ---- library -------------------------------------------------------------------------------------
export function LessonList({ onStart }: { onStart: (id: string) => void }) {
  const p = useProgress();
  const showGuide = mascotVisible(useGuidance());
  return (
    <div className="flex flex-col gap-4">
      {LESSON_PATHS.map((path) => {
        const list = LESSONS.filter((l) => l.path === path.id && l.id !== "studio-tour");
        const done = list.filter((l) => p.lessons[l.id]?.status === "done").length;
        return (
          <section key={path.id} data-testid={`path-${path.id}`}>
            <div className="mb-1.5 flex items-baseline justify-between"><h3 className="text-[14px] font-semibold">{path.title}</h3><span className="num flex items-center gap-1 text-[11.5px] text-muted">{showGuide && done === list.length && list.length > 0 && <MascotArt state="encouraging" scale={0.4} />}{done} of {list.length}</span></div>
            <p className="mb-2 text-[12px] text-muted">{path.summary}</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {list.map((l) => {
                const st = p.lessons[l.id]?.status;
                const ok = available(l);
                return (
                  <li key={l.id}>
                    <button type="button" disabled={!ok} onClick={() => onStart(l.id)} data-testid={`lesson-${l.id}`}
                      className="flex w-full items-start gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-left hover:bg-surface-2 disabled:opacity-50">
                      {st === "done" ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" aria-label="Completed" /> : <Circle size={15} className={cn("mt-0.5 shrink-0", st ? "text-accent" : "text-faint")} aria-label={st ? "Started" : "Not started"} />}
                      <span className="min-w-0"><span className="block text-[13px] font-medium">{l.title}</span><span className="block text-[11.5px] text-muted">{ok ? `${l.minutes} min · ${l.objective}` : "Needs slicing, which isn't available in this browser."}</span></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function LibraryDialog({ onClose, onPrefs }: { onClose: () => void; onPrefs: () => void }) {
  const start = (id: string) => { onClose(); startLessonSession(id); };
  const showGuide = mascotVisible(useGuidance());
  return (
    <Modal title="Spoolroom Learn" onClose={onClose} testid="learn-library" wide>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px]">
        {showGuide && <MascotArt state="idle" scale={0.6} />}
        {ENGINE && <button type="button" className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-2.5 py-1.5 font-medium text-bg" onClick={() => { onClose(); startLessonSession("studio-tour", true); }} data-testid="learn-tour"><Play size={13} /> Studio tour</button>}
        <button type="button" className="rounded-lg border border-line px-2.5 py-1.5" onClick={onPrefs} data-testid="learn-prefs">Guidance preferences</button>
        <span className="text-muted">Lessons open in a practice workspace: your own plate, projects and settings stay exactly as they are.</span>
      </div>
      <LessonList onStart={start} />
    </Modal>
  );
}

function Modal({ title, onClose, children, testid, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; testid: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-label={title} data-testid={testid} className={cn("max-h-[85vh] w-full overflow-y-auto rounded-xl border border-line bg-surface p-4 shadow-[var(--shadow)] outline-none", wide ? "max-w-3xl" : "max-w-md")}>
        <div className="mb-3 flex items-center gap-2"><BookOpen size={16} className="text-accent" aria-hidden /><h2 className="flex-1 text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-muted hover:text-ink"><X size={15} /></button></div>
        {children}
      </div>
    </div>
  );
}

// ---- the practice workspace and lesson runner -----------------------------------------------------
function Practice({ lessonId, paused }: { lessonId: string; paused: boolean }) {
  const lesson = lessonById(lessonId)!;
  const [probe, setProbe] = useState<StudioProbe | null>(null);
  // Resumes where the person left off (the practice model is fresh; Back revisits earlier steps).
  const [step, setStep] = useState(() => {
    const saved = progress().lessons[lessonId];
    return saved?.status === "started" ? Math.min(saved.step, lesson.steps.length - 1) : 0;
  });
  const [finished, setFinished] = useState(false);
  const [newAwards, setNewAwards] = useState<AchievementId[]>([]);
  /** Completion: the lesson is recorded, then any award it completes (revealed by the award host). */
  const finish = useCallback(() => { setFinished(true); completeLesson(lesson.id); setNewAwards(syncAwards()); }, [lesson.id]);
  const [celebrate, setCelebrate] = useState(false);
  const startRef = useRef<StudioProbe | null>(null);
  const events = useRef<StudioEvent[]>([]);
  const setupDone = useRef(false);

  // Isolated storage while the practice workspace is on screen.
  const [scope] = useState(() => enterPracticeStorage());
  useEffect(() => () => leavePracticeStorage(scope), [scope]);
  useEffect(() => { if (paused) pausePracticeStorage(); else resumePracticeStorage(); }, [paused]);
  useEffect(() => { startLesson(lesson.id); }, [lesson.id]);
  useEffect(() => onStudio((e, ws) => { if (ws === "practice") events.current.push(e); }), []);

  const onProbe = useCallback((p: StudioProbe) => {
    setProbe((prev) => (prev && prev.snap === p.snap && prev.settings === p.settings && prev.generated === p.generated && prev.outdated === p.outdated && prev.mode === p.mode && prev.colorMode === p.colorMode && prev.layerTop === p.layerTop && prev.tool === p.tool && prev.labRows === p.labRows && prev.hasBaseline === p.hasBaseline && prev.printerId === p.printerId ? prev : p));
  }, []);
  // Practice model.
  useEffect(() => {
    if (setupDone.current || !probe?.store) return;
    setupDone.current = true;
    lesson.setup?.(probe.store);
  }, [probe?.store, lesson]);
  // A step starts from the workspace as it is then.
  useEffect(() => {
    // Only once the practice model is on the plate, so nothing counts as "changed" by the setup.
    if (!probe || !setupDone.current || (lesson.setup && probe.snap.meshes.length === 0)) return;
    if (!startRef.current) { startRef.current = probe; events.current = []; }
    // `step`: a new step starts from the workspace at once, not at its next change (which would
    // make that change the baseline — a step comparing with its start could then never finish).
  }, [probe, lesson.setup, step]);
  const cur = lesson.steps[step];
  // Completion: real state and events only.
  useEffect(() => {
    if (!probe || !startRef.current || finished || !cur) return;
    let ok = false;
    try { ok = cur.done({ probe, start: startRef.current, events: events.current }); } catch { ok = false; }
    if (!ok) return;
    const next = step + 1;
    // Advancing is the response to an external state change (the practice workspace's).
    setCelebrate(true);
    const t = setTimeout(() => setCelebrate(false), 1600);
    startRef.current = null;
    if (next >= lesson.steps.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
      finish();
    } else {
      setStep(next);
      setLessonStep(lesson.id, next);
    }
    return () => clearTimeout(t);
  }, [probe, cur, step, finished, lesson, finish]);
  const go = (to: number) => { startRef.current = null; setStep(to); setLessonStep(lesson.id, to); };

  // Point at the control a step is about (highlight only).
  useEffect(() => {
    if (paused || finished || !cur?.target) return;
    const root = document.querySelector('[data-practice="true"]');
    const el = root?.querySelector(`[data-testid="${cur.target}"]`);
    el?.setAttribute("data-learn-target", "true");
    return () => el?.removeAttribute("data-learn-target");
  });

  const tone = lesson.tone === "onboarding" ? "onboarding" : lesson.tone === "technical" ? "technical" : "default";
  return (
    <div className={cn("fixed inset-0 z-[60]", paused && "invisible")} data-practice="true" data-testid="practice" aria-hidden={paused}>
      <StudioShell caps={practiceStudio()} printers={[...PUBLIC_PRINTERS]} spools={[]} defaultSpoolId={null} job={null} from={null} initialMode="prepare" active={!paused} probe={onProbe}
        headerExtra={<span className="rounded-md bg-accent/15 px-2 py-0.5 text-[11.5px] font-medium text-accent" data-testid="practice-badge">Practice: {lesson.title}</span>} />
      {!paused && <AwardHost />}
      {!paused && (
        <Mascot outfit={outfitFor(finished ? "celebration" : tone)} state={finished ? "celebrating" : celebrate ? "encouraging" : cur?.pose ?? "explaining"} expression={finished || celebrate ? "happy" : cur?.expression ?? "neutral"}
          size={celebrate && !finished ? "compact" : "full"} dialogueKey={finished ? "done" : step} talk={!celebrate}
          dialogue={finished ? (
            <div data-testid="lesson-complete">
              <p className="font-medium">Nicely done — {artOf(lesson).hook.replace(/\?$/, "")}.</p>
              <p className="text-[11px] text-faint">{lesson.title} · {lesson.steps.length} of {lesson.steps.length} steps</p>
              <ul className="mt-1 list-disc pl-4 text-muted">{lesson.recap.map((r) => <li key={r}>{r}</li>)}</ul>
              {newAwards.map((id) => (
                <button key={id} type="button" onClick={() => openAward(id)} className="mt-1.5 flex w-full items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-left text-[12px] font-medium" data-testid="lesson-award">
                  <Award size={13} className="shrink-0 text-accent" aria-hidden /> Award earned: {achievementById(id)?.title} <span className="ml-auto text-accent">View</span>
                </button>
              ))}
              {(() => {
                const next = nextLesson(progress(), lesson.id);
                return next ? (
                  <button type="button" onClick={() => startLessonSession(next.id, next.id === "studio-tour")} className="mt-2 inline-flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-[12px] font-medium text-accent-ink" data-testid="lesson-next">
                    Next: {artOf(next).hook} <ChevronRight size={13} />
                  </button>
                ) : <p className="mt-1 text-[11.5px] text-faint">That was the last one you hadn&apos;t done. Every lesson can be replayed.</p>;
              })()}
            </div>
          ) : cur && (
            <div data-testid="lesson-step" data-step={step}>
              <p className="text-[11px] text-faint">{lesson.title} · {step + 1} of {lesson.steps.length}{cur.challenge ? " · Challenge" : ""}</p>
              <div className="my-1 flex gap-1" aria-hidden data-testid="lesson-progress">
                {lesson.steps.map((_, i) => <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < step ? "bg-ok" : i === step ? "bg-accent" : "bg-line")} />)}
              </div>
              {step === 0 && <p className="text-[11.5px] text-ink-2"><span className="font-medium">Goal:</span> {lesson.objective}</p>}
              <p className="font-medium">{cur.title}</p>
              <p className="text-muted">{cur.text}</p>
              {cur.labPreset && <LabSetup param={cur.labPreset} />}
            </div>
          )}>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
            {!finished && step > 0 && <button type="button" onClick={() => go(step - 1)} className="inline-flex items-center rounded-md px-1.5 py-1 text-muted hover:text-ink" data-testid="lesson-back"><ChevronLeft size={13} /> Back</button>}
            {!finished && cur?.skippable && <button type="button" onClick={() => (step + 1 >= lesson.steps.length ? finish() : go(step + 1))} className="rounded-md px-1.5 py-1 text-muted hover:text-ink" data-testid="lesson-skip">Skip step</button>}
            {!finished && <button type="button" onClick={pauseLesson} className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-1" data-testid="lesson-pause"><Pause size={12} /> Pause</button>}
            <button type="button" onClick={endLesson} className={cn("rounded-md px-2 py-1", finished ? "bg-ink font-medium text-bg" : "border border-line")} data-testid="lesson-exit">{finished ? "Back to my Studio" : "Exit lesson"}</button>
          </div>
          {!finished && <p className="mt-1 text-[10.5px] text-faint">Practice workspace — your own Studio is unchanged.</p>}
        </Mascot>
      )}
    </div>
  );
}

/** Guided Lab experiment: opens Lab on the step's parameter. Nothing slices until it is run in Lab. */
function LabSetup({ param }: { param: string }) {
  const lab = useCommands().find((c) => c.id === "lab");
  return (
    <button type="button" disabled={!lab || !!lab.unavailable} onClick={() => { presetLab(param as LabParamId); lab?.run(); }}
      className="mt-1.5 rounded-md border border-line px-2 py-1 text-[12px] font-medium hover:bg-surface-2 disabled:opacity-40" data-testid="lesson-lab">
      Set up this experiment
    </button>
  );
}

/** A Studio-level helper for other parts of Learn (contextual hints). */
export const canHint = allows;

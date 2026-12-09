/**
 * Spoolroom Learn awards: a versioned registry of achievements, each mapped to real lessons, and a
 * small local record of what this browser has earned.
 *
 * - Awards come only from lessons completed by doing them (`completeLesson`). Opening or reading a
 *   lesson never earns anything, and nothing here invents a record.
 * - The earned date is the real completion date of the lesson that finished the requirement.
 * - Once recorded, an award stays: adding lessons to a path later does not take it back. "Reset
 *   progress" clears the lessons and the awards together, because awards only come from them.
 * - Each award is revealed once. Awards that a browser already qualified for before they existed
 *   (lessons finished before the registry version that introduced them) are recorded with their
 *   real dates and without replaying an unlock.
 * - Achievement IDs are stable and independent of the artwork. Registry v2 (v2.12) keeps every
 *   v1 ID and its earned record; the artwork changed, not the achievements.
 *
 * The artwork (models, renders) is described by the runtime manifest /awards/v2/manifest.json,
 * which a build may not include; everything here works without it.
 */
import { useSyncExternalStore } from "react";
import { LESSONS } from "./lessons";
import type { Lesson, LessonPath } from "./lesson-types";
import { completedAt, onProgressReset, progress as readProgress, type Progress } from "./progress";
import type { MascotOutfit, MascotState } from "./mascot-manifest";

export const AWARDS_REGISTRY_VERSION = 2;

export type AwardGroup = "fundamentals" | "preparation" | "technical" | "advanced" | "mastery";
export const AWARD_GROUPS: { id: AwardGroup; title: string }[] = [
  { id: "fundamentals", title: "Printing fundamentals" },
  { id: "preparation", title: "Model preparation" },
  { id: "technical", title: "Technical skills" },
  { id: "advanced", title: "Advanced printing" },
  { id: "mastery", title: "Learning path mastery" },
];

export interface Achievement {
  /** Stable: never renamed, so earned records keep meaning the same thing. */
  id: string;
  title: string;
  /** One short line: what the award stands for. */
  description: string;
  group: AwardGroup;
  kind: "lesson" | "path" | "curriculum";
  /** Lesson awards: every listed lesson. */
  lessons?: string[];
  /** Path awards: every lesson in this path, as the curriculum stands when it is checked. */
  path?: LessonPath;
  /** The registry version that introduced it. */
  since: number;
  mascot: { outfit: MascotOutfit; state: MascotState };
}
export type AchievementId = Achievement["id"];

const lessonAward = (id: string, title: string, description: string, group: AwardGroup, lessons: string[], since: number, mascot: Achievement["mascot"]): Achievement =>
  ({ id, title, description, group, kind: "lesson", lessons, since, mascot });
const playful = (state: MascotState) => ({ outfit: "playful" as const, state });
const maker = (state: MascotState) => ({ outfit: "maker" as const, state });

export const ACHIEVEMENTS: Achievement[] = [
  // Printing fundamentals
  lessonAward("first-layer", "First Layer", "Your first real slice: a model turned into layers and toolpaths on your own device.", "fundamentals", ["first-slice"], 1, playful("proud")),
  lessonAward("into-the-infill", "Into the Infill", "Walls, infill and layer height: the settings that decide strength, time and filament.", "fundamentals", ["walls-infill-layers"], 1, playful("celebrating")),
  lessonAward("support-specialist", "Support Specialist", "Overhangs held up exactly where they need it, with normal and tree supports and painted blockers.", "fundamentals", ["supports-adhesion", "tree-supports", "support-painting"], 1, maker("working")),
  lessonAward("print-inspector", "Print Inspector", "Toolpaths read layer by layer in Preview, and problems caught by Preflight before slicing.", "fundamentals", ["reading-preview", "preflight"], 2, maker("examining-nozzle")),
  // Model preparation
  lessonAward("perfect-alignment", "Perfect Alignment", "Parts oriented for the best print and arranged neatly on the plate.", "preparation", ["auto-orient", "arrange"], 2, maker("build-plate")),
  lessonAward("project-architect", "Project Architect", "A project spread over several build plates, each slicing to its own file.", "preparation", ["plates"], 2, maker("build-plate")),
  lessonAward("cut-above", "Cut Above", "Models cut to fit the bed, with faces that line up again after printing.", "preparation", ["cut-split", "cut-to-fit"], 1, maker("measuring-model")),
  lessonAward("the-connection", "The Connection", "Matching alignment pins and an interlocking joint that hold printed parts together.", "preparation", ["alignment-pins", "interlocking-joint"], 2, maker("measuring-model")),
  lessonAward("shape-shifter", "Shape Shifter", "Models combined into one and holes cut with Boolean union and difference.", "preparation", ["boolean-union", "boolean-hole"], 2, maker("stl-model")),
  lessonAward("make-it-yours", "Make It Yours", "Names and text raised from a surface and cut into it.", "preparation", ["emboss-name", "engrave-text"], 2, playful("proud")),
  lessonAward("finishing-touch", "The Finishing Touch", "Clean, healthy meshes: holes repaired and needless detail simplified before slicing.", "preparation", ["mesh-repair", "simplify-mesh"], 2, maker("mesh-defect")),
  // Technical skills
  lessonAward("precision-maker", "Precision Maker", "A calibration print measured and its result applied to your settings.", "technical", ["calibration"], 2, maker("calibration-test")),
  lessonAward("layer-by-layer", "Layer by Layer", "Fine layers only where the shape needs them, and different settings by height.", "technical", ["variable-layers", "height-ranges"], 2, maker("sliced-model")),
  lessonAward("surface-artist", "Surface Artist", "Seams placed where they won't show, and supports painted on exactly where they belong.", "technical", ["seam", "support-painting"], 2, maker("working")),
  // Advanced printing
  lessonAward("colour-master", "Colour Master", "Colours and materials assigned, painted and purged on a real multi-material slice.", "advanced", ["multi-material"], 1, playful("celebrating")),
  lessonAward("the-experimenter", "The Experimenter", "Settings compared with real slices in Spoolroom Lab instead of guesses.", "advanced", ["lab"], 2, maker("lab-experiment")),
  lessonAward("material-mindful", "Material Mindful", "A change measured against a baseline slice: what it costs in filament and time.", "advanced", ["compare"], 2, maker("filament-budget")),
  // Learning path mastery
  { id: "beginner-mastery", title: "Beginner Mastery", description: "Every lesson in The First Layer: the foundations of 3D printing, from an empty plate to safe G-code.", group: "mastery", kind: "path", path: "beginner", since: 2, mascot: playful("proud") },
  { id: "makers-workshop", title: "The Maker’s Workshop", description: "Every lesson in The Maker’s Workshop: orienting, arranging, cutting, joining, combining and repairing models.", group: "mastery", kind: "path", path: "intermediate", since: 1, mascot: maker("print-success") },
  { id: "advanced-mastery", title: "Advanced Mastery", description: "Every lesson in The Print Laboratory: supports, modifiers, multi-material and real slicing experiments.", group: "mastery", kind: "path", path: "advanced", since: 2, mascot: maker("lab-experiment") },
  { id: "spoolroom-master", title: "Spoolroom Master", description: "Every lesson in Spoolroom Learn, across all three paths.", group: "mastery", kind: "curriculum", since: 2, mascot: playful("celebrating") },
];
export const achievementById = (id: string) => ACHIEVEMENTS.find((a) => a.id === id) ?? null;

/** Future awards, recorded only: no lessons exist for these yet, so no award is shipped. */
export const AWARD_BACKLOG = ["Projects (save, reopen, recipes)", "Modifiers, negative volumes and per-object settings", "Special mascot editions"] as const;

/** The lessons an achievement needs, as the curriculum stands now. */
export function requiredLessons(a: Achievement, lessons: Lesson[] = LESSONS): string[] {
  if (a.kind === "curriculum") return lessons.map((l) => l.id);
  if (a.kind === "path") return lessons.filter((l) => l.path === a.path).map((l) => l.id);
  return (a.lessons ?? []).filter((id) => lessons.some((l) => l.id === id));
}

const PATH_TITLES: Record<LessonPath, string> = { beginner: "The First Layer", intermediate: "The Maker’s Workshop", advanced: "The Print Laboratory" };
const quote = (t: string) => `“${t}”`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** What was actually done to earn it, in one line (shown on the card and the inspector). */
export function earnedLine(a: Achievement, lessons: Lesson[] = LESSONS): string {
  if (a.kind === "curriculum") return "Finished every lesson in Spoolroom Learn.";
  if (a.kind === "path") return `Finished every lesson in ${PATH_TITLES[a.path!]}.`;
  const titles = requiredLessons(a, lessons).map((id) => quote(lessons.find((l) => l.id === id)!.title));
  return `Finished ${titles.length > 1 ? "the lessons " : "the lesson "}${list(titles)}.`;
}
/** How to earn it, in one line. */
export function criteriaLine(a: Achievement, lessons: Lesson[] = LESSONS): string {
  return earnedLine(a, lessons).replace(/^Finished/, "Finish");
}

/** Whether progress meets an achievement now, and the real date it was met (the latest completion among its lessons). */
export function qualification(a: Achievement, p: Progress, lessons: Lesson[] = LESSONS): { met: boolean; done: string[]; remaining: string[]; at: string | null } {
  const need = requiredLessons(a, lessons);
  const done = need.filter((id) => completedAt(p, id));
  const remaining = need.filter((id) => !completedAt(p, id));
  const met = need.length > 0 && remaining.length === 0;
  const at = met ? done.map((id) => completedAt(p, id) as string).sort().slice(-1)[0] ?? null : null;
  return { met, done, remaining, at };
}

/** The awards a lesson counts toward: lesson awards first, then mastery. */
export const awardsForLesson = (lessonId: string, lessons: Lesson[] = LESSONS) =>
  ACHIEVEMENTS.filter((a) => requiredLessons(a, lessons).includes(lessonId)).sort((x, y) => Number(x.kind !== "lesson") - Number(y.kind !== "lesson"));

// ---- the local record ---------------------------------------------------------------------------

export interface EarnedAward { at: string; lessons: string[]; seen: boolean; migrated?: boolean }
export interface AwardsRecord { v: 1; registry: number; earned: Record<string, EarnedAward> }

const KEY = "spoolroom.awards.v1";
const EMPTY: AwardsRecord = { v: 1, registry: AWARDS_REGISTRY_VERSION, earned: {} };

export function cleanAwards(raw: unknown): AwardsRecord | null {
  const r = raw as Partial<AwardsRecord> | null;
  if (!r || r.v !== 1 || typeof r.earned !== "object" || !r.earned) return null;
  const registry = Number.isInteger(r.registry) && (r.registry as number) >= 1 ? (r.registry as number) : 1;
  const out: AwardsRecord = { v: 1, registry, earned: {} };
  for (const a of ACHIEVEMENTS) {
    const e = (r.earned as Record<string, Partial<EarnedAward>>)[a.id];
    if (e && typeof e.at === "string" && e.at) {
      out.earned[a.id] = { at: e.at.slice(0, 40), lessons: Array.isArray(e.lessons) ? e.lessons.filter((x) => typeof x === "string").slice(0, 60) : [], seen: e.seen === true, ...(e.migrated ? { migrated: true } : {}) };
    }
  }
  return out;
}

/**
 * Bring the record up to date with progress (pure). New qualifications are recorded with their
 * real dates. Without a record (first run), or for awards newer than the record's registry
 * version, they are recorded as already seen: lessons finished before an award existed don't
 * replay unlocks. Nothing is ever removed.
 */
export function deriveAwards(prev: AwardsRecord | null, p: Progress, lessons: Lesson[] = LESSONS): { record: AwardsRecord; added: AchievementId[] } {
  const from = prev ? prev.registry : 0;
  const record: AwardsRecord = { v: 1, registry: AWARDS_REGISTRY_VERSION, earned: { ...(prev?.earned ?? {}) } };
  const added: AchievementId[] = [];
  for (const a of ACHIEVEMENTS) {
    if (record.earned[a.id]) continue;
    const q = qualification(a, p, lessons);
    if (!q.met || !q.at) continue;
    const quiet = !prev || a.since > from;
    record.earned[a.id] = { at: q.at, lessons: q.done, seen: quiet, ...(quiet ? { migrated: true } : {}) };
    added.push(a.id);
  }
  return { record, added };
}

let cache: AwardsRecord | null = null;
const listeners = new Set<() => void>();
function stored(): AwardsRecord | null {
  try { return cleanAwards(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return null; }
}
function write(r: AwardsRecord) {
  cache = r;
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* not remembered */ }
  for (const l of listeners) l();
}
function read(): AwardsRecord {
  if (!cache) cache = stored() ?? EMPTY;
  return cache;
}

/** Record any newly met achievements. Returns the ones added now. Safe to call often. */
export function syncAwards(p: Progress = readProgress()): AchievementId[] {
  if (typeof window === "undefined") return [];
  const prev = cache && cache !== EMPTY ? cache : stored();
  const { record, added } = deriveAwards(prev, p);
  if (added.length || !prev || prev.registry !== record.registry) write(record);
  else cache = prev;
  return added;
}
/** Awards earned but not yet revealed, oldest first. */
export const pendingReveals = (r: AwardsRecord = read()): AchievementId[] =>
  ACHIEVEMENTS.filter((a) => r.earned[a.id] && !r.earned[a.id].seen).sort((x, y) => r.earned[x.id].at.localeCompare(r.earned[y.id].at)).map((a) => a.id);
export function markRevealed(ids: AchievementId[]) {
  const r = read();
  const earned = { ...r.earned };
  for (const id of ids) if (earned[id]) earned[id] = { ...earned[id], seen: true };
  write({ ...r, earned });
}
function clearAwards() { write({ ...EMPTY, earned: {} }); }
if (typeof window !== "undefined") onProgressReset(clearAwards);

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const awardsRecord = (): AwardsRecord => (typeof window === "undefined" ? EMPTY : read());
export function useAwardsRecord(): AwardsRecord {
  return useSyncExternalStore(subscribe, awardsRecord, () => EMPTY);
}

/** The next award to aim for: the unearned lesson award with the fewest lessons left (registry order breaks ties); mastery only once none is left. */
export function nextAward(p: Progress, r: AwardsRecord, lessons: Lesson[] = LESSONS) {
  let best: { a: Achievement; remaining: string[]; done: string[] } | null = null;
  const rank = (a: Achievement, q: { remaining: string[] }) => (a.kind === "lesson" ? 0 : 1000) + q.remaining.length;
  for (const a of ACHIEVEMENTS) {
    if (r.earned[a.id]) continue;
    const q = qualification(a, p, lessons);
    if (!best || rank(a, q) < rank(best.a, best)) best = { a, remaining: q.remaining, done: q.done };
  }
  return best;
}

/**
 * Spoolroom Learn awards: a versioned registry of six achievements, each mapped to real lessons,
 * and a small local record of what this browser has earned.
 *
 * - Awards come only from lessons completed by doing them (`completeLesson`). Opening or reading a
 *   lesson never earns anything, and nothing here invents a record.
 * - The earned date is the real completion date of the lesson that finished the requirement.
 * - Once recorded, an award stays: adding lessons to a path later does not take it back. "Reset
 *   progress" clears the lessons and the awards together, because awards only come from them.
 * - Each award is revealed once. Awards that were already qualified before this record existed
 *   (lessons finished before v2.11.2) are recorded without replaying an unlock.
 * - The achievement IDs are stable and independent of the artwork; the chosen design is a display
 *   preference and never changes whether or when an award was earned.
 *
 * The artwork (models, renders) is described by the runtime manifest /awards/v1/manifest.json,
 * which a build may not include; everything here works without it.
 */
import { useSyncExternalStore } from "react";
import { LESSONS } from "./lessons";
import type { LessonPath } from "./lesson-types";
import { completedAt, onProgressReset, progress as readProgress, type Progress } from "./progress";
import type { MascotOutfit, MascotState } from "./mascot-manifest";

export const AWARDS_REGISTRY_VERSION = 1;

export type AchievementId = "first-layer" | "into-the-infill" | "support-specialist" | "cut-above" | "colour-master" | "makers-workshop";
export type RevealKind = "stack" | "open" | "lift" | "cut" | "converge" | "mastery";
export type DirectionId = "monolithic" | "exposed-mechanism" | "industrial-hardware";

export interface AwardDesign { id: string; achievement: AchievementId; variant: "A" | "B" | "C"; direction: DirectionId; concept: string; materials: string }
export interface Achievement {
  id: AchievementId;
  serial: string;
  title: string;
  /** What the award celebrates, shown in the cabinet, inspector and card. */
  description: string;
  /** How to earn it, in one line. */
  criteria: string;
  kind: "lesson" | "path";
  /** Lesson awards: every listed lesson. */
  lessons?: string[];
  /** Path awards: every lesson in this path, as the curriculum stands when it is checked. */
  path?: LessonPath;
  /** Shown on the card under the title. */
  pathLabel: string;
  designs: string[];
  design: string;
  reveal: { kind: RevealKind; duration: number; caption: string };
  shareTheme: ShareTheme;
  mascot: { outfit: MascotOutfit; state: MascotState };
}

export const DIRECTIONS: Record<DirectionId, { code: string; title: string; text: string }> = {
  monolithic: { code: "A", title: "Monolithic", text: "Continuous machined forms, trimmed sections and open volumes." },
  "exposed-mechanism": { code: "B", title: "Exposed Mechanism", text: "Visible pivots, guides and structural joints." },
  "industrial-hardware": { code: "C", title: "Industrial Hardware", text: "Precision housings with recessed hardware." },
};

const d = (id: string, achievement: AchievementId, concept: string, materials: string): AwardDesign => {
  const variant = id.slice(-1).toUpperCase() as AwardDesign["variant"];
  return { id, achievement, variant, direction: variant === "A" ? "monolithic" : variant === "B" ? "exposed-mechanism" : "industrial-hardware", concept, materials };
};
export const DESIGNS: AwardDesign[] = [
  d("s03-001-a", "first-layer", "Strata", "Satin titanium · Aluminium · Safety orange"),
  d("s03-001-b", "first-layer", "Deposition", "Titanium · Black aluminium · Brass"),
  d("s03-001-c", "first-layer", "Gauge", "Machined aluminium · Ceramic · Safety orange"),
  d("s03-002-a", "into-the-infill", "Gyroid", "Satin titanium · Machined aluminium"),
  d("s03-002-b", "into-the-infill", "Truss", "Satin titanium · Polished aluminium · Graphite"),
  d("s03-002-c", "into-the-infill", "Porosity", "Bead-blasted aluminium · Black aluminium"),
  d("s03-003-a", "support-specialist", "Cantilever", "Satin titanium · Polished aluminium · Safety yellow"),
  d("s03-003-b", "support-specialist", "Equalizer", "Titanium · Black aluminium · Brass"),
  d("s03-003-c", "support-specialist", "Lift", "Machined aluminium · Ceramic · Petrol alloy"),
  d("s03-004-a", "cut-above", "Shear", "Satin titanium · Polished aluminium · Brass"),
  d("s03-004-b", "cut-above", "Fixture", "Milled aluminium · Black aluminium · Brass"),
  d("s03-004-c", "cut-above", "Cartridge", "Ceramic · Satin titanium · Graphite"),
  d("s03-005-a", "colour-master", "Braid", "Milled aluminium · Graphite · Petrol alloy"),
  d("s03-005-b", "colour-master", "Junction", "Satin titanium · Petrol alloy · Brass"),
  d("s03-005-c", "colour-master", "Coextrusion", "Milled aluminium · Graphite · Petrol alloy"),
  d("s03-006-a", "makers-workshop", "Torsion", "Satin titanium · Polished aluminium · Ceramic"),
  d("s03-006-b", "makers-workshop", "Kinematic", "Machined titanium · Graphite · Ceramic"),
  d("s03-006-c", "makers-workshop", "Toolhead", "Titanium · White ceramic · Safety orange"),
];
export const designById = (id: string) => DESIGNS.find((x) => x.id === id) ?? null;

/** Card themes: the six Series 03 themes, then the Series 01 themes that are not already among them. */
export const SHARE_THEMES = ["Ivory", "Graphite", "Brushed Metal", "Blueprint", "Macro Detail", "Exploded View", "Midnight", "Chromatic", "Workshop"] as const;
export type ShareTheme = (typeof SHARE_THEMES)[number];

const designs = (n: string) => ["a", "b", "c"].map((v) => `s03-${n}-${v}`);
export const ACHIEVEMENTS: Achievement[] = [
  {
    id: "first-layer", serial: "SR–001", title: "First Layer", kind: "lesson", lessons: ["first-slice"], pathLabel: "Lesson · Your first slice",
    description: "Your first real slice: a model turned into layers and toolpaths on this device.",
    criteria: "Finish the lesson “Your first slice”.",
    designs: designs("001"), design: "s03-001-a", reveal: { kind: "stack", duration: 1350, caption: "Layers registered" }, shareTheme: "Ivory",
    mascot: { outfit: "playful", state: "proud" },
  },
  {
    id: "into-the-infill", serial: "SR–002", title: "Into the Infill", kind: "lesson", lessons: ["walls-infill-layers"], pathLabel: "Lesson · Walls, infill and layer height",
    description: "Walls, infill and layer height: the settings that decide strength, time and filament.",
    criteria: "Finish the lesson “Walls, infill and layer height”.",
    designs: designs("002"), design: "s03-002-a", reveal: { kind: "open", duration: 1420, caption: "Lattice seated" }, shareTheme: "Graphite",
    mascot: { outfit: "playful", state: "celebrating" },
  },
  {
    id: "support-specialist", serial: "SR–003", title: "Support Specialist", kind: "lesson", lessons: ["supports-adhesion", "tree-supports", "support-painting"], pathLabel: "Lessons · Supports, tree supports, support painting",
    description: "Overhangs held up exactly where they need it: normal and tree supports, and painting them by hand.",
    criteria: "Finish the three support lessons: “Supports and adhesion”, “Tree supports” and “Support blockers and painting”.",
    designs: designs("003"), design: "s03-003-b", reveal: { kind: "lift", duration: 1460, caption: "Supports seated" }, shareTheme: "Brushed Metal",
    mascot: { outfit: "maker", state: "working" },
  },
  {
    id: "cut-above", serial: "SR–004", title: "Cut Above", kind: "lesson", lessons: ["cut-split", "cut-to-fit"], pathLabel: "Lessons · Cutting and splitting, cutting to fit",
    description: "Models cut to fit the bed, with faces that line up again after printing.",
    criteria: "Finish the lessons “Cutting and splitting” and “Cutting a model that's too big”.",
    designs: designs("004"), design: "s03-004-b", reveal: { kind: "cut", duration: 1380, caption: "Cut faces aligned" }, shareTheme: "Blueprint",
    mascot: { outfit: "maker", state: "measuring-model" },
  },
  {
    id: "colour-master", serial: "SR–005", title: "Colour Master", kind: "lesson", lessons: ["multi-material"], pathLabel: "Lesson · Multi-material printing",
    description: "Colours and materials assigned, painted and purged on a real multi-material slice.",
    criteria: "Finish the lesson “Multi-material printing”.",
    designs: designs("005"), design: "s03-005-a", reveal: { kind: "converge", duration: 1480, caption: "Material paths joined" }, shareTheme: "Macro Detail",
    mascot: { outfit: "playful", state: "celebrating" },
  },
  {
    id: "makers-workshop", serial: "SR–006", title: "Workshop Mastery", kind: "path", path: "intermediate", pathLabel: "Path · The Maker’s Workshop",
    description: "Every lesson in The Maker’s Workshop: orientation, plates, repair, calibration and the geometry tools.",
    criteria: "Finish every lesson in The Maker’s Workshop.",
    designs: designs("006"), design: "s03-006-b", reveal: { kind: "mastery", duration: 1710, caption: "Assembly complete" }, shareTheme: "Exploded View",
    mascot: { outfit: "maker", state: "print-success" },
  },
];
export const achievementById = (id: string) => ACHIEVEMENTS.find((a) => a.id === id) ?? null;

/** Future awards, recorded only: no artwork or criteria are shipped for these yet. */
export const AWARD_BACKLOG = [
  "Orientation and arrangement", "Connectors", "Booleans", "Text tools", "Calibration", "Spoolroom Lab", "Filament budget",
  "Preflight and G-code inspection", "Projects", "Beginner path mastery", "Advanced path mastery", "Full curriculum", "Mascot editions",
] as const;

/** The lessons an achievement needs, as the curriculum stands now. */
export function requiredLessons(a: Achievement, lessons = LESSONS): string[] {
  if (a.kind === "path") return lessons.filter((l) => l.path === a.path).map((l) => l.id);
  return (a.lessons ?? []).filter((id) => lessons.some((l) => l.id === id));
}

/** Whether progress meets an achievement now, and the real date it was met (the latest completion among its lessons). */
export function qualification(a: Achievement, p: Progress, lessons = LESSONS): { met: boolean; done: string[]; remaining: string[]; at: string | null } {
  const need = requiredLessons(a, lessons);
  const done = need.filter((id) => completedAt(p, id));
  const remaining = need.filter((id) => !completedAt(p, id));
  const met = need.length > 0 && remaining.length === 0;
  const at = met ? done.map((id) => completedAt(p, id) as string).sort().slice(-1)[0] ?? null : null;
  return { met, done, remaining, at };
}

// ---- the local record ---------------------------------------------------------------------------

export interface EarnedAward { at: string; lessons: string[]; seen: boolean; migrated?: boolean }
export interface AwardsRecord { v: 1; registry: number; earned: Partial<Record<AchievementId, EarnedAward>>; design: Partial<Record<AchievementId, string>> }

const KEY = "spoolroom.awards.v1";
const EMPTY: AwardsRecord = { v: 1, registry: AWARDS_REGISTRY_VERSION, earned: {}, design: {} };

export function cleanAwards(raw: unknown): AwardsRecord | null {
  const r = raw as Partial<AwardsRecord> | null;
  if (!r || r.v !== 1 || typeof r.earned !== "object" || !r.earned) return null;
  const out: AwardsRecord = { v: 1, registry: AWARDS_REGISTRY_VERSION, earned: {}, design: {} };
  for (const a of ACHIEVEMENTS) {
    const e = (r.earned as Record<string, Partial<EarnedAward>>)[a.id];
    if (e && typeof e.at === "string" && e.at) {
      out.earned[a.id] = { at: e.at.slice(0, 40), lessons: Array.isArray(e.lessons) ? e.lessons.filter((x) => typeof x === "string").slice(0, 60) : [], seen: e.seen === true, ...(e.migrated ? { migrated: true } : {}) };
    }
    const pick = (r.design as Record<string, unknown> | undefined)?.[a.id];
    if (typeof pick === "string" && a.designs.includes(pick)) out.design[a.id] = pick;
  }
  return out;
}

/**
 * Bring the record up to date with progress (pure). New qualifications are recorded with their
 * real dates. With no previous record (first run after the update), they are recorded as already
 * seen, so lessons finished before awards existed do not replay unlocks. Nothing is ever removed.
 */
export function deriveAwards(prev: AwardsRecord | null, p: Progress, lessons = LESSONS): { record: AwardsRecord; added: AchievementId[] } {
  const migrating = prev === null;
  const record: AwardsRecord = { ...(prev ?? EMPTY), earned: { ...(prev?.earned ?? {}) }, design: { ...(prev?.design ?? {}) } };
  const added: AchievementId[] = [];
  for (const a of ACHIEVEMENTS) {
    if (record.earned[a.id]) continue;
    const q = qualification(a, p, lessons);
    if (!q.met || !q.at) continue;
    record.earned[a.id] = { at: q.at, lessons: q.done, seen: migrating, ...(migrating ? { migrated: true } : {}) };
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
  if (added.length || !prev) write(record);
  else cache = prev;
  return added;
}
/** Awards earned but not yet revealed, oldest first. */
export const pendingReveals = (r: AwardsRecord = read()): AchievementId[] =>
  ACHIEVEMENTS.filter((a) => r.earned[a.id] && !r.earned[a.id]!.seen).sort((x, y) => r.earned[x.id]!.at.localeCompare(r.earned[y.id]!.at)).map((a) => a.id);
export function markRevealed(ids: AchievementId[]) {
  const r = read();
  const earned = { ...r.earned };
  for (const id of ids) if (earned[id]) earned[id] = { ...earned[id]!, seen: true };
  write({ ...r, earned });
}
export function setDesign(id: AchievementId, design: string) {
  const a = achievementById(id);
  if (!a || !a.designs.includes(design)) return;
  const r = read();
  write({ ...r, design: { ...r.design, [id]: design } });
}
export const designFor = (a: Achievement, r: AwardsRecord = read()) => r.design[a.id] ?? a.design;
function clearAwards() { write({ ...EMPTY, earned: {}, design: read().design }); }
if (typeof window !== "undefined") onProgressReset(clearAwards);

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const awardsRecord = (): AwardsRecord => (typeof window === "undefined" ? EMPTY : read());
export function useAwardsRecord(): AwardsRecord {
  return useSyncExternalStore(subscribe, awardsRecord, () => EMPTY);
}

/** The next award to aim for: the unearned one with the fewest lessons left (registry order breaks ties). */
export function nextAward(p: Progress, r: AwardsRecord, lessons = LESSONS) {
  let best: { a: Achievement; remaining: string[]; done: string[] } | null = null;
  for (const a of ACHIEVEMENTS) {
    if (r.earned[a.id]) continue;
    const q = qualification(a, p, lessons);
    if (!best || q.remaining.length < best.remaining.length) best = { a, remaining: q.remaining, done: q.done };
  }
  return best;
}

/**
 * Spoolroom Learn as a journey (v2.11.1): the three paths presented as worlds, each lesson with a
 * cover (a mascot pose or an educational activity), a curiosity hook and what it asks of the
 * device. Everything here describes lessons that exist in the registry (lessons.ts); nothing is
 * invented, and nothing is locked — any lesson can be started at any time.
 *
 * Badges are derived from the saved progress only (lessons actually completed in this browser),
 * so they always describe something the person did. They are workshop mementos, not certificates.
 */
import { LESSONS, LESSON_PATHS, lessonById } from "./lessons";
import type { Lesson, LessonPath } from "./lesson-types";
import type { MascotOutfit, MascotState } from "./mascot-manifest";
import type { Progress } from "./progress";

export interface World {
  id: LessonPath;
  number: 1 | 2 | 3;
  title: string;
  tagline: string;
  summary: string;
  outfit: MascotOutfit;
  /** The world's host pose when nothing is hovered. */
  host: MascotState;
  difficulty: 1 | 2 | 3;
}

export const WORLDS: World[] = [
  { id: "beginner", number: 1, title: LESSON_PATHS[0].title, tagline: "Where every maker starts", summary: LESSON_PATHS[0].summary, outfit: "playful", host: "greeting", difficulty: 1 },
  { id: "intermediate", number: 2, title: LESSON_PATHS[1].title, tagline: "Shape it, split it, make it fit", summary: LESSON_PATHS[1].summary, outfit: "maker", host: "working", difficulty: 2 },
  { id: "advanced", number: 3, title: LESSON_PATHS[2].title, tagline: "Experiment with what the slicer really does", summary: LESSON_PATHS[2].summary, outfit: "maker", host: "lab-experiment", difficulty: 3 },
];

export interface LessonArt {
  /** A short, curious title; the lesson's own title stays beside it. */
  hook: string;
  /** The cover: a state the manifest resolves (educational activities in the Maker outfit). */
  state: MascotState;
  /** Optional prop from the mascot package, drawn beside the duck. */
  prop?: string;
}

export const LESSON_ART: Record<string, LessonArt> = {
  "studio-tour": { hook: "Take the grand tour", state: "greeting", prop: "mini-printer" },
  "fdm-basics": { hook: "How does a printer think?", state: "mini-printer" },
  "first-model": { hook: "Your very first model", state: "stl-model" },
  transform: { hook: "Turn it, tilt it, stretch it", state: "pointing", prop: "printed-cube" },
  "printer-material": { hook: "Pick a printer, pick a plastic", state: "changing-filament" },
  "walls-infill-layers": { hook: "What's hiding inside your print?", state: "infill-patterns" },
  "supports-adhesion": { hook: "A little help against gravity", state: "tree-supports" },
  "first-slice": { hook: "Your first slice", state: "sliced-model" },
  "reading-preview": { hook: "Read your print layer by layer", state: "curious", prop: "magnifying-glass" },
  "export-safely": { hook: "Check twice, print once", state: "examining-nozzle" },
  "auto-orient": { hook: "Which way is up?", state: "thinking", prop: "printed-cube" },
  arrange: { hook: "Fit more on the plate", state: "build-plate" },
  plates: { hook: "One project, many plates", state: "build-plate" },
  "cut-split": { hook: "Divide and conquer", state: "working", prop: "wrench" },
  "cut-to-fit": { hook: "Too big for your printer?", state: "measuring-model" },
  "alignment-pins": { hook: "Parts that line up perfectly", state: "measuring-model", prop: "callipers" },
  "interlocking-joint": { hook: "Slide it, lock it", state: "working", prop: "wrench" },
  "boolean-union": { hook: "Two shapes, one solid", state: "presenting", prop: "printed-cube" },
  "boolean-hole": { hook: "Make a hole the clean way", state: "pointing", prop: "printed-cube" },
  "emboss-name": { hook: "Put your name on it", state: "presenting" },
  "engrave-text": { hook: "Carve words into a surface", state: "focused" },
  "simplify-mesh": { hook: "Same shape, fewer triangles", state: "stl-model" },
  "mesh-repair": { hook: "Rescue a broken model", state: "mesh-defect" },
  calibration: { hook: "Tune your printer like a pro", state: "calibration-test" },
  seam: { hook: "Hide the seam", state: "focused", prop: "magnifying-glass" },
  "tree-supports": { hook: "Grow supports like a tree", state: "tree-supports" },
  "support-painting": { hook: "Paint where supports go", state: "explaining", prop: "tree-supports" },
  "variable-layers": { hook: "Fine where it matters, fast elsewhere", state: "sliced-model" },
  preflight: { hook: "Catch problems before printing", state: "mesh-defect" },
  modifiers: { hook: "Stronger just inside here", state: "infill-patterns" },
  "negative-volumes": { hook: "Hollows the slicer cuts for you", state: "thinking", prop: "printed-cube" },
  "per-object": { hook: "Different settings, same plate", state: "build-plate" },
  "height-ranges": { hook: "Change settings halfway up", state: "explaining", prop: "sliced-model" },
  "multi-material": { hook: "More than one colour", state: "changing-filament" },
  lab: { hook: "Can you make it use less filament?", state: "lab-experiment" },
  compare: { hook: "What did that change really cost?", state: "filament-budget" },
};

export const artOf = (l: Lesson): LessonArt => LESSON_ART[l.id] ?? { hook: l.title, state: "explaining" };
export const worldOf = (l: Lesson) => WORLDS.find((w) => w.id === l.path) ?? WORLDS[0];
export const lessonsOf = (w: World) => LESSONS.filter((l) => l.path === w.id);

/** Only the first world's lessons are "start here" material; the others are just harder, not locked. */
export const RECOMMENDED_FIRST = ["studio-tour", "fdm-basics", "first-slice"];
/** The featured challenge: an existing lesson with a question worth answering. */
export const FEATURED_CHALLENGE = { lessonId: "lab", question: "Can you make this model use less filament?", text: "Slice the same model with 10, 20 and 40% infill on the real engine and compare filament and time. You choose what to keep." };

export const isDone = (p: Progress, id: string) => p.lessons[id]?.status === "done";
export const isStarted = (p: Progress, id: string) => p.lessons[id]?.status === "started";

/** The lesson to continue: the most recently touched one that isn't finished. */
export function continueLesson(p: Progress): Lesson | null {
  const started = Object.entries(p.lessons).filter(([, x]) => x.status === "started").sort((a, b) => (b[1].at > a[1].at ? 1 : -1));
  for (const [id] of started) { const l = lessonById(id); if (l) return l; }
  return null;
}

/** What to do next: the first unfinished lesson in journey order (after `after`, if given). */
export function nextLesson(p: Progress, after?: string): Lesson | null {
  const order = WORLDS.flatMap((w) => lessonsOf(w));
  const start = after ? order.findIndex((l) => l.id === after) + 1 : 0;
  return [...order.slice(start), ...order.slice(0, start)].find((l) => !isDone(p, l.id) && l.id !== after) ?? null;
}

/** The main call to action: continue, else the recommended start, else the next unfinished lesson. */
export function primaryLesson(p: Progress): { lesson: Lesson; returning: boolean } {
  const c = continueLesson(p);
  if (c) return { lesson: c, returning: true };
  const anyDone = Object.values(p.lessons).some((x) => x.status === "done");
  const rec = RECOMMENDED_FIRST.map(lessonById).find((l) => l && !isDone(p, l.id));
  const lesson = (anyDone ? nextLesson(p) : rec) ?? rec ?? LESSONS[0];
  return { lesson: lesson!, returning: anyDone };
}

export function worldProgress(p: Progress, w: World) {
  const list = lessonsOf(w);
  const done = list.filter((l) => isDone(p, l.id)).length;
  return { done, total: list.length, share: list.length ? done / list.length : 0 };
}

/** Lessons touched most recently (started or finished), newest first. */
export function recentLessons(p: Progress, n = 3): Lesson[] {
  return Object.entries(p.lessons).sort((a, b) => (b[1].at > a[1].at ? 1 : -1)).map(([id]) => lessonById(id)).filter((l): l is Lesson => !!l).slice(0, n);
}

export interface Badge { id: string; title: string; text: string; lessons: string[]; state: MascotState; outfit: MascotOutfit; earned: boolean; date: string | null; got: number }

export const GEOMETRY_LESSONS = ["cut-to-fit", "alignment-pins", "interlocking-joint", "boolean-union", "boolean-hole", "emboss-name", "engrave-text", "simplify-mesh"];

/** Workshop badges: each one names exactly the lessons it stands for. */
export function badges(p: Progress): Badge[] {
  const make = (id: string, title: string, text: string, lessons: string[], state: MascotState, outfit: MascotOutfit, need = lessons.length): Badge => {
    const done = lessons.filter((l) => isDone(p, l));
    const earned = done.length >= need;
    const date = earned ? done.map((l) => p.lessons[l].at).sort().slice(-1)[0]?.slice(0, 10) ?? null : null;
    return { id, title, text, lessons, state, outfit, earned, date, got: Math.min(done.length, need) };
  };
  return [
    make("first-steps", "First steps", "Finish any lesson.", LESSONS.map((l) => l.id), "encouraging", "playful", 1),
    ...WORLDS.map((w) => make(`world-${w.id}`, w.title, `Finish every lesson in ${w.title}.`, lessonsOf(w).map((l) => l.id), w.id === "beginner" ? "print-success" : w.id === "intermediate" ? "measuring-model" : "lab-experiment", w.outfit)),
    make("geometry", "Geometry explorer", "Finish the eight geometry-tool lessons.", GEOMETRY_LESSONS, "working", "maker"),
    make("experimenter", "Experimenter", "Run a Lab experiment and a slice comparison.", ["lab", "compare"], "filament-budget", "maker"),
  ];
}

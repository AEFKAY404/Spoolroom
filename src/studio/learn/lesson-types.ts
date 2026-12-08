/**
 * Lesson format (Spoolroom Learn). A lesson is data: objective, a short visual explanation, a
 * practice model, steps that complete from Studio's actual state or events (never from "Next"),
 * an optional challenge, completion, recap and further exploration. Steps act on the real Studio
 * in a practice workspace; nothing here slices or edits by itself except the setup.
 */
import type { PrepareStore } from "../prepare/store";
import type { StudioEvent } from "./events";
import type { MascotExpression, MascotPose } from "./mascot-manifest";
import type { StudioProbe } from "./probe";

export type LessonPath = "beginner" | "intermediate" | "advanced";

export interface StepEnv {
  probe: StudioProbe;
  /** Events from the practice workspace since this step started. */
  events: StudioEvent[];
  /** The probe when the step started (to detect a change). */
  start: StudioProbe;
}

export interface LessonStep {
  title: string;
  /** One or two short sentences: what to do and why. */
  text: string;
  /** data-testid of the control to point at (highlight only; completion never reads the page). */
  target?: string;
  done: (env: StepEnv) => boolean;
  /** May be skipped (exploration, or a step a device can't do). */
  skippable?: boolean;
  /** A practical challenge (shown as one). */
  challenge?: boolean;
  /** A one-click setup for the step: opens Lab on this parameter (it slices only when run). */
  labPreset?: string;
  pose?: MascotPose;
  expression?: MascotExpression;
}

export interface Lesson {
  id: string;
  path: LessonPath;
  title: string;
  minutes: number;
  objective: string;
  /** Visual explanation shown at the start (registry id, src/studio/explain). */
  explain?: string;
  /** Prepares the practice workspace (a practice model, etc.). */
  setup?: (store: PrepareStore) => void;
  steps: LessonStep[];
  recap: string[];
  further?: string;
  /** What it needs to run here: slicing (the engine in this browser). */
  needs?: "slicing";
  /** Technical lessons use the maker outfit; onboarding the playful one. */
  tone?: "onboarding" | "technical" | "default";
}

/** Shared predicates. */
export const has = {
  model: (p: StudioProbe) => p.snap.meshes.length > 0,
  selected: (p: StudioProbe) => p.snap.selected.length > 0,
  slice: (p: StudioProbe) => !!p.generated && !p.outdated,
  sliceOk: (p: StudioProbe) => !!p.generated && !p.outdated && p.generated.validationOk,
  event: (env: StepEnv, type: StudioEvent["type"]) => env.events.some((e) => e.type === type),
};

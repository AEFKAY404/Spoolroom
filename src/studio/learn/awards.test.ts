import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS, AWARD_GROUPS, awardsForLesson, cleanAwards, criteriaLine, deriveAwards, earnedLine, nextAward, pendingReveals, qualification, requiredLessons } from "./awards";
import { cleanAwardManifest } from "./award-assets";
import { CARD_SIZE } from "./award-card";
import { cleanProgress, completedAt, type Progress } from "./progress";
import { LESSONS } from "./lessons";

const done = (at: string, first?: string) => ({ status: "done" as const, step: 0, at, ...(first ? { done: first } : {}) });
const prog = (lessons: Progress["lessons"]): Progress => ({ v: 1, lessons });
const V1_IDS = ["first-layer", "into-the-infill", "support-specialist", "cut-above", "colour-master", "makers-workshop"];

describe("award registry", () => {
  it("keeps the six v1 IDs, maps every award to real lessons, one design each", () => {
    const ids = ACHIEVEMENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of V1_IDS) expect(ids).toContain(id);
    const lessonIds = new Set(LESSONS.map((l) => l.id));
    for (const a of ACHIEVEMENTS) {
      expect(requiredLessons(a).length).toBeGreaterThan(0);
      for (const l of a.lessons ?? []) expect(lessonIds.has(l), `${a.id}: ${l}`).toBe(true);
      expect(AWARD_GROUPS.map((g) => g.id)).toContain(a.group);
      expect(a.since).toBe(V1_IDS.includes(a.id) ? 1 : 2);
    }
    expect(requiredLessons(ACHIEVEMENTS.find((a) => a.id === "makers-workshop")!)).toEqual(LESSONS.filter((l) => l.path === "intermediate").map((l) => l.id));
    expect(requiredLessons(ACHIEVEMENTS.find((a) => a.id === "spoolroom-master")!)).toHaveLength(LESSONS.length);
  });
  it("says what was done in the lessons' own titles", () => {
    const a = ACHIEVEMENTS.find((x) => x.id === "the-connection")!;
    expect(earnedLine(a)).toBe("Finished the lessons “Adding matching alignment pins” and “Creating an interlocking joint”.");
    expect(criteriaLine(ACHIEVEMENTS.find((x) => x.id === "beginner-mastery")!)).toBe("Finish every lesson in The First Layer.");
    expect(awardsForLesson("first-slice").map((x) => x.id)).toEqual(["first-layer", "beginner-mastery", "spoolroom-master"]);
  });
  it("the share card is one fixed square", () => expect(CARD_SIZE).toBe(1080));
});

describe("awards from progress", () => {
  it("only completed lessons count: started (opened) lessons earn nothing", () => {
    const p = prog({ "first-slice": { status: "started", step: 2, at: "2026-12-01T00:00:00Z" } });
    expect(deriveAwards({ v: 1, registry: 2, earned: {} }, p).added).toEqual([]);
  });
  it("first run records what was already done, with real dates, and replays nothing", () => {
    const p = prog({ "first-slice": done("2026-11-02T00:00:00Z"), "walls-infill-layers": done("2026-11-09T00:00:00Z", "2026-11-03T00:00:00Z") });
    const { record, added } = deriveAwards(null, p);
    expect(added).toEqual(["first-layer", "into-the-infill"]);
    expect(record.earned["first-layer"]).toMatchObject({ at: "2026-11-02T00:00:00Z", seen: true, migrated: true });
    expect(record.earned["into-the-infill"].at).toBe("2026-11-03T00:00:00Z");
    expect(pendingReveals(record)).toEqual([]);
  });
  it("v1 → v2: earned awards and dates survive the new artwork; new awards from old lessons don't replay", () => {
    // A v1 record as 2.11.2 wrote it (with its old design choice).
    const v1 = cleanAwards({ v: 1, registry: 1, earned: { "cut-above": { at: "2026-12-05T00:00:00Z", lessons: ["cut-split", "cut-to-fit"], seen: true } }, design: { "cut-above": "s03-004-b" } })!;
    const p = prog({ "cut-split": done("2026-12-01T00:00:00Z"), "cut-to-fit": done("2026-12-05T00:00:00Z"), plates: done("2026-12-04T00:00:00Z") });
    const { record, added } = deriveAwards(v1, p);
    expect(record.registry).toBe(2);
    expect(record.earned["cut-above"]).toEqual({ at: "2026-12-05T00:00:00Z", lessons: ["cut-split", "cut-to-fit"], seen: true });
    expect(added).toEqual(["project-architect"]);
    expect(record.earned["project-architect"]).toMatchObject({ at: "2026-12-04T00:00:00Z", seen: true, migrated: true });
    expect(pendingReveals(record)).toEqual([]);
    // But a v1 award met only now (a lesson finished after the update) is revealed.
    const later = deriveAwards(record, prog({ ...p.lessons, "multi-material": done("2026-12-10T00:00:00Z") }));
    expect(later.added).toEqual(["colour-master"]);
    expect(pendingReveals(later.record)).toEqual(["colour-master"]);
  });
  it("a new qualification is recorded once, revealed once, dated by the lesson that finished it", () => {
    const base = deriveAwards(null, prog({})).record;
    const p = prog({ "boolean-union": done("2026-12-01T00:00:00Z"), "boolean-hole": done("2026-12-05T00:00:00Z") });
    const first = deriveAwards(base, p);
    expect(first.added).toEqual(["shape-shifter"]);
    expect(first.record.earned["shape-shifter"]).toMatchObject({ at: "2026-12-05T00:00:00Z", seen: false });
    expect(pendingReveals(first.record)).toEqual(["shape-shifter"]);
    expect(deriveAwards(first.record, p).added).toEqual([]);
  });
  it("path awards need every lesson in the path, and stay earned when the path grows", () => {
    const path = LESSONS.filter((l) => l.path === "intermediate");
    const most = prog(Object.fromEntries(path.slice(1).map((l, i) => [l.id, done(`2026-12-0${(i % 8) + 1}T00:00:00Z`)])));
    const r0 = deriveAwards(null, prog({})).record;
    expect(deriveAwards(r0, most).record.earned["makers-workshop"]).toBeUndefined();
    const all = prog({ ...most.lessons, [path[0].id]: done("2026-12-09T00:00:00Z") });
    const r1 = deriveAwards(r0, all).record;
    expect(r1.earned["makers-workshop"].at).toBe("2026-12-09T00:00:00Z");
    const mw = ACHIEVEMENTS.find((a) => a.id === "makers-workshop")!;
    const grown = [...LESSONS, { ...path[0], id: "future-lesson" }];
    expect(qualification(mw, all, grown).met).toBe(false);
    expect(deriveAwards(r1, all, grown).record.earned["makers-workshop"]).toBeDefined();
  });
  it("the next award is a lesson award with the fewest lessons left, and names them", () => {
    const p = prog({ "first-slice": done("2026-12-01T00:00:00Z") });
    const n = nextAward(p, deriveAwards(null, p).record)!;
    expect(n.a.id).toBe("into-the-infill");
    expect(n.remaining).toEqual(["walls-infill-layers"]);
  });
  it("progress keeps the first completion date and old records stay readable", () => {
    const p = cleanProgress({ lessons: { a: { status: "done", step: 0, at: "2026-12-02T00:00:00Z", done: "2026-12-01T00:00:00Z" }, b: { status: "done", step: 0, at: "2026-11-01T00:00:00Z" } } });
    expect(completedAt(p, "a")).toBe("2026-12-01T00:00:00Z");
    expect(completedAt(p, "b")).toBe("2026-11-01T00:00:00Z");
    expect(completedAt(p, "c")).toBeNull();
  });
});

describe("award artwork manifest", () => {
  const path = "public/awards/v2/manifest.json";
  it("rejects anything outside /awards/v2 and covers every award (when the artwork is present)", () => {
    expect(cleanAwardManifest({ schema: 2, awards: { "first-layer": { model: "https://x/y.glb" } } })!.awards).toEqual({});
    if (!existsSync(path)) return;
    const m = cleanAwardManifest(JSON.parse(readFileSync(path, "utf8")))!;
    for (const a of ACHIEVEMENTS) {
      const art = m.awards[a.id];
      expect(art, a.id).toBeDefined();
      for (const f of [art.model, art.thumbs.earned, art.thumbs.unearned, art.hero.earned, art.views.unearned.rear]) expect(existsSync(`public${f}`), f).toBe(true);
    }
  });
});

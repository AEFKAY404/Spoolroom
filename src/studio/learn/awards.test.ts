import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS, cleanAwards, deriveAwards, designById, nextAward, pendingReveals, qualification, requiredLessons, SHARE_THEMES } from "./awards";
import { cleanAwardManifest } from "./award-assets";
import { CARD_FORMATS } from "./award-card";
import { cleanProgress, completedAt, type Progress } from "./progress";
import { LESSONS } from "./lessons";

const done = (at: string, first?: string) => ({ status: "done" as const, step: 0, at, ...(first ? { done: first } : {}) });
const prog = (lessons: Progress["lessons"]): Progress => ({ v: 1, lessons });

describe("award registry", () => {
  it("six stable achievements, each mapped to real lessons, three designs each, a real reveal kind", () => {
    expect(ACHIEVEMENTS.map((a) => a.id)).toEqual(["first-layer", "into-the-infill", "support-specialist", "cut-above", "colour-master", "makers-workshop"]);
    const ids = new Set(LESSONS.map((l) => l.id));
    for (const a of ACHIEVEMENTS) {
      expect(requiredLessons(a).length).toBeGreaterThan(0);
      for (const l of a.lessons ?? []) expect(ids.has(l)).toBe(true);
      expect(a.designs).toContain(a.design);
      for (const d of a.designs) expect(designById(d)?.achievement).toBe(a.id);
      expect(SHARE_THEMES).toContain(a.shareTheme);
    }
    expect(requiredLessons(ACHIEVEMENTS[5])).toEqual(LESSONS.filter((l) => l.path === "intermediate").map((l) => l.id));
  });
  it("cards come in the three sizes", () => {
    expect(CARD_FORMATS).toEqual({ square: [1080, 1080], portrait: [1080, 1920], landscape: [1200, 630] });
  });
});

describe("awards from progress", () => {
  it("only completed lessons count: started (opened) lessons earn nothing", () => {
    const p = prog({ "first-slice": { status: "started", step: 2, at: "2026-12-01T00:00:00Z" } });
    expect(deriveAwards({ v: 1, registry: 1, earned: {}, design: {} }, p).added).toEqual([]);
  });
  it("first run after the update records what was already done, with real dates, and replays nothing", () => {
    const p = prog({ "first-slice": done("2026-11-02T00:00:00Z"), "walls-infill-layers": done("2026-11-09T00:00:00Z", "2026-11-03T00:00:00Z") });
    const { record, added } = deriveAwards(null, p);
    expect(added).toEqual(["first-layer", "into-the-infill"]);
    expect(record.earned["first-layer"]).toMatchObject({ at: "2026-11-02T00:00:00Z", seen: true, migrated: true });
    // The first-completion record wins over later activity.
    expect(record.earned["into-the-infill"]!.at).toBe("2026-11-03T00:00:00Z");
    expect(pendingReveals(record)).toEqual([]);
  });
  it("a new qualification is recorded once, revealed once, dated by the lesson that finished it", () => {
    const base = deriveAwards(null, prog({})).record;
    const p = prog({ "cut-split": done("2026-12-01T00:00:00Z"), "cut-to-fit": done("2026-12-05T00:00:00Z") });
    const first = deriveAwards(base, p);
    expect(first.added).toEqual(["cut-above"]);
    expect(first.record.earned["cut-above"]).toMatchObject({ at: "2026-12-05T00:00:00Z", seen: false });
    expect(pendingReveals(first.record)).toEqual(["cut-above"]);
    const again = deriveAwards(first.record, p);
    expect(again.added).toEqual([]);
  });
  it("path awards need every lesson in the path, and stay earned when the path grows", () => {
    const path = LESSONS.filter((l) => l.path === "intermediate");
    const most = prog(Object.fromEntries(path.slice(1).map((l, i) => [l.id, done(`2026-12-0${(i % 8) + 1}T00:00:00Z`)])));
    const r0 = deriveAwards(null, prog({})).record;
    expect(deriveAwards(r0, most).record.earned["makers-workshop"]).toBeUndefined();
    const all = prog({ ...most.lessons, [path[0].id]: done("2026-12-09T00:00:00Z") });
    const r1 = deriveAwards(r0, all).record;
    expect(r1.earned["makers-workshop"]!.at).toBe("2026-12-09T00:00:00Z");
    const grown = [...LESSONS, { ...path[0], id: "future-lesson" }];
    expect(qualification(ACHIEVEMENTS[5], all, grown).met).toBe(false);
    expect(deriveAwards(r1, all, grown).record.earned["makers-workshop"]).toBeDefined();
  });
  it("the design choice is validated and independent of earning", () => {
    const r = cleanAwards({ v: 1, earned: { "first-layer": { at: "2026-12-01T00:00:00Z", lessons: ["first-slice"], seen: true } }, design: { "first-layer": "s03-001-c", "cut-above": "s03-001-a", bogus: "x" } })!;
    expect(r.design).toEqual({ "first-layer": "s03-001-c" });
    expect(r.earned["first-layer"]!.at).toBe("2026-12-01T00:00:00Z");
    expect(cleanAwards({ v: 2 })).toBeNull();
  });
  it("the next award is the one with the fewest lessons left, and names them", () => {
    const r = deriveAwards(null, prog({ "first-slice": done("2026-12-01T00:00:00Z") })).record;
    const n = nextAward(prog({ "first-slice": done("2026-12-01T00:00:00Z") }), r)!;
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
  const path = "public/awards/v1/manifest.json";
  it("rejects anything outside /awards/v1 and keeps the 18 designs (when the artwork is present)", () => {
    expect(cleanAwardManifest({ schema: 1, designs: { "s03-001-a": { model: "https://x/y.glb", thumb: "/awards/v1/t.webp", views: {} } } })!.designs).toEqual({});
    if (!existsSync(path)) return;
    const m = cleanAwardManifest(JSON.parse(readFileSync(path, "utf8")))!;
    expect(Object.keys(m.designs)).toHaveLength(18);
    for (const a of ACHIEVEMENTS) for (const d of a.designs) {
      expect(m.designs[d]).toBeDefined();
      expect(existsSync(`public${m.designs[d].model}`)).toBe(true);
      expect(existsSync(`public${m.designs[d].views.unfinished}`)).toBe(true);
    }
  });
});

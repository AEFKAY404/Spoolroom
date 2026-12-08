import { existsSync, readFileSync } from "node:fs";
import { atlasCell, cleanManifest, EDUCATION_STATES, resolveAnimation, resolveMascot } from "./mascot-manifest";
import { frameHold, nextFrame } from "./sprite-timing";
import { beforeEach, describe, expect, it } from "vitest";
import { allows, cleanPrefs } from "./guidance";
import { cleanProgress } from "./progress";
import { enterPracticeStorage, leavePracticeStorage, localGet, localSet, pausePracticeStorage, resumePracticeStorage } from "@/lib/local-store";
import { searchCommands, type Command } from "../commands/registry";
import { LESSONS } from "./lessons";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
});

describe("guidance modes (one policy)", () => {
  it("Guided allows everything, Assisted only light help, Independent nothing unsolicited; dismissals stick", () => {
    const g = cleanPrefs({ mode: "guided" }), a = cleanPrefs({ mode: "assisted" }), i = cleanPrefs({ mode: "independent" });
    expect(["tour", "first-use", "troubleshooting", "suggestion", "reaction"].every((k) => allows(k as never, undefined, g))).toBe(true);
    expect([allows("first-use", undefined, a), allows("troubleshooting", undefined, a), allows("tour", undefined, a), allows("reaction", undefined, a)]).toEqual([true, true, false, false]);
    expect(["tour", "first-use", "troubleshooting", "suggestion", "reaction"].some((k) => allows(k as never, undefined, i))).toBe(false);
    expect(allows("first-use", "cut", cleanPrefs({ mode: "guided", dismissed: ["cut"] }))).toBe(false);
    expect(cleanPrefs({ mode: "bogus" }).mode).toBe("assisted");
  });
});

describe("practice storage isolation", () => {
  it("a lesson's preferences stay in memory; pausing shows the real ones; leaving discards the lesson's", () => {
    localSet("spoolroom.printer.v1", "mine");
    enterPracticeStorage();
    expect(localGet("spoolroom.printer.v1")).toBeNull();
    localSet("spoolroom.printer.v1", "lesson");
    expect(mem.get("spoolroom.printer.v1")).toBe("mine");
    pausePracticeStorage();
    expect(localGet("spoolroom.printer.v1")).toBe("mine");
    resumePracticeStorage();
    expect(localGet("spoolroom.printer.v1")).toBe("lesson");
    leavePracticeStorage();
    // Switching straight to the next lesson: the old lesson's late cleanup can't end the new scope.
    const first = enterPracticeStorage();
    const second = enterPracticeStorage();
    leavePracticeStorage(first);
    localSet("spoolroom.test", "practice");
    expect(mem.get("spoolroom.test")).toBeUndefined();
    leavePracticeStorage(second);
    expect(localGet("spoolroom.printer.v1")).toBe("mine");
  });
});

describe("learning progress and lessons", () => {
  it("keeps only valid entries; every lesson has an objective, steps and a recap", () => {
    expect(cleanProgress({ lessons: { "first-slice": { status: "done", step: 0, at: "x" }, "BAD ID": { status: "done" }, other: { status: "weird" } } }).lessons).toEqual({ "first-slice": { status: "done", step: 0, at: "x" } });
    const ids = new Set<string>();
    for (const l of LESSONS) {
      expect(ids.has(l.id), l.id).toBe(false);
      ids.add(l.id);
      expect(l.objective && l.steps.length && l.recap.length, l.id).toBeTruthy();
    }
    expect(["beginner", "intermediate", "advanced"].every((p) => LESSONS.some((l) => l.path === p))).toBe(true);
  });
});

describe("command search", () => {
  it("matches every word, prefers title-starts and available commands", () => {
    const c = (id: string, title: string, unavailable: string | null = null): Command => ({ id, title, group: "Studio", unavailable, run: () => {} });
    const all = [c("a", "Slice plate", "Add a model first."), c("b", "Slice every plate"), c("c", "Open print settings")];
    expect(searchCommands(all, "slice").map((x) => x.id)).toEqual(["b", "a"]);
    expect(searchCommands(all, "print open").map((x) => x.id)).toEqual(["c"]);
  });
});

// The artwork ships with the hosted site only (not in the public source export).
describe.skipIf(!existsSync("public/mascot/v2/manifest.json"))("mascot manifest (v2)", () => {
  // Read only when present: a skipped describe still runs its body while collecting.
  const m = existsSync("public/mascot/v2/manifest.json") ? cleanManifest(JSON.parse(readFileSync("public/mascot/v2/manifest.json", "utf8")))! : (null as never);
  const states = ["greeting", "explaining", "pointing", "thinking", "encouraging", "celebrating", "warning", "idle", "filament", "presenting", "tip", "confused", "proud", ...EDUCATION_STATES] as const;
  it("resolves every semantic state, size and outfit to a shipped file with the shared registration", () => {
    for (const s of states) for (const size of ["full", "compact", "avatar"] as const) for (const o of ["premium", "playful", "maker"] as const) {
      const a = resolveMascot(m, s, size, o);
      expect(a, `${s}/${size}/${o}`).not.toBeNull();
      expect(a!.outfit).toBe(o);
      expect(existsSync(`public${a!.path}`)).toBe(true);
      if (size === "full") expect(a!.anchor).toEqual({ x: 0.5, y: 460 / 512 });
    }
  });
  it("uses educational art only in the Maker outfit; other outfits keep their own pose", () => {
    expect(resolveMascot(m, "lab-experiment", "full", "maker")!.path).toBe("/mascot/v2/education/maker/lab-experiment.webp");
    expect(resolveMascot(m, "lab-experiment", "full", "playful")!.path).toBe("/mascot/v2/poses/playful/explaining.webp");
    expect(resolveMascot(m, "greeting", "full", "playful")!.path).toBe("/mascot/v2/poses/playful/waving.webp");
    expect(resolveMascot(m, "warning", "compact", "maker")!.path).toBe("/mascot/v2/expressions/maker/concerned.webp");
    expect(resolveMascot(m, "idle", "compact", "premium", "mischievous")!.path).toBe("/mascot/v2/expressions/premium/mischievous.webp");
  });
  it("describes the supplied atlases: multi-row layout, 512 px cells, real timing", () => {
    const idle = resolveAnimation(m, "premium", "idle-breathing")!, blink = resolveAnimation(m, "maker", "blinking")!, talk = resolveAnimation(m, "playful", "talking")!;
    expect([idle.columns, idle.rows, idle.frames, idle.cell]).toEqual([4, 2, 8, 512]);
    expect(idle.durationsMs).toEqual(Array(8).fill(222));
    expect(blink.durationsMs).toEqual([2350, 65, 90, 115]);
    expect(blink.intermittent).toBe(true);
    expect([talk.columns, talk.rows, talk.frames]).toEqual([3, 2, 6]);
    expect(atlasCell(talk, 4)).toEqual({ col: 1, row: 1 });
    for (const a of Object.values(m.animations)) expect(existsSync(`public${a.path}`) && existsSync(`public${a.small}`)).toBe(true);
    // Planned animations stay planned: nothing pretends walking or waving frames exist.
    expect(Object.keys(m.animations).every((k) => /\/(idle-breathing|blinking|talking)$/.test(k))).toBe(true);
  });
  it("drops invalid entries and keeps working with missing art", () => {
    const bad = cleanManifest({ ...m, assets: { "premium/pose/x": { ...m.assets["premium/pose/waving"], path: "https://example.com/a.webp" } }, animations: {} })!;
    expect(Object.keys(bad.assets)).toEqual([]);
    expect(resolveMascot(bad, "greeting", "full", "premium")).toBeNull();
    expect(cleanManifest({ schema: 1, assets: {} })).toBeNull();
  });
});

describe("sprite timing", () => {
  it("holds frames as given, varies only the blink's long wait, and loops", () => {
    const blink = { durationsMs: [2350, 65, 90, 115], intermittent: true, frames: 4, loop: true };
    expect(frameHold(blink, 1, 0.5)).toBe(65);
    expect(frameHold(blink, 3, 0.9)).toBe(115);
    expect(frameHold(blink, 0, 0)).toBe(Math.round(2350 * 0.65));
    expect(frameHold(blink, 0, 1)).toBe(Math.round(2350 * 1.35));
    expect(nextFrame(blink, 3)).toBe(0);
    expect(nextFrame({ frames: 6, loop: false }, 5)).toBe(5);
  });
});

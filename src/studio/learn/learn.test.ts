import { existsSync, readFileSync } from "node:fs";
import { cleanManifest, resolveMascot } from "./mascot-manifest";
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
describe.skipIf(!existsSync("public/mascot/v1/manifest.json"))("mascot manifest (v1)", () => {
  const m = cleanManifest(JSON.parse(readFileSync("public/mascot/v1/manifest.json", "utf8")))!;
  it("resolves every semantic state at both sizes to a shipped file", () => {
    const states = ["greeting", "explaining", "pointing", "thinking", "encouraging", "celebrating", "warning", "idle", "filament", "presenting", "tip", "confused", "proud"] as const;
    for (const s of states) for (const size of ["full", "compact"] as const) for (const o of ["premium", "playful", "maker"] as const) {
      const a = resolveMascot(m, s, size, o);
      expect(a, `${s}/${size}/${o}`).not.toBeNull();
      expect(existsSync(`public${a!.path}`)).toBe(true);
    }
  });
  it("uses outfit art only where it exists, else the guide's own pose", () => {
    expect(resolveMascot(m, "celebrating", "full", "playful")!.path).toBe("/mascot/v1/outfits/playful.webp");
    expect(resolveMascot(m, "greeting", "full", "playful")!.path).toBe("/mascot/v1/poses/greeting.webp");
    expect(resolveMascot(m, "presenting", "full", "maker")!.path).toBe("/mascot/v1/outfits/maker.webp");
    expect(resolveMascot(m, "warning", "compact", "maker")!.path).toBe("/mascot/v1/stickers/warning.webp");
    expect(resolveMascot(m, "tip", "compact")!.kind).toBe("sticker");
  });
  it("rejects paths outside the mascot folder", () => {
    const bad = cleanManifest({ ...m, assets: { x: { ...m.assets["sticker-tip"], path: "https://example.com/a.webp" } } })!;
    expect(Object.keys(bad.assets)).toEqual([]);
  });
});

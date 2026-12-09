/**
 * Learn awards (v2.12): a lesson finished by doing it unlocks its award once; the black reveal
 * plays; the award is inspected (no design controls) and shared with an optional name as one
 * fixed 1080 × 1080 PNG made on this device; after a reload it is still earned and never replays.
 * Plus: v1 records survive the new artwork, reduced motion, and a build without the artwork.
 */
import { type Page, expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { waitForStudio } from "./helpers";

const ART = existsSync("public/awards/v2/manifest.json");
const PREFS = JSON.stringify({ v: 1, mode: "assisted", welcomed: true, mascot: true, mascotAnimations: true, dismissed: [] });

/** The lesson's saved step (the guide may fold into a chip beside the open settings panel). */
const savedStep = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.learn.v1") ?? "{}").lessons?.["walls-infill-layers"]?.step ?? 0);
async function setting(page: Page, id: string, v: string) {
  const el = page.getByTestId("print-settings").getByTestId(id); // the panel opens as a dialog over the practice Studio
  await el.fill(v);
  await el.press("Enter");
}
const pngSize = (buf: Buffer) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

test("finish a lesson → award unlocks once → inspect → share with a name → PNG → reload: still earned", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript((p) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("spoolroom.guidance.v1", p); sessionStorage.setItem("seeded", "1"); } }, PREFS);
  const outside: string[] = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.hostname !== "localhost" && u.hostname !== "127.0.0.1" && u.hostname !== new URL(process.env.E2E_BASE_URL ?? "http://localhost").hostname) outside.push(u.hostname); });

  // Opening the lesson earns nothing.
  await page.goto("/slice#learn=walls-infill-layers");
  await waitForStudio(page, true);
  const practice = page.getByTestId("practice");
  await expect(practice.getByTestId("lesson-step")).toHaveAttribute("data-step", "0");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1") ?? "{}").earned ?? {})).toEqual({});

  // Doing it: walls, infill, finer layers — real settings in the practice workspace.
  await practice.getByTestId("settings-toggle").click();
  await page.getByTestId("print-settings").getByTestId("settings-mode").getByRole("radio", { name: "Custom" }).click();
  await setting(page, "set-wallLoops", "4");
  await expect.poll(() => savedStep(page)).toBe(1);
  await setting(page, "set-infillDensity", "20");
  await expect.poll(() => savedStep(page)).toBe(2);
  await setting(page, "set-layerHeight", "0.12");
  await page.keyboard.press("Escape");
  await expect(practice.getByTestId("lesson-complete")).toBeVisible();
  await expect(practice.getByTestId("lesson-award")).toContainText("Into the Infill");

  // The reveal, once, on black.
  const reveal = page.getByTestId("award-reveal");
  await expect(reveal).toHaveAttribute("data-award", "into-the-infill", { timeout: 15_000 });
  expect(await reveal.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(0, 0, 0)");
  await expect(reveal).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await expect(reveal).toContainText("Into the Infill");
  const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1")!));
  const lesson = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.learn.v1")!).lessons["walls-infill-layers"]);
  expect(rec.earned["into-the-infill"]).toMatchObject({ seen: true, lessons: ["walls-infill-layers"] });
  expect(rec.earned["into-the-infill"].at).toBe(lesson.done);
  expect(Object.keys(rec.earned)).toEqual(["into-the-infill"]);

  // Share straight from the reveal: one card, an optional name, Download.
  await page.getByTestId("award-reveal-share").click();
  const dialog = page.getByTestId("award-dialog");
  await expect(dialog).toHaveAttribute("data-earned", "true");
  await page.getByTestId("card-name").fill("Sam");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(dl.suggestedFilename()).toBe("spoolroom-award-into-the-infill.png");
  const png = readFileSync((await dl.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect(pngSize(png)).toEqual([1080, 1080]);

  // Inspect: the award itself, nothing to configure.
  await page.getByTestId("award-back").click();
  const stage = page.getByTestId("award-stage");
  if (ART) await expect(stage).toHaveAttribute("data-mode", /model|static/, { timeout: 20_000 });
  await stage.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(dialog.locator("select, input[type=range], input[type=checkbox]")).toHaveCount(0);
  expect(await dialog.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(0, 0, 0)");
  await page.getByTestId("award-close").click();

  // Reload: still earned, same date, no second reveal.
  await page.goto("/learn/awards");
  await expect(page.getByTestId("awards-cabinet")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("award-tile-into-the-infill")).toHaveAttribute("data-earned", "true");
  await expect(page.getByTestId("recent-into-the-infill")).toBeVisible();
  await expect(page.getByTestId("award-tile-first-layer")).toHaveAttribute("data-earned", "false");
  await expect(page.getByTestId("awards-total")).toContainText("1 of 21");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("award-reveal")).toHaveCount(0);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1")!));
  expect(after.earned["into-the-infill"].at).toBe(rec.earned["into-the-infill"].at);
  // Everything happened on this device.
  expect(outside).toEqual([]);
});

test("awards earned in 2.11 keep their dates under the new artwork; new awards from old lessons don't replay", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("spoolroom.learn.v1", JSON.stringify({ v: 1, lessons: { "cut-split": { status: "done", step: 0, at: "2026-12-01T10:00:00Z" }, "cut-to-fit": { status: "done", step: 0, at: "2026-12-05T10:00:00Z" }, plates: { status: "done", step: 0, at: "2026-12-04T10:00:00Z" } } }));
    localStorage.setItem("spoolroom.awards.v1", JSON.stringify({ v: 1, registry: 1, earned: { "cut-above": { at: "2026-12-05T10:00:00Z", lessons: ["cut-split", "cut-to-fit"], seen: true } }, design: { "cut-above": "s03-004-b" } }));
  });
  await page.goto("/learn/awards");
  await expect(page.getByTestId("awards-cabinet")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("award-tile-cut-above")).toHaveAttribute("data-earned", "true");
  await expect(page.getByTestId("award-tile-project-architect")).toHaveAttribute("data-earned", "true");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("award-reveal")).toHaveCount(0);
  const r = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1")!));
  expect(r.registry).toBe(2);
  expect(r.earned["cut-above"].at).toBe("2026-12-05T10:00:00Z");
  expect(r.earned["project-architect"]).toMatchObject({ at: "2026-12-04T10:00:00Z", seen: true });
});

test("reduced motion shows the finished award at once; unearned awards show what's needed and can't be shared", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.addInitScript((p) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("spoolroom.guidance.v1", p);
    localStorage.setItem("spoolroom.awards.v1", JSON.stringify({ v: 1, registry: 2, earned: {} }));
    localStorage.setItem("spoolroom.learn.v1", JSON.stringify({ v: 1, lessons: { "multi-material": { status: "done", step: 0, at: "2026-12-05T10:00:00Z", done: "2026-12-05T10:00:00Z" } } }));
  }, PREFS);
  await page.goto("/learn/awards");
  const reveal = page.getByTestId("award-reveal");
  await expect(reveal).toHaveAttribute("data-phase", "done");
  await expect(reveal).toHaveAttribute("data-award", "colour-master");
  await page.getByTestId("award-reveal-continue").click();
  await expect(page.getByTestId("award-tile-colour-master")).toHaveAttribute("data-earned", "true");
  await page.getByTestId("award-open-shape-shifter").click();
  const dialog = page.getByTestId("award-dialog");
  await expect(dialog).toHaveAttribute("data-earned", "false");
  await expect(page.getByTestId("award-share")).toHaveCount(0);
  await expect(page.getByTestId("award-requirements")).toContainText("0 of 2 lessons");
  await expect(page.getByTestId("award-lesson")).toHaveAttribute("href", "/slice#learn=boolean-union");
  await ctx.close();
});

test("without the award artwork (open-source build) awards still work with an emblem", async ({ page }) => {
  await page.route("**/awards/v2/**", (r) => r.fulfill({ status: 404, body: "" }));
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("spoolroom.learn.v1", JSON.stringify({ v: 1, lessons: { "first-slice": { status: "done", step: 0, at: "2026-12-02T10:00:00Z" } } }));
  });
  await page.goto("/learn/awards");
  await expect(page.getByTestId("awards-cabinet")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("award-open-first-layer").first().click();
  await expect(page.getByTestId("award-stage")).toHaveAttribute("data-mode", "emblem");
  await page.getByTestId("award-share").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(pngSize(readFileSync((await dl.path())!))).toEqual([1080, 1080]);
});

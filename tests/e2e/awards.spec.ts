/**
 * Learn awards (v2.11.2): a lesson finished by doing it unlocks its award once; the reveal plays,
 * the award is inspected and a share card is made and exported on this device; after a reload it
 * is still earned and never replays. Plus: reduced motion, and a build without the artwork.
 */
import { type Page, expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { waitForStudio } from "./helpers";

const ART = existsSync("public/awards/v1/manifest.json");
const PREFS = JSON.stringify({ v: 1, mode: "assisted", welcomed: true, mascot: true, mascotAnimations: true, dismissed: [] });

/** The lesson's saved step (the guide may fold into a chip beside the open settings panel). */
const savedStep = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.learn.v1") ?? "{}").lessons?.["walls-infill-layers"]?.step ?? 0);
async function inPractice(page: Page, id: string, v: string) {
  const el = page.getByTestId("print-settings").getByTestId(id);  // the panel opens as a dialog over the practice Studio
  await el.fill(v);
  await el.press("Enter");
}

test("finish a lesson → award unlocks once → inspect → card → PNG → reload: still earned", async ({ page }) => {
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
  await inPractice(page, "set-wallLoops", "4");
  await expect.poll(() => savedStep(page)).toBe(1);
  await inPractice(page, "set-infillDensity", "20");
  await expect.poll(() => savedStep(page)).toBe(2);
  await inPractice(page, "set-layerHeight", "0.12");
  await page.keyboard.press("Escape");
  await expect(practice.getByTestId("lesson-complete")).toBeVisible();
  await expect(practice.getByTestId("lesson-award")).toContainText("Into the Infill");

  // The reveal, once; Skip goes to the end.
  const reveal = page.getByTestId("award-reveal");
  await expect(reveal).toHaveAttribute("data-award", "into-the-infill", { timeout: 15_000 });
  if ((await reveal.getAttribute("data-phase")) !== "done") await page.getByTestId("award-reveal-skip").click();
  await expect(reveal).toHaveAttribute("data-phase", "done");
  const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1")!));
  const lesson = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.learn.v1")!).lessons["walls-infill-layers"]);
  expect(rec.earned["into-the-infill"]).toMatchObject({ seen: true, lessons: ["walls-infill-layers"] });
  expect(rec.earned["into-the-infill"].at).toBe(lesson.done);
  expect(Object.keys(rec.earned)).toEqual(["into-the-infill"]);

  // Inspect: model (or static views without WebGL), named views, a design switch that keeps the date.
  await page.getByTestId("award-reveal-view").click();
  const dialog = page.getByTestId("award-dialog");
  await expect(dialog).toHaveAttribute("data-earned", "true");
  if (ART) await expect(page.getByTestId("award-stage")).toHaveAttribute("data-mode", /model|static/, { timeout: 20_000 });
  await page.getByTestId("award-view-rear").click();
  await page.getByTestId("award-design-B").click();
  await expect(page.getByTestId("award-design-B")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("award-status")).toContainText("Earned");

  // Card: story size, a Series 01 theme, a display name; exported as a real 1080 × 1920 PNG.
  await page.getByTestId("award-tab-share").click();
  await page.getByTestId("card-format").selectOption("portrait");
  await page.getByTestId("card-theme").selectOption("Midnight");
  await page.getByTestId("card-name").fill("Sam");
  await expect(page.getByTestId("award-card-preview")).toHaveAttribute("data-format", "portrait");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(dl.suggestedFilename()).toBe("spoolroom-into-the-infill-portrait.png");
  const png = readFileSync((await dl.path())!);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);
  await page.getByTestId("award-close").click();

  // Reload: still earned, same date, the chosen design kept, no second reveal.
  await page.goto("/learn/awards");
  await expect(page.getByTestId("awards-cabinet")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("award-tile-into-the-infill")).toHaveAttribute("data-earned", "true");
  await expect(page.getByTestId("award-tile-first-layer")).toHaveAttribute("data-earned", "false");
  await expect(page.getByTestId("awards-total")).toContainText("1 of 6");
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("award-reveal")).toHaveCount(0);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.awards.v1")!));
  expect(after.earned["into-the-infill"].at).toBe(rec.earned["into-the-infill"].at);
  expect(after.design["into-the-infill"]).toBe("s03-002-b");
  // Everything happened on this device.
  expect(outside).toEqual([]);
});

test("reduced motion shows the finished award at once; unearned cards are marked as previews", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.addInitScript((p) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("spoolroom.guidance.v1", p);
    localStorage.setItem("spoolroom.awards.v1", JSON.stringify({ v: 1, registry: 1, earned: {}, design: {} }));
    localStorage.setItem("spoolroom.learn.v1", JSON.stringify({ v: 1, lessons: { "multi-material": { status: "done", step: 0, at: "2026-12-05T10:00:00Z", done: "2026-12-05T10:00:00Z" } } }));
  }, PREFS);
  await page.goto("/learn/awards");
  const reveal = page.getByTestId("award-reveal");
  await expect(reveal).toHaveAttribute("data-phase", "done");
  await expect(page.getByTestId("award-reveal-skip")).toHaveCount(0);
  await page.getByTestId("award-reveal-continue").click();
  await expect(page.getByTestId("award-tile-colour-master")).toHaveAttribute("data-earned", "true");
  await page.getByTestId("award-inspect-cut-above").click();
  await expect(page.getByTestId("award-dialog")).toHaveAttribute("data-earned", "false");
  await expect(page.getByTestId("award-replay")).toHaveCount(0);
  await page.getByTestId("award-tab-share").click();
  await expect(page.getByTestId("award-card-preview")).toHaveAttribute("data-earned", "false");
  await expect(page.getByTestId("card-name")).toHaveCount(0);
  await ctx.close();
});

test("without the award artwork (open-source build) every award still works with an emblem", async ({ page }) => {
  await page.route("**/awards/v1/**", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/learn/awards");
  await expect(page.getByTestId("awards-cabinet")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("award-inspect-first-layer").click();
  await expect(page.getByTestId("award-stage")).toHaveAttribute("data-mode", "emblem");
  await page.getByTestId("award-tab-share").click();
  await expect(page.getByTestId("award-card-preview")).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(dl.suggestedFilename()).toBe("spoolroom-first-layer-square.png");
});

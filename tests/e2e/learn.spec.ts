/**
 * Spoolroom Learn (Experience & Learn): first-run guidance choice, the command palette, one complete
 * lesson in its practice workspace (the person's own plate untouched throughout), progress restored
 * after a reload, contextual hints, and Independent mode removing every unsolicited interaction.
 */
import { type Page, expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { waitForStudio } from "./helpers";

/** The guide's artwork ships with the hosted site only (not in the public source export). */
const ART = existsSync("public/mascot/v1/manifest.json");

type Store = { getSnapshot(): { meshes: { id: string; name: string; transform: { position: number[]; rotationDeg: number[]; scale: number[] } }[] }; addShape(k: string): void; select(id: string): void; rotateBy(a: number, d: number): void; setTransforms(m: Map<string, unknown>): void };
const main = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __main: Store }).__main;
  return JSON.stringify(s.getSnapshot().meshes.map((m) => [m.name, m.transform]));
});

async function open(page: Page) {
  await page.goto("/slice");
  await waitForStudio(page, true);
}

test("first run: guidance choice, palette, a complete lesson in isolation, progress restore", async ({ page }) => {
  await open(page);
  // First run offers the three modes, Assisted preselected.
  await expect(page.getByTestId("welcome")).toBeVisible();
  await expect(page.getByTestId("welcome-assisted")).toBeChecked();

  // The person's own plate, kept by reference for the whole lesson.
  await page.evaluate(() => { const w = window as unknown as { __spoolroomPrepare: Store; __main: Store }; w.__spoolroomPrepare.addShape("sphere"); w.__main = w.__spoolroomPrepare; });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __main: Store }).__main.getSnapshot().meshes.length)).toBe(1);
  const before = await main(page);
  await page.getByTestId("welcome-done").click();
  await expect(page.getByTestId("welcome")).toHaveCount(0);

  // Keyboard: Cmd/Ctrl+K, search, Enter.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("command-palette")).toBeVisible();
  await page.getByTestId("command-input").fill("moving rotating");
  await expect(page.getByTestId("command-lesson-transform")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("practice")).toBeVisible();
  await expect(page.getByTestId("lesson-step")).toHaveAttribute("data-step", "0");

  // The practice workspace has its own model; actions there complete steps from real state.
  const practice = () => page.evaluate(() => (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare.getSnapshot().meshes.map((m) => m.name));
  await expect.poll(practice).toEqual(["Practice bar"]);
  await page.evaluate(() => { const s = (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare; s.select(s.getSnapshot().meshes[0].id); s.rotateBy(0, 90); });
  await expect(page.getByTestId("lesson-step")).toHaveAttribute("data-step", "1");
  expect(await main(page)).toBe(before);

  // Progress survives a reload: the lesson reopens at the step reached.
  await page.reload();
  await waitForStudio(page, true);
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  await page.evaluate(() => { const w = window as unknown as { __spoolroomPrepare: Store; __main: Store }; w.__main = w.__spoolroomPrepare; w.__main.addShape("cone"); });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __main: Store }).__main.getSnapshot().meshes.length)).toBeGreaterThan(0);
  const mainAfterReload = await main(page);
  await page.getByTestId("learn-button").click();
  await page.getByTestId("lesson-transform").click();
  await expect(page.getByTestId("lesson-step")).toHaveAttribute("data-step", "1");
  await expect.poll(practice).toEqual(["Practice bar"]);
  await page.evaluate(() => { const s = (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare; s.select(s.getSnapshot().meshes[0].id); s.rotateBy(0, 90); });
  await page.keyboard.press("d");
  await expect(page.getByTestId("lesson-step")).toHaveAttribute("data-step", "2");
  await page.evaluate(() => {
    const s = (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare;
    const m = s.getSnapshot().meshes[0];
    s.setTransforms(new Map([[m.id, { ...m.transform, scale: [1.5, 1.5, 1.5] }]]));
  });
  await expect(page.getByTestId("lesson-complete")).toBeVisible();
  expect(await main(page)).toBe(mainAfterReload);
  await page.getByTestId("lesson-exit").click();
  await expect(page.getByTestId("practice")).toHaveCount(0);

  // Back in the person's own Studio: same store, same plate, lesson marked done.
  expect(await page.evaluate(() => { const w = window as unknown as { __spoolroomPrepare: Store; __main: Store }; return w.__spoolroomPrepare === w.__main; })).toBe(true);
  expect(await main(page)).toBe(mainAfterReload);
  await page.getByTestId("learn-button").click();
  await expect(page.getByTestId("lesson-transform").getByLabel("Completed")).toBeVisible();
});

test("contextual hints in Assisted; Independent removes unsolicited guidance", async ({ page }) => {
  await open(page);
  await page.getByTestId("welcome-done").click();
  await page.evaluate(() => (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare.addShape("cube"));
  // First use of Cut (C) suggests the lesson, without starting it.
  await page.evaluate(() => { const s = (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare; s.select(s.getSnapshot().meshes[0].id); });
  await page.keyboard.press("c");
  // With the Cut panel open there may be no free spot for the card: the guide waits as a chip.
  await expect(page.getByTestId("mascot")).toBeVisible();
  if (await page.getByTestId("mascot-expand").isVisible()) await page.getByTestId("mascot-expand").click();
  await expect(page.getByTestId("hint")).toHaveAttribute("data-hint", "first:cut");
  await expect(page.getByTestId("practice")).toHaveCount(0);
  await page.getByTestId("hint-dismiss").click();
  await expect(page.getByTestId("hint")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Switch to Independent from the palette; nothing unsolicited appears.
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-input").fill("independent");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.guidance.v1")!).mode)).toBe("independent");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.keyboard.press("o");
  await page.waitForTimeout(800);
  await expect(page.getByTestId("hint")).toHaveCount(0);
  await expect(page.getByTestId("mascot")).toHaveCount(0);
  // Reload: no welcome, no hints; lessons stay reachable on request.
  await page.reload();
  await waitForStudio(page, true);
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  await expect(page.getByTestId("learn-button")).toBeVisible();
});

test("onboarding tour starts from the welcome card in a practice workspace", async ({ page }) => {
  await open(page);
  await page.getByTestId("welcome-guided").check();
  await page.getByTestId("welcome-tour").click();
  await expect(page.getByTestId("practice-badge")).toContainText("tour");
  await expect(page.getByTestId("lesson-step")).toHaveAttribute("data-step", "0");
  await expect(page.getByTestId("mascot")).toBeVisible();
  await page.getByTestId("lesson-pause").click();
  await expect(page.getByTestId("lesson-resume")).toBeVisible();
  await page.getByTestId("lesson-resume").click();
  await page.getByTestId("lesson-exit").click();
  await expect(page.getByTestId("practice")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("spoolroom.guidance.v1")!).mode)).toBe("guided");
});

/** Controls (outside the guide) that the guide's box overlaps. */
const covered = (page: Page) => page.evaluate(() => {
  const g = document.querySelector('[data-testid="mascot"]')!.getBoundingClientRect();
  return [...document.querySelectorAll<HTMLElement>('button, input, select, [role="slider"], [role="toolbar"], [role="alert"]')]
    .filter((e) => !e.closest('[data-testid="mascot"]'))
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left < g.right && r.right > g.left && r.top < g.bottom && r.bottom > g.top && document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) !== null; })
    .map((e) => e.dataset.testid ?? e.getAttribute("aria-label") ?? e.textContent?.slice(0, 20));
});

test("guide artwork: loaded lazily from the manifest, clear of controls, still under reduced motion", async ({ page }) => {
  test.skip(!ART, "no guide artwork in this checkout");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const mascotRequests: string[] = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/mascot/")) mascotRequests.push(u.pathname); });
  await open(page);
  const art = page.getByTestId("mascot").locator("img[data-mascot-asset]");
  await expect(art).toHaveAttribute("data-mascot-asset", "/mascot/v1/poses/greeting.webp");
  await expect.poll(() => art.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  // Only the manifest and the art on screen, from this origin.
  expect(mascotRequests.sort()).toEqual(["/mascot/v1/manifest.json", "/mascot/v1/poses/greeting.webp"]);
  expect(await art.evaluate((i) => getComputedStyle(i).animationName)).toBe("none");
  await expect.poll(() => covered(page)).toEqual([]);
  // Painting opens a toolbar at the bottom: the guide moves off it.
  await page.evaluate(() => { const s = (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare; s.addShape("cube"); s.select(s.getSnapshot().meshes[0].id); });
  await page.getByTestId("paint-support").click();
  await expect(page.getByTestId("paint-done")).toBeVisible();
  await expect.poll(() => covered(page)).toEqual([]);
  await page.getByTestId("paint-done").click();
});

test("Independent mode downloads no guide artwork", async ({ page }) => {
  const mascotRequests: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).pathname.startsWith("/mascot/")) mascotRequests.push(r.url()); });
  await page.addInitScript(() => localStorage.setItem("spoolroom.guidance.v1", JSON.stringify({ v: 1, mode: "independent", welcomed: true, mascot: true, mascotAnimations: true, dismissed: [] })));
  await open(page);
  await page.evaluate(() => (window as unknown as { __spoolroomPrepare: Store }).__spoolroomPrepare.addShape("cube"));
  await page.getByTestId("learn-button").click();
  await expect(page.getByTestId("learn-library")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByTestId("mascot")).toHaveCount(0);
  expect(mascotRequests).toEqual([]);
});

test.describe("tablet", () => {
  test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true });
  test("the welcome guide stays clear of Studio controls", async ({ page }) => {
    test.skip(!ART, "no guide artwork in this checkout");
    await open(page);
    await expect(page.getByTestId("mascot").locator("img[data-mascot-asset]")).toBeVisible();
    await expect.poll(() => covered(page)).toEqual([]);
  });
});

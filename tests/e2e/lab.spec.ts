/**
 * v2.4 Spoolroom Lab: an infill-density experiment sliced by the real engine, compared, one
 * candidate inspected (not downloadable) and applied after confirming. Nothing leaves the device.
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";

const ENGINE = existsSync("public/engines/orcawasm/2.4.2-patch29-sr1/slicer-mt.wasm");
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } };

test("Lab: run an infill experiment, compare, inspect a candidate, apply it", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD" && !r.url().includes("__nextjs")) bodies.push(`${r.method()} ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);

  await page.getByTestId("plate-menu").click();
  await page.getByTestId("plate-lab").click();
  const dlg = page.getByTestId("lab-dialog");
  await page.getByTestId("lab-param").selectOption("infillDensity");
  await page.getByTestId("lab-start").fill("10");
  await page.getByTestId("lab-end").fill("30");
  await page.getByTestId("lab-step").fill("10");
  await expect(page.getByTestId("lab-candidates").locator("li")).toHaveCount(3);
  await page.getByTestId("lab-run").click();
  await expect(page.getByTestId("lab-progress")).toHaveText("3 of 3", { timeout: 300_000 });
  await expect(dlg.locator('[data-testid="lab-row"][data-status="done"]')).toHaveCount(3);
  await expect(page.getByTestId("lab-point")).toHaveCount(3);
  // Real measurements: more infill uses more filament.
  const grams = await dlg.locator('[data-testid="lab-row"] td:nth-child(4)').allInnerTexts();
  const g = grams.map((t) => Number(t.split(" ")[0]));
  expect(g[1]).toBeGreaterThan(g[0]);
  expect(g[2]).toBeGreaterThan(g[1]);

  // Inspect the 30 % candidate: sliced again, labelled, never downloadable.
  await page.getByTestId("lab-row").nth(2).click();
  await page.getByTestId("lab-inspect").click();
  await expect(page.getByTestId("lab-banner")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("download-gcode")).toHaveCount(0);

  // Apply it from Lab, after confirming: only the settings change.
  await page.getByTestId("lab-reopen").click();
  await page.getByTestId("lab-row").nth(2).click();
  await page.getByTestId("lab-apply").click();
  await expect(page.getByTestId("lab-confirm")).toContainText("Infill density: 15 → 30");
  await page.getByTestId("lab-apply-confirm").click();
  await page.getByTestId("lab-close").click();
  await page.getByRole("tab", { name: "Prepare" }).click();
  await expect(page.getByTestId("summary-strength")).toContainText("30%");
  expect(bodies).toEqual([]);
  expect(errors).toEqual([]);
});

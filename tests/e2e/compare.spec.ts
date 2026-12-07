/**
 * v2.4: a comparison baseline — keep a slice, change infill, slice again, compare; view the
 * baseline in the same viewport (never downloadable) and come back. Budget inputs stay local.
 */
import { existsSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";

const ENGINE = existsSync("public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm");
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } };

async function slice(page: Page) {
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await expect(page.getByTestId("budget-total")).toBeVisible({ timeout: 120_000 });
}

test("baseline: keep, change, slice again, compare, view the baseline, come back", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD" && !r.url().includes("__nextjs")) bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
  await slice(page);

  // Budget: a price gives costs, kept in this browser only.
  await page.getByTestId("budget-edit").click();
  await page.getByTestId("budget-pricePerKg").fill("25");
  await expect(page.getByTestId("budget-cost")).toBeVisible();
  await page.getByTestId("budget-availableG").fill("1");
  await expect(page.getByTestId("budget-shortfall")).toBeVisible();

  await page.getByTestId("baseline-set").click();
  await expect(page.getByTestId("baseline")).toContainText("This is the baseline");

  // More infill, slice again: more filament than the baseline, the change named.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("summary-strength").click();
  await page.getByTestId("set-infillDensity").fill("40");
  await page.getByTestId("set-infillDensity").press("Enter");
  await page.keyboard.press("Escape");
  await slice(page);
  const grams = page.getByTestId("baseline-row-grams");
  await expect(grams).toContainText("+");
  await expect(page.getByTestId("baseline-changes")).toContainText("Infill density");
  await expect(page.getByTestId("baseline-caveats")).toHaveCount(0);

  // The baseline in the viewport: labelled, nothing to download; back to the current slice.
  await page.getByTestId("baseline-toggle").click();
  await expect(page.getByTestId("baseline-banner")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("download-gcode")).toHaveCount(0);
  await page.getByTestId("baseline-back").click();
  await expect(page.getByTestId("baseline-banner")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId("download-gcode")).toBeVisible();

  // Layer-height colouring has a legend from the file's layers.
  await page.getByRole("radio", { name: "Layer height" }).first().click();
  await expect(page.getByTestId("legend-height").first()).toContainText("mm");
  expect(bodies).toEqual([]);
});

/**
 * v2.9 tablets (iPad Pro 11 landscape, touch, emulated in Chromium): Studio opens in its full
 * layout, the touch targets are finger-sized, a tap selects a model, slicing is offered (labelled
 * untested on tablets), and a slice reaches Preview and the download confirmation. Phones stay
 * without slicing (tests/e2e/mobile.spec.ts).
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const ENGINE = existsSync(`public${ORCAWASM.basePath}/slicer-mt.wasm`);
type W = { __spoolroomPrepare?: { addShape(k: string): void; getSnapshot(): { state: { selection: string[] } } } };

test("tablet: touch selection, finger-sized controls, slicing to Preview and download", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(400_000);
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.addShape("cube"));
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  // Finger-sized targets on the visible Studio buttons.
  const small = await page.locator('[data-testid="studio"] button:visible').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 35.5).length);
  expect(small).toBe(0);

  // A tap on the model selects it.
  await page.evaluate(() => (window as unknown as { __spoolroomPrepare?: { select(id: string | null): void } }).__spoolroomPrepare!.select?.(null as never));
  const box = (await page.locator('[data-testid="studio"] canvas').first().boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().state.selection.length)).toBe(1);

  // Slicing is offered and labelled untested on tablets (the inspector starts collapsed below 1280 px).
  if (await page.getByRole("button", { name: "Show inspector" }).isVisible().catch(() => false)) await page.getByRole("button", { name: "Show inspector" }).tap();
  await expect(page.getByTestId("slice-browser-untested")).toContainText("tablets");
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await expect(page.getByTestId("export-confirm")).toBeVisible();
});

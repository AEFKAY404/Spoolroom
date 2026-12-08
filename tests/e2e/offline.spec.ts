/**
 * v2.9 offline use of the public slicer (production build only: the service worker isn't
 * registered in development). Online: open /slice, make slicing available offline. Then with no
 * network: reload /slice (served from this browser, still cross-origin isolated), add a model,
 * slice it on the kept engine, and download the G-code. Run with E2E_BASE_URL set to a
 * production server (npm run build && npm start).
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const ENGINE = existsSync(`public${ORCAWASM.basePath}/slicer-mt.wasm`);
type W = { __spoolroomPrepare?: { addShape(k: string): void } };

test("the public slicer works offline after 'Make slicing available offline'", async ({ page, context }) => {
  test.skip(!ENGINE || !process.env.E2E_BASE_URL, "needs the engine and a production server (E2E_BASE_URL)");
  test.setTimeout(400_000);
  await page.goto("/slice");
  await page.waitForFunction(() => navigator.serviceWorker?.ready.then(() => true));
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.addShape("cube"));
  await page.getByTestId("offline-keep").click();
  await expect(page.getByTestId("offline-ready")).toBeVisible({ timeout: 180_000 });

  await context.setOffline(true);
  await page.reload();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.addShape("cube"));
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  expect(dl.suggestedFilename()).toMatch(/\.gcode$/);
  await context.setOffline(false);
});

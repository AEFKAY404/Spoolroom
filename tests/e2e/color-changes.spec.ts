/**
 * v2.7.1 colour changes by height on a manual-change printer (the default Sovol SV06: M600):
 * add one on the layer rail, re-slice, see it in Preview, Budget and the download confirmation,
 * check the downloaded G-code (one M600 at that layer, no tool commands), undo it.
 */
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const ENGINE = existsSync(`public${ORCAWASM.basePath}/slicer-mt.wasm`);
type W = { __spoolroomPrepare?: { addShape(k: string): void; undo(): void; getSnapshot(): { state: { plates: { colors?: { start: string; changes: { z: number; color: string }[] } }[] } } } };
const colors = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().state.plates[0].colors ?? null);

test("filament change at a chosen layer: rail, re-slice, Preview, Budget, download, undo", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(400_000);
  page.on("dialog", (d) => d.accept());
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.addShape("cube"));
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();

  // Show layers up to 50 and add a change there.
  await expect(page.getByTestId("layer-rail")).toBeVisible();
  await page.getByTestId("layer-readout").click();
  await page.getByTestId("layer-to").fill("50");
  await page.getByTestId("layer-to").press("Enter");
  await page.getByTestId("color-change-add").click();
  await expect(page.getByTestId("color-change-editor")).toBeVisible();
  const c1 = await colors(page);
  expect(c1?.changes).toHaveLength(1);
  const z = c1!.changes[0].z;
  expect(z).toBeGreaterThan(5);
  await expect(page.getByTestId("color-marker")).toHaveCount(1);

  // The slice is now out of date: slice again with the change.
  await page.getByTestId("reslice").click();
  // The previous result stays on screen until the new one arrives: wait for the new one.
  await expect(page.getByTestId("reslice")).toHaveCount(0, { timeout: 300_000 });
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  await page.getByRole("radio", { name: "Filament", exact: true }).click();
  await expect(page.getByTestId("legend-filament")).toContainText(`from ${z.toFixed(2)} mm`);
  await expect(page.getByTestId("legend-interventions")).toContainText("1 manual swap");
  await expect(page.getByTestId("budget-color")).toHaveCount(2);
  await expect(page.getByTestId("budget-swaps")).toContainText("1 manual swap (M600)");

  // The download names the pause; the file has exactly one M600, at that layer, and no tool command.
  await page.getByTestId("download-gcode").click();
  await expect(page.getByTestId("export-swaps")).toContainText(`${z.toFixed(2)} mm`);
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const g = readFileSync((await dl.path())!, "utf8");
  expect(g.match(/^M600\b/gm)).toHaveLength(1);
  expect(g).not.toMatch(/^T\d/m);
  const before = g.slice(0, g.search(/^M600\b/m));
  expect(Number(/;Z:([\d.]+)\s*$/.exec(before.trimEnd().split("\n").filter((l) => l.startsWith(";Z:")).pop() ?? "")?.[1])).toBeCloseTo(z, 2);

  // Undo removes it (one step).
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.undo());
  expect(await colors(page)).toBeNull();
});

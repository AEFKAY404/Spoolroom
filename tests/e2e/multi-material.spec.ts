/**
 * v2.7.2 automatic multi-material on a qualified two-extruder printer (Volumic EXO42 IDRE): load two
 * materials, put the second object on material 2, slice, see Preview by material, Budget per
 * material and purge, Lab's purge comparison, download (both tools, each heated), undo.
 */
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const ENGINE = existsSync(`public${ORCAWASM.basePath}/slicer-mt.wasm`);
type Snap = { state: { plates: { materials?: { slots: unknown[] } }[]; entities: { id: string; kind: string; role?: string; slot?: number }[] } };
type W = { __spoolroomPrepare?: { addShape(k: string): void; undo(): void; select(id: string): void; getSnapshot(): Snap } };
const snap = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot());

test("two materials on a qualified dual-extruder printer: assign, slice, Preview, Budget, Lab, download, undo", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(500_000);
  page.on("dialog", (d) => d.accept());
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);

  await page.evaluate(() => { const s = (window as unknown as W).__spoolroomPrepare!; s.addShape("cube"); s.addShape("cube"); });
  await expect.poll(async () => (await snap(page)).state.entities.filter((e) => e.kind === "mesh" && !e.role).length).toBe(2);

  // The printer: Volumic EXO42 IDRE (two tool heads, qualified for several materials).
  await page.getByTestId("machine-button").click();
  await page.getByTestId("browse-printers").click();
  const sel = page.getByTestId("printer-selector");
  await expect(sel.getByTestId("printer-row").first()).toBeVisible({ timeout: 30_000 });
  await sel.getByTestId("printer-search").fill("EXO42 IDRE");
  await sel.locator('[data-printer="exo42-idre-0.4-nozzle"]').click();
  await expect(page.getByTestId("machine-button")).toContainText("EXO42", { timeout: 30_000 });


  // Two materials, the second object on material 2 (from its own panel).
  await page.getByTestId("materials-enable").click();
  await expect(page.getByTestId("material-2")).toBeVisible();
  const second = (await snap(page)).state.entities.filter((e) => e.kind === "mesh" && !e.role)[1].id;
  await page.evaluate((id) => (window as unknown as W).__spoolroomPrepare!.select(id), second);
  await page.getByTestId("slot-2").click();
  expect((await snap(page)).state.entities.find((e) => e.id === second)?.slot).toBe(2);

  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 400_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();

  // Preview by material and Budget per material, from the G-code.
  await page.getByRole("radio", { name: "By material" }).click();
  await expect(page.getByTestId("legend-tools")).toBeVisible();
  await expect(page.getByTestId("legend-tool-changes")).toContainText("tool change");
  await expect(page.getByTestId("budget-material")).toHaveCount(2);
  await expect(page.getByTestId("budget-purge")).toContainText("%");

  // Lab offers the purge comparison that acts on this printer (prime volume), not changer flushing.
  await page.getByTestId("open-lab").click();
  const options = await page.getByTestId("lab-param").locator("option").allTextContents();
  expect(options).toContain("Purge: prime per tool change");
  expect(options).not.toContain("Purge: flush multiplier");
  await page.getByTestId("lab-close").click();

  // The download uses both tools, each heated to its own material's temperature; no overflowed values.
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const g = readFileSync((await dl.path())!, "utf8");
  expect(g).toMatch(/^T1\b/m);
  // Each tool's temperature: this printer's START_PRINT macro is passed both (EXTRUDER, EXTRUDER1).
  const m = /^START_PRINT .*EXTRUDER=(\d+) EXTRUDER1=(\d+)/m.exec(g);
  expect(m).not.toBeNull();
  expect(g).not.toMatch(/E-?\d{8,}/);

  // Undo the assignment (one step).
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.undo());
  expect((await snap(page)).state.entities.find((e) => e.id === second)?.slot).toBeUndefined();
});

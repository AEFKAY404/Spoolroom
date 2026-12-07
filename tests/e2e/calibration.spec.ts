/**
 * v2.3: guided calibration from an empty Studio — create a temperature tower plate, slice it
 * (each temperature change once, at its height, checked by the G-code checks), then apply the
 * chosen block to the settings. Everything stays on this device.
 */
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const ENGINE = existsSync("public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm");
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[]; state: { plates: { name: string; calibration?: unknown }[] } } } };

test("temperature tower: create, slice with the changes at their heights, apply the chosen block", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("empty-calibrate").click({ timeout: 120_000 });
  const dialog = page.getByTestId("calibration-dialog");
  await expect(dialog).toBeVisible();
  // Out-of-range values are refused before anything is created.
  await page.getByTestId("calibration-start").fill("400");
  await expect(page.getByTestId("calibration-error")).toBeVisible();
  await expect(page.getByTestId("calibration-create")).toBeDisabled();
  await page.getByTestId("calibration-start").fill("230");
  await page.getByTestId("calibration-end").fill("210");
  await page.getByTestId("calibration-step").fill("5");
  await expect(page.getByTestId("calibration-values")).toContainText("230 · 225 · 220 · 215 · 210");
  await page.getByTestId("calibration-create").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().state.plates.filter((p) => p.calibration).length)).toBe(1);
  await expect(page.getByTestId("calibration-card")).toContainText("Temperature tower");

  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const gcode = readFileSync((await dl.path())!, "utf8");
  for (const t of [225, 220, 215, 210]) expect(gcode.split("\n").filter((l) => l.trim() === `M104 S${t}`).length).toBe(1);
  expect(gcode).toMatch(/^M109 S230/m);

  // Back in Prepare: choose block 3 (220 °C) and apply it.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("calibration-segment").nth(2).click();
  await expect(page.getByTestId("calibration-change")).toContainText("→ 220");
  await page.getByTestId("calibration-apply").click();
  await page.getByTestId("summary-quality").click();
  await page.getByTestId("settings-mode").getByRole("radio", { name: "Custom" }).click();
  await page.getByTestId("settings-search").fill("nozzle temperature");
  await expect(page.getByTestId("set-nozzleTemp")).toHaveValue("220");
  expect(bodies).toEqual([]);
  expect(errors).toEqual([]);
});

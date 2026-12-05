/**
 * v2.4 Universal G-code Inspector: an imported PrusaSlicer file is described with evidence labels,
 * checked for structure, optionally against a printer, and never offered as a Spoolroom slice.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

test("an imported PrusaSlicer file: embedded vs derived values, generic and printer checks, inspection only", async ({ page }) => {
  test.setTimeout(180_000);
  const path = join(tmpdir(), "spoolroom-inspector-bracket.gcode");
  writeFileSync(path, gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cad-bracket-pla.gcode.gz")));
  await page.goto("/slice");
  await page.getByTestId("studio-file-input").setInputFiles(path);
  const ins = page.getByTestId("gcode-inspector");
  await expect(ins).toBeVisible({ timeout: 120_000 });
  await expect(ins.getByTestId("inspector-imported")).toContainText("inspection only");
  await expect(ins.locator('[data-testid="inspector-fact"][data-key="slicer"]')).toContainText("PrusaSlicer");
  await expect(ins.locator('[data-testid="inspector-fact"][data-key="time"]')).toHaveAttribute("data-evidence", "embedded");
  await expect(ins.locator('[data-testid="inspector-fact"][data-key="speeds"]')).toHaveAttribute("data-evidence", "derived");
  await ins.getByTestId("inspector-use-printer").check();
  await expect(ins.getByTestId("inspector-printer-checks")).toContainText("Sovol SV06");
  await expect(page.getByTestId("download-gcode")).toHaveCount(0);
});

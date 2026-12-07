/**
 * v1.7.0: an OrcaSlicer user preset imported in the browser becomes a custom printer that slices
 * with its own resolved settings, through the same checks and experimental download as catalog
 * printers. Nothing is uploaded; the profile lives in this browser and exports as a file.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";

const ENGINE = existsSync(join(process.cwd(), "public/engines/orcawasm/2.4.2-patch29-sr1/slicer-mt.wasm"));
const STL = "tests/fixtures/models/realworld/openscad-bracket-binary.stl";
const ORCA = ["my-ender.json", "my-pla.json", "my-pva.json"].map((f) => `tests/fixtures/orca/${f}`);
type W = { __spoolroomStudio?: { preview(): { sha256: string } | null }; __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } };

async function openSelector(page: Page) {
  await page.getByTestId("machine-button").click();
  await page.getByTestId("browse-printers").click();
  await expect(page.getByTestId("printer-selector")).toBeVisible();
}

test("import OrcaSlicer presets → custom printer → slice → experimental download; edits invalidate; unsafe edits block; export", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles([STL]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);

  // Import: a user machine preset inheriting a catalog printer, a user PLA, and a PVA Spoolroom doesn't slice.
  await openSelector(page);
  await page.getByTestId("custom-import").click();
  await page.getByTestId("import-file-input").setInputFiles(ORCA);
  const report = page.getByTestId("import-report");
  await expect(report).toHaveAttribute("data-usable", "yes", { timeout: 30_000 });
  await expect(report).toContainText("Printer: My Ender-3 V3 SE (based on Creality Ender-3 V3 SE 0.4 nozzle)");
  await expect(report).toContainText("post_process, print_host removed");
  await expect(report).toContainText("My PVA");
  await page.getByTestId("import-save").click();
  await expect(page.getByTestId("printer-selector")).toHaveCount(0);
  await expect(page.getByTestId("slicing-printer")).toContainText("My Ender-3 V3 SE", { timeout: 30_000 });

  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
  const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
  await page.getByTestId("download-gcode").click();
  await expect(page.getByTestId("export-validation")).toContainText("Not physically validated on the My Ender-3 V3 SE");
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const bytes = readFileSync((await dl.path())!);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(shown!.sha256);
  const text = bytes.toString("utf8");
  expect(text).toMatch(/^G28/m);
  expect(text).toMatch(/; retraction_length = 0\.9\b/);
  expect(text).toMatch(/; nozzle_temperature = 215\b/);
  expect(text).not.toMatch(/upload\.sh|192\.168/);

  // Edit: a new revision makes the G-code outdated; a forbidden command blocks the printer.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await openSelector(page);
  const row = page.getByTestId("custom-row").first();
  await row.getByTestId("custom-edit").click();
  const ed = page.getByTestId("profile-editor");
  await ed.getByTestId("profile-advanced").locator("summary").click();
  const start = ed.getByTestId("profile-start-gcode");
  const original = await start.inputValue();
  await start.fill(`${original}\nM500`);
  await expect(ed.getByTestId("profile-issues")).toContainText("M500");
  await ed.getByTestId("profile-save").click();
  await expect(row).toHaveAttribute("data-status", "unsupported");
  await expect(row.getByTestId("custom-choose")).toBeDisabled();
  await row.getByTestId("custom-edit").click();
  await ed.getByTestId("profile-advanced").locator("summary").click();
  await ed.getByTestId("profile-start-gcode").fill(original);
  await ed.getByTestId("profile-name").fill("My Ender-3 V3 SE tuned");
  await ed.getByTestId("profile-save").click();
  await expect(row).toHaveAttribute("data-status", "experimental");
  await row.getByTestId("custom-choose").click();
  await expect(page.getByTestId("slicing-printer")).toContainText("tuned", { timeout: 30_000 });
  await expect(page.getByTestId("slice-outdated")).toBeVisible({ timeout: 30_000 });

  // Export: the profile only.
  await openSelector(page);
  const [ex] = await Promise.all([page.waitForEvent("download"), page.getByTestId("custom-row").first().getByTestId("custom-export").click()]);
  const doc = JSON.parse(readFileSync((await ex.path())!, "utf8"));
  expect(doc).toMatchObject({ kind: "spoolroom-printer-profile", schema: 1, profile: { name: "My Ender-3 V3 SE tuned" } });
  expect(JSON.stringify(doc)).not.toMatch(/openscad|post_process|print_host/);
  expect(bodies).toEqual([]);
});

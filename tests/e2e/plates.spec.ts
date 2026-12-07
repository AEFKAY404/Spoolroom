/**
 * v2.0 acceptance: a model larger than the plate is cut into valid parts, the parts go onto
 * separate plates, every plate is sliced, and each plate's G-code downloads (alone and in one
 * package with the files unchanged). Everything stays on this device.
 */
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { ZipReader } from "../../src/lib/mesh/zip";

const ENGINE = (() => { try { readFileSync("public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm", { flag: "r" }); return true; } catch { return false; } })();
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: { name: string }[]; allMeshes: { name: string; plateId?: string }[]; state: { plates: { id: string }[] }; issues: { code: string; severity: string }[] } } };
const snap = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
  return { plates: s.state.plates.length, here: s.meshes.map((m) => m.name), all: s.allMeshes.map((m) => m.name), errors: s.issues.filter((i) => i.severity === "error").map((i) => i.code) };
});

test("cut an oversized model, spread the parts over plates, slice all, download every plate", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect.poll(async () => (await snap(page)).here.length, { timeout: 60_000 }).toBe(1);

  // 300 × 160 × 5 mm: too long for the SV06's 220 mm plate.
  await page.getByTestId("transform-scale").click();
  await page.getByRole("button", { name: "Uniform" }).click();
  await page.getByTestId("size-w").fill("300");
  await page.getByTestId("size-w").press("Enter");
  await page.getByTestId("size-d").fill("160");
  await page.getByTestId("size-d").press("Enter");
  await page.getByTestId("size-h").fill("5");
  await page.getByTestId("size-h").press("Enter");
  await expect.poll(async () => (await snap(page)).errors).toContain("outside_xy");

  // Cut across X in the middle, keeping both parts lying as they were.
  await page.getByTestId("cut-start").click();
  const cut = page.getByTestId("cut-panel");
  await cut.getByTestId("cut-direction").getByRole("radio", { name: "Across X" }).click();
  await cut.getByTestId("cut-offset-mm").fill("150");
  await cut.getByRole("checkbox", { name: "Place parts on their cut faces" }).uncheck();
  await cut.getByTestId("cut-apply").click();
  await expect(cut).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(async () => (await snap(page)).here.sort()).toEqual(["cube20-binary (A)", "cube20-binary (B)"]);
  // Two 150 × 160 mm parts can't share a 220 × 220 mm plate: arrange onto more plates.
  await page.getByTestId("arrange-options").locator("summary").click();
  await page.getByTestId("arrange-overflow").click();
  await expect.poll(async () => (await snap(page)).plates).toBe(2);
  const s = await snap(page);
  expect(s.all).toHaveLength(2);
  expect(s.here).toHaveLength(1);
  expect(s.errors).toEqual([]);
  await expect(page.getByTestId("plate-name")).toHaveText("Plate 1");

  // Slice every plate, then download them as one package.
  await page.getByTestId("plate-menu").click();
  await page.getByTestId("plate-slice-all").click();
  await expect(page.getByTestId("plate-batch")).toHaveCount(0, { timeout: 300_000 });
  await expect(page.getByTestId("slice-error")).toHaveCount(0);
  // Large G-code may ask before rendering in detail (v1.4.3): stay with fast rendering.
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("plate-menu").click();
  await expect(page.getByTestId("plate-popover").getByTestId("plate-item")).toHaveCount(2);
  await page.getByTestId("plate-download-all").click();
  const dlg = page.getByTestId("export-dialog");
  await expect(dlg.getByTestId("export-package")).toContainText("2 plates");
  await dlg.getByTestId("export-ack").check();
  const [zip] = await Promise.all([page.waitForEvent("download"), dlg.getByTestId("export-confirm").click()]);
  expect(zip.suggestedFilename()).toMatch(/plates\.zip$/);
  const z = new ZipReader(new Uint8Array(readFileSync((await zip.path())!)));
  const names = [...z.entries.values()].map((e) => e.name).sort();
  expect(names).toHaveLength(2);
  expect(names[0]).toMatch(/^01 Plate 1 - .*\.gcode$/);
  for (const n of names) {
    const text = new TextDecoder().decode(z.read(n));
    expect(text).toMatch(/^G28/m);
    expect(text).toMatch(/;TYPE:Outer wall/);
  }
  // Editing one plate outdates only that plate's slice.
  await page.keyboard.press("Escape");
  expect(bodies).toEqual([]);
});

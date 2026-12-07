/**
 * v2.5 projects: build a two-plate project (model, shape, support volume, custom settings, a
 * slice), export it, reload Studio, open it — geometry, plates, volumes and settings survive; the
 * slice is restored only while nothing changed; download works; editing makes it out of date.
 * Then autosave recovery and a recipe round trip. Nothing leaves the device.
 */
import { existsSync, readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";

const ENGINE = existsSync("public/engines/orcawasm/2.4.2-patch29/slicer-mt.wasm");
type Snap = { meshes: { name: string }[]; allMeshes: unknown[]; allVolumes: { role: string }[]; state: { plates: unknown[] } };
type W = { __spoolroomPrepare?: { getSnapshot(): Snap } };
const snap = (page: Page) => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot()).then((s) => ({ plates: s.state.plates.length, objects: s.allMeshes.length, volumes: s.allVolumes.map((v) => v.role) }));

async function setInfill(page: Page, v: string) {
  await page.getByTestId("summary-strength").click();
  await page.getByTestId("set-infillDensity").fill(v);
  await page.getByTestId("set-infillDensity").press("Enter");
  await page.keyboard.press("Escape");
}

test("project: save, reload, reopen, slice validity, recovery and recipes", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(420_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD" && !r.url().includes("__nextjs")) bodies.push(`${r.method()} ${r.url()}`); });
  page.on("dialog", (d) => d.accept());
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/tee_overhang.stl");
  await expect.poll(() => snap(page).then((s) => s.objects), { timeout: 60_000 }).toBe(1);
  await page.getByTestId("object-list").getByRole("button", { name: "tee_overhang", exact: true }).click();
  await page.getByTestId("add-support-volume").selectOption("support-blocker|cube");
  await setInfill(page, "35");
  // A second plate with a cube.
  await page.evaluate(() => { const st = (window as unknown as { __spoolroomPrepare: { addPlate(): void; addShape(k: string): void } }).__spoolroomPrepare; st.addPlate(); st.addShape("cube"); });
  await expect.poll(() => snap(page)).toEqual({ plates: 2, objects: 2, volumes: ["support-blocker"] });
  await expect(page.getByTestId("project-dirty")).toBeVisible();
  // Slice plate 2 (its slice goes into the project).
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();

  // Save (this browser's library) and export a file.
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("project-dirty")).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId("project-button").click();
  await page.getByTestId("project-export").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-project-confirm").click()]);
  const path = await dl.path();
  expect(readFileSync(path!).subarray(0, 2).toString()).toBe("PK");

  // Reload Studio and open the file.
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("project-file-input").setInputFiles(path!);
  await expect.poll(() => snap(page), { timeout: 60_000 }).toEqual({ plates: 2, objects: 2, volumes: ["support-blocker"] });
  await expect(page.getByTestId("project-name")).toHaveText("Untitled project");
  await expect(page.getByTestId("summary-strength")).toContainText("35%");
  // Plate 2's slice is current again (checks re-run) and downloadable.
  await expect(page.getByTestId("plate-bar").getByTestId("plate-menu")).toBeVisible();
  await page.getByTestId("plate-menu").click();
  await expect(page.getByTestId("plate-item").nth(1)).toHaveAttribute("data-status", "current", { timeout: 60_000 });
  await page.getByTestId("plate-item").nth(1).click();
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [g] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  expect(readFileSync((await g.path())!, "utf8")).toMatch(/^;TYPE:Outer wall/m);
  // Changing a setting makes it out of date.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await setInfill(page, "20");
  await page.getByTestId("plate-menu").click();
  await expect(page.getByTestId("plate-item").nth(1)).toHaveAttribute("data-status", "outdated");
  await page.keyboard.press("Escape");

  // Recipe round trip: export, change, apply after confirming.
  await setInfill(page, "35");
  await page.getByTestId("project-button").click();
  const [rd] = await Promise.all([page.waitForEvent("download"), page.getByTestId("recipe-export").click()]);
  const recipePath = (await rd.path())!;
  expect(readFileSync(recipePath, "utf8")).not.toMatch(/positions|gcode|household/i);
  await setInfill(page, "10");
  await page.getByTestId("recipe-file-input").setInputFiles({ name: "r.spoolrecipe", mimeType: "application/json", buffer: readFileSync(recipePath) });
  await expect(page.getByTestId("recipe-changes")).toContainText("Infill density");
  await page.getByTestId("recipe-apply").click();
  await expect(page.getByTestId("summary-strength")).toContainText("35%");

  // Autosave and recovery after a reload.
  await page.getByTestId("project-button").click();
  await page.getByTestId("autosave-toggle").check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(4000);
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await expect(page.getByTestId("recovery")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("recovery-restore").click();
  await expect.poll(() => snap(page), { timeout: 60_000 }).toEqual({ plates: 2, objects: 2, volumes: ["support-blocker"] });
  // Turning autosave off removes its data.
  await page.getByTestId("project-button").click();
  await page.getByTestId("autosave-toggle").uncheck();
  expect(bodies).toEqual([]);
});

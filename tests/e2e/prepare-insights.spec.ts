/**
 * v1.8.0 model preparation: overhang view (follows rotation and the threshold), Auto orient
 * (preview → apply → undo), mesh health and repair (explain → apply → undo), and printability
 * feedback that separates geometry facts from estimates. Everything runs on this device.
 */
import { type Page, expect, test } from "@playwright/test";
import sharp from "sharp";

type W = {
  __spoolroomStudio?: { engine: { frameBounds(b: unknown, p: string): void } };
  __spoolroomPrepare?: { getSnapshot(): { meshes: { assetId: string; transform: { rotationDeg: number[] } }[]; bounds: Map<string, unknown> } };
};
const snap = (page: Page) => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.map((m) => ({ asset: m.assetId, rot: m.transform.rotationDeg })));

async function importModel(page: Page, file: string, count: number) {
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles(file);
  await expect.poll(async () => (await snap(page)).length, { timeout: 60_000 }).toBe(count);
}

/** Frames the model from the front at its own mid-height, where downward-and-forward faces are visible. */
const fromFront = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
  (window as unknown as W).__spoolroomStudio!.engine.frameBounds([...s.bounds.values()][0], "front");
});

/** Share of viewport pixels in the overhang colour (hue ≈ 330°, saturated); numeric only. */
async function overhangPixels(page: Page) {
  await page.waitForTimeout(400);
  const png = await page.locator("canvas").first().screenshot();
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 60 || max - min < 0.35 * max || r !== max) continue;
    let h = (g - b) / (max - min);
    h = ((h * 60) + 360) % 360;
    if (h > 300 || h < 0) n++;
  }
  return n / (info.width * info.height);
}

test("overhangs, Auto orient, mesh health, repair and printability feedback — locally, with Undo", async ({ page }) => {
  test.setTimeout(240_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error") console.log("console error:", m.text().slice(0, 600)); });
  page.on("pageerror", (e) => console.log("page error:", e.message.slice(0, 600)));
  await page.goto("/slice");
  // An inverted pyramid: point on the plate, sides leaning 56° from vertical.
  await importModel(page, "tests/fixtures/models/defects/inverted-pyramid.stl", 1);
  const ready = page.getByTestId("print-readiness");
  await expect(ready.locator('[data-testid="observation"][data-id="overhang"]')).toHaveAttribute("data-kind", "estimate");
  await expect(ready.locator('[data-testid="observation"][data-id="contact"]')).toHaveAttribute("data-kind", "estimate");
  await expect(ready.getByTestId("fix-auto-orient")).toBeVisible();

  // Overhang view (View menu): drawn past 45°, gone past 70° (the sides lean 56°).
  await fromFront(page);
  const solid = await overhangPixels(page);
  await page.getByTestId("view-options").click();
  await page.getByTestId("view-popover").getByRole("radio", { name: "Overhangs" }).click();
  await page.getByTestId("view-options").click();
  await expect(page.getByTestId("overhang-legend")).toBeVisible();
  const at45 = await overhangPixels(page);
  await page.getByTestId("overhang-threshold").fill("70");
  const at70 = await overhangPixels(page);
  expect(at45).toBeGreaterThan(Math.max(0.01, solid * 5));
  expect(at70).toBeLessThan(at45 / 5);
  await page.getByTestId("overhang-threshold").fill("45");
  // The estimate follows the threshold too.
  await expect(ready.locator('[data-testid="observation"][data-id="overhang"]')).toContainText("45°");

  // Auto orient: proposes, previews, applies as one undo step; the view follows the rotation.
  const rot0 = (await snap(page))[0].rot;
  await page.getByTestId("prepare-tools").getByRole("button", { name: "Auto orient" }).click();
  const panel = page.getByTestId("orient-panel");
  await panel.getByTestId("orient-supports").click();
  await expect(panel.getByTestId("orient-apply")).toBeEnabled({ timeout: 30_000 });
  await expect(panel.getByTestId("orient-m-support")).toContainText("→");
  await expect(panel.getByTestId("orient-m-contact")).toContainText("→");
  await expect(panel).toContainText("not a guaranteed best orientation");
  await panel.getByTestId("orient-apply").click();
  await expect(panel).toHaveCount(0);
  expect((await snap(page))[0].rot).not.toEqual(rot0);
  // Base down: no overhang and full bed contact.
  await expect(ready.locator('[data-testid="observation"][data-id="overhang"]')).toHaveCount(0, { timeout: 10_000 });
  await expect(ready.locator('[data-testid="observation"][data-id="contact"]')).toHaveCount(0);
  await fromFront(page);
  expect(await overhangPixels(page)).toBeLessThan(at45 / 5);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await snap(page))[0].rot).toEqual(rot0);
  // Cancel leaves the object as it was.
  await page.getByTestId("prepare-tools").getByRole("button", { name: "Auto orient" }).click();
  await expect(panel.getByTestId("orient-apply")).toBeEnabled({ timeout: 30_000 });
  await panel.getByTestId("orient-cancel").click();
  expect((await snap(page))[0].rot).toEqual(rot0);

  // A damaged cube: a hole, a reversed face, a duplicate → explained, repaired, undoable.
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("clear-plate").click();
  await importModel(page, "tests/fixtures/models/defects/open-cube.stl", 1);
  await expect(ready.locator('[data-testid="observation"][data-id="open"]')).toHaveAttribute("data-kind", "geometry");
  await expect(ready.locator('[data-testid="observation"][data-id="normals"]')).toBeVisible();
  // Preflight (v2.4): the plate's list classifies the hole as a geometry defect and shows where it is.
  await expect(page.getByTestId("preflight-summary")).toContainText("geometry defect");
  await page.getByTestId("preflight-chip").click();
  const hole = page.getByTestId("preflight-panel").locator('[data-testid="preflight-item"][data-key$=":open"]');
  await expect(hole).toHaveAttribute("data-class", "defect");
  await hole.getByTestId("preflight-show").click();
  await expect(hole).toHaveAttribute("data-focused", "true");
  await page.getByTestId("preflight-chip").click();
  const asset0 = (await snap(page))[0].asset;
  await ready.getByTestId("fix-repair").first().click();
  const rp = ready.getByTestId("repair-panel");
  await expect(rp.getByTestId("repair-changes")).toContainText("Fill 1 small hole");
  await expect(rp.getByTestId("repair-changes")).toContainText("Remove 1 duplicate face");
  await expect(rp.getByTestId("repair-changes")).toContainText("Flip");
  await rp.getByTestId("repair-apply").click();
  await expect(ready.locator('[data-testid="observation"][data-id="open"]')).toHaveCount(0);
  await expect(ready.locator('[data-testid="observation"][data-id="normals"]')).toHaveCount(0);
  await expect(page.getByTestId("object-size")).toContainText("20.00 × 20.00 × 20.00 mm");
  expect((await snap(page))[0].asset).not.toBe(asset0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await snap(page))[0].asset).toBe(asset0);
  await expect(ready.locator('[data-testid="observation"][data-id="open"]')).toBeVisible();
  // Details hold the technical counts.
  await page.getByTestId("object-details").locator("summary").click();
  await expect(page.getByTestId("mesh-details")).toContainText("Duplicate faces");
  expect(bodies).toEqual([]);
});

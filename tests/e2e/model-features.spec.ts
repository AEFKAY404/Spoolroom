/**
 * v2.6 engine model: an object with a negative volume and a modifier, its own wall count, a
 * height range, automatic layer heights and painted supports — sliced on the real engine,
 * downloaded, saved as a project and reopened with everything intact; Undo works for painting.
 * Engine output itself is verified by scripts/slicer/model-contract-check.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";

const ENGINE = existsSync(`public${ORCAWASM.basePath}/slicer-mt.wasm`) && ORCAWASM.modelContract;
type Ent = { id: string; role?: string; overrides?: Record<string, unknown>; ranges?: unknown[]; layerProfile?: number[]; paint?: { support?: Uint8Array } };
type W = { __spoolroomPrepare?: { getSnapshot(): { allMeshes: Ent[]; allVolumes: Ent[] }; addShape(k: string): void; undo(): void } };
const model = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
  const o = s.allMeshes[0];
  return {
    roles: s.allVolumes.map((v) => v.role).sort(), overrides: o?.overrides ?? null, ranges: o?.ranges?.length ?? 0,
    profile: (o?.layerProfile?.length ?? 0) > 4, painted: o?.paint?.support ? Array.from(o.paint.support).filter((x) => x).length : 0,
  };
});

test("parts, modifiers, per-object settings, ranges, layer heights and painting: slice, save, reopen", async ({ page }) => {
  test.skip(!ENGINE, "the v2.6 engine isn't fetched");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD" && !r.url().includes("__nextjs")) bodies.push(`${r.method()} ${r.url()}`); });
  page.on("dialog", (d) => d.accept());
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.addShape("cube"));
  await page.getByTestId("object-list").getByRole("button").first().click();

  // Inside the object: a negative cylinder and a modifier box with denser infill.
  await page.getByTestId("add-volume").selectOption("negative-volume|cylinder");
  await expect(page.getByTestId("volume-panel")).toBeVisible();
  await page.getByTestId("object-list").getByRole("button").first().click();
  await page.getByTestId("add-volume").selectOption("modifier|cube");
  await page.getByTestId("volume-overrides-add").selectOption("infillDensity");
  await page.getByTestId("override-infillDensity").fill("80");
  await page.getByTestId("override-infillDensity").press("Enter");
  // The object: 5 walls, a height range, automatic layer heights.
  await page.getByTestId("object-list").getByRole("button").first().click();
  await page.getByTestId("object-settings").locator("summary").click();
  await page.getByTestId("object-overrides-add").selectOption("wallLoops");
  await page.getByTestId("override-wallLoops").fill("5");
  await page.getByTestId("override-wallLoops").press("Enter");
  await expect(page.getByTestId("object-settings")).toContainText("1 changed");
  await page.getByTestId("object-ranges").locator("summary").click();
  await page.getByTestId("add-range").click();
  await page.getByTestId("range-overrides-add").selectOption("infillDensity");
  await page.getByTestId("object-layers").locator("summary").click();
  await page.getByTestId("layer-auto").click();
  await expect(page.getByTestId("layer-count")).toBeVisible();

  // Paint supports on the face under the pointer; Undo removes the stroke, Redo is the shortcut's pair.
  await page.getByTestId("paint-support").click();
  await expect(page.getByTestId("paint-panel")).toBeVisible();
  const box = (await page.getByTestId("studio-canvas").boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 15, cy + 5, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => model(page).then((m) => m.painted)).toBeGreaterThan(0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => model(page).then((m) => m.painted)).toBe(0);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 15, cy + 5, { steps: 5 });
  await page.mouse.up();
  await page.getByTestId("paint-done").click();
  const before = await model(page);
  expect(before).toMatchObject({ roles: ["modifier", "negative-volume"], overrides: { wallLoops: 5 }, ranges: 1, profile: true });
  expect(before.painted).toBeGreaterThan(0);

  // Slice on the engine, download.
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [g] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  expect(readFileSync((await g.path())!, "utf8")).toMatch(/^;TYPE:Outer wall/m);

  // Save as a file, reload, reopen: everything is back.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("project-button").click();
  await page.getByTestId("project-export").click();
  const [p] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-project-confirm").click()]);
  const file = (await p.path())!;
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("project-file-input").setInputFiles(file);
  await expect.poll(() => model(page), { timeout: 60_000 }).toEqual(before);
  expect(bodies).toEqual([]);
});

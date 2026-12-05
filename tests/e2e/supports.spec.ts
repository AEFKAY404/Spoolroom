/**
 * v2.1: a support blocker volume placed on an object changes the generated supports and is never
 * printed; Preview isolates supports. Everything stays on this device.
 */
import { existsSync, readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";

const ENGINE = existsSync("public/engines/orcawasm/2.4.2-patch29/slicer-mt.wasm");
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[]; volumes: { role: string }[] } } };

async function sliceAndDownload(page: Page) {
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  return readFileSync((await dl.path())!, "utf8");
}

test("a support blocker removes supports and is never printed; Preview isolates supports", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/tee_overhang.stl");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
  // Supports on (Recommended keeps only the basic switch and style).
  await page.getByTestId("summary-supports").click();
  await page.getByTestId("set-supportEnabled").click();
  await expect(page.getByTestId("set-supportEnabled")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("set-treeBranchAngle")).toHaveCount(0);
  await page.getByTestId("object-list").getByRole("button", { name: "tee_overhang", exact: true }).click();

  // A blocker box over the whole object.
  await page.getByTestId("add-support-volume").selectOption("support-blocker|cube");
  await expect(page.getByTestId("volume-panel")).toBeVisible();
  await expect(page.getByTestId("volume-item")).toHaveAttribute("data-role", "support-blocker");
  await page.getByTestId("transform-scale").click();
  await page.getByTestId("size-w").fill("120");
  await page.getByTestId("size-w").press("Enter");
  const blocked = await sliceAndDownload(page);
  expect(blocked).not.toMatch(/^;TYPE:Support/m);
  expect(blocked).toMatch(/^;TYPE:Outer wall/m);
  // The 120 mm volume is not printed: nothing reaches as wide as it.
  const xs = [...blocked.matchAll(/^G1 X([\d.]+) Y[\d.]+ E/gm)].map((m) => Number(m[1]));
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(80);

  // Without it, the slicer supports the arms again, and Preview can show supports alone.
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("volume-item").getByRole("button", { name: /^Delete/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().volumes.length)).toBe(0);
  const supported = await sliceAndDownload(page);
  expect(supported).toMatch(/^;TYPE:Support/m);
  const iso = page.getByTestId("isolate-supports");
  await expect(iso).toBeVisible();
  await iso.click();
  await expect(iso).toHaveAttribute("aria-pressed", "true");
  expect(bodies).toEqual([]);
});

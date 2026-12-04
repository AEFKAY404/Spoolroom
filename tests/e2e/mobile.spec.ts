import { expect, test } from "@playwright/test";
import { login, gotoStudio } from "./helpers";

test("mobile navigation: bottom bar, upload action and the More sheet", async ({ page }) => {
  await login(page, "cleo@spoolroom.test");
  const nav = page.getByRole("navigation", { name: "Primary" }).last();
  await expect(nav).toBeVisible();
  // The overview fits the phone (an overflowing page makes the browser pan, and taps miss the bar).
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.innerWidth)).toBe(412);
  await nav.getByRole("link", { name: "Analyze G-code" }).click();
  await expect(page).toHaveURL(/\/register/);
  await expect(page.getByText("Drop a .gcode file here")).toBeVisible();
  await expect(page.getByText("Your file stays on your device")).toBeVisible();
  await nav.getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(/\/history/);
  // No horizontal overflow.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("mobile: a G-code file is analysed on the phone", async ({ page }) => {
  const { gunzipSync } = await import("node:zlib");
  const { readFileSync } = await import("node:fs");
  await login(page, "cleo@spoolroom.test");
  await page.goto("/register");
  await page.waitForLoadState("networkidle");
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && posts.push(r.url()));
  await page.getByTestId("file-input").setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cube20-pla-020-15infill.gcode.gz")) });
  await expect(page.getByText("How the estimate is worked out")).toBeVisible();
  await expect(page.getByText("3.8", { exact: false }).first()).toBeVisible();
  // Only the hash lookup for "printed before?" may have been sent; no submission yet.
  expect(posts.every((u) => u.includes("/register"))).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("mobile: register and sign in on a phone", async ({ page }) => {
  const { fillSignup, uniqueEmail, TEST_PASSWORD, login } = await import("./helpers");
  const email = uniqueEmail("Phone");
  await page.goto("/signup");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await fillSignup(page, "Phone", email);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.context().clearCookies();
  await login(page, email, TEST_PASSWORD);
  await expect(page).toHaveURL(/\/onboarding$|\/$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("mobile: Studio fills the screen, layers and details work by touch", async ({ page }) => {
  const { gunzipSync } = await import("node:zlib");
  const { readFileSync } = await import("node:fs");
  await login(page, "cleo@spoolroom.test");
  await gotoStudio(page, "/studio");
  await page.getByTestId("studio-file-input").setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cube20-pla-020-15infill.gcode.gz")) });
  await expect(page.getByTestId("register-print")).toBeEnabled({ timeout: 60_000 });
  const canvas = await page.getByTestId("studio-canvas").boundingBox();
  const vp = page.viewportSize()!;
  expect(canvas!.height / vp.height).toBeGreaterThan(0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("navigation", { name: "View tools" })).toHaveCount(0); // desktop toolbar not rendered
  await page.getByRole("radio", { name: "Up to" }).tap();
  await page.getByTestId("layer-slider").fill("30");
  await expect(page.getByTestId("layer-readout")).toContainText("Layer 30 / 100");
  await page.getByRole("button", { name: "Details & layers" }).tap();
  await expect(page.getByTestId("inspector-layers")).toHaveText("100");
  // With details open the model and the floating camera buttons stay visible (sheet ≤ 60 %).
  const open = await page.getByTestId("studio-canvas").boundingBox();
  expect(open!.height / vp.height).toBeGreaterThan(0.25);
  const fit = await page.getByRole("button", { name: "Fit model" }).boundingBox();
  const sheetTop = await page.getByRole("button", { name: "Hide details" }).boundingBox();
  expect(fit!.y + fit!.height).toBeLessThanOrEqual(sheetTop!.y);
  // The canvas swallows touch gestures (no page scroll/zoom from orbiting).
  expect(await page.getByTestId("studio-canvas").evaluate((el) => getComputedStyle(el).touchAction)).toBe("none");
  await page.getByRole("button", { name: "Fullscreen" }).tap();
  await expect(page.getByRole("button", { name: "Exit fullscreen" }).first()).toBeVisible();
});

test("mobile: Prepare — import, tools row, numeric transform in the sheet, no sideways scroll", async ({ page }) => {
  await login(page, "cleo@spoolroom.test");
  const engineRequests: string[] = [];
  page.on("request", (r) => { if (/\/engines\//.test(r.url())) engineRequests.push(r.url()); });
  await gotoStudio(page, "/studio?mode=prepare");
  await expect(page.getByTestId("prepare-empty")).toBeVisible();
  await page.getByTestId("model-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect(page.getByTestId("prepare-tools")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } }).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(1);
  const vp = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Objects, transform & print settings" }).tap();
  await expect(page.getByTestId("object-size")).toHaveText("20.00 × 20.00 × 20.00 mm");
  await page.getByTestId("pos-x").fill("40");
  await page.getByTestId("pos-x").press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoolroomPrepare: { getSnapshot(): { meshes: { transform: { position: number[] } }[] } } }).__spoolroomPrepare.getSnapshot().meshes[0].transform.position[0])).toBe(40);
  const canvas = await page.getByTestId("studio-canvas").boundingBox();
  expect(canvas!.height / vp.height).toBeGreaterThan(0.25); // the sheet never covers the model
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.getByTestId("transform-rotate").tap();
  await page.getByRole("button", { name: "Rotate +90° about Z" }).tap();
  await page.getByRole("button", { name: "Undo" }).tap();
  // Slicing is disabled on phones with an explanation; preparing, viewing and registering still work.
  await page.getByTestId("prep-tab-print").tap();
  await expect(page.getByTestId("slice-readiness")).toContainText(process.env.E2E_EXPECT_SLICING === "off" ? "Local slicing is coming soon." : "Slicing isn't available on phones and tablets yet");
  await expect(page.getByTestId("slice-plate-panel")).toBeDisabled();
  await expect(page.getByTestId("set-layerHeight")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  expect(engineRequests, "a phone never downloads the slicing engine").toEqual([]);
});

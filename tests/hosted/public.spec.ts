/**
 * The public Studio on a deployed Spoolroom, as an anonymous visitor (no account, no session,
 * fresh browser profile). Run separately from the authenticated hosted suites:
 *
 *   HOSTED_PUBLIC=1 HOSTED_BASE_URL=… HOSTED_SUPABASE_URL=… HOSTED_SUPABASE_PUBLISHABLE_KEY=… \
 *   HOSTED_ENGINE=enabled npx playwright test -c playwright.hosted.config.ts tests/hosted/public.spec.ts
 *
 * It creates nothing anywhere: the database's row counts are compared before and after by the
 * operator (read-only SQL), since this suite deliberately holds no database credentials.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type Page, type Request, devices, expect, test } from "@playwright/test";

const BASE = process.env.HOSTED_BASE_URL ?? "";
const SUPABASE = process.env.HOSTED_SUPABASE_URL ?? "";
const KEY = process.env.HOSTED_SUPABASE_PUBLISHABLE_KEY ?? "";
const ENGINE_ON = process.env.HOSTED_ENGINE === "enabled";
test.skip(!process.env.HOSTED_PUBLIC || !BASE || !SUPABASE || !KEY, "hosted public variables not set");

type W = {
  __spoolroomStudio?: { engine: { diagnostics(): { extrudeSegments: number; visibleSegments: number } }; preview(): { sha256: string; bytes: number } | null };
  __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } };
};
const GCODE = () => ({ name: "tee-pla-supports.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/tee-pla-supports.gcode.gz")) });

function watch(page: Page) {
  const all: Request[] = [];
  page.on("request", (r) => all.push(r));
  const origin = new URL(BASE).origin;
  return {
    supabase: () => all.filter((r) => r.url().startsWith(SUPABASE)).map((r) => r.url()),
    bodies: () => all.filter((r) => !["GET", "HEAD"].includes(r.method())).map((r) => `${r.method()} ${r.url()}`),
    offOrigin: () => all.filter((r) => !r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())).map((r) => r.url()),
    engineGets: () => all.filter((r) => /\/engines\//.test(r.url()) && r.method() === "GET").map((r) => r.url()),
  };
}
const ready = (page: Page) => expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 120_000 });

test("P1. homepage and Analyze G-code, anonymously: real G-code, toolpaths, layers; local only, no engine, no Supabase", async ({ page, context }) => {
  expect(await context.cookies()).toEqual([]);
  const net = watch(page);
  const r = await page.goto("/");
  expect(r?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`^${BASE}/?$`));
  await expect(page.getByTestId("studio-empty")).toContainText("From file to print.");
  await expect(page.getByTestId("privacy-note")).toHaveText("Your files never leave your device.");
  await expect(page.getByTestId("nav-sign-in")).toBeVisible();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByTestId("tool-analyze").click();
  await expect(page).toHaveURL(/\/analyze$/);
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
  await page.getByTestId("studio-file-input").setInputFiles(GCODE());
  await ready(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomStudio!.engine.diagnostics().extrudeSegments)).toBeGreaterThan(10_000);
  await expect(page.getByTestId("inspector-layers")).toHaveText("208");
  await page.getByRole("radio", { name: "Up to" }).click();
  await page.getByTestId("layer-slider").fill("40");
  await expect(page.getByTestId("layer-readout")).toHaveText(/Layer 40 \/ 208/);
  await expect(page.getByTestId("register-print")).toHaveCount(0);
  expect(net.supabase()).toEqual([]);
  expect(net.bodies()).toEqual([]);
  expect(net.offOrigin()).toEqual([]);
  expect(net.engineGets()).toEqual([]);
});

test("P2. Slice STL anonymously: import, slice on this device, Preview, confirmed experimental download with exact bytes; nothing uploaded", async ({ page }) => {
  test.skip(!ENGINE_ON, "this deployment doesn't serve the engine");
  test.setTimeout(600_000);
  const net = watch(page);
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("model-file-input").setInputFiles(["tests/fixtures/models/realworld/openscad-bracket-binary.stl"]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
  await page.getByTestId("prep-tab-print").click();
  await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 400_000 });
  await ready(page);
  await expect(page.getByTestId("result-weight")).toHaveText(/\d+\.\d g/, { timeout: 60_000 });
  const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
  await page.getByTestId("download-gcode").click();
  await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Sovol SV06 with PLA");
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  expect(dl.suggestedFilename()).toBe("openscad-bracket-binary.gcode");
  expect(createHash("sha256").update(readFileSync((await dl.path())!)).digest("hex")).toBe(shown!.sha256);
  for (const id of ["register-planned", "register-completed", "slice-spool"]) await expect(page.getByTestId(id)).toHaveCount(0);
  expect(net.engineGets().length).toBeGreaterThan(0);
  expect(net.supabase()).toEqual([]);
  expect(net.bodies()).toEqual([]);
  expect(net.offOrigin()).toEqual([]);
});

test("P3. private routes and data refuse anonymous access", async ({ request }) => {
  for (const path of ["/dashboard", "/register", "/studio", "/filament", "/queue", "/history", "/household", "/settings"]) {
    const r = await request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(307);
    expect(r.headers()["location"], path).toMatch(/\/login\?next=/);
  }
  const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
  for (const t of ["households", "household_members", "printers", "filament_spools", "filament_ledger", "filament_reservations", "print_jobs", "print_artifacts", "print_analysis", "profiles", "activity_log"]) {
    const r = await request.get(`${SUPABASE}/rest/v1/${t}?select=*&limit=5`, { headers: h });
    expect(r.status() === 200 ? await r.json() : [], t).toEqual([]);
  }
  expect((await request.post(`${SUPABASE}/rest/v1/print_jobs`, { headers: h, data: { name: "anon" } })).status()).toBeGreaterThanOrEqual(400);
  expect((await request.post(`${SUPABASE}/rest/v1/rpc/submit_print`, { headers: h, data: {} })).status()).toBeGreaterThanOrEqual(400);
});

test("P4. isolation and cache-repair headers on the public tools", async ({ playwright }) => {
  for (const path of ["/", "/analyze", "/slice"]) {
    const fresh = await playwright.request.newContext({ baseURL: BASE, proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
    const r = await fresh.get(path, { headers: { "sec-fetch-dest": "document" }, maxRedirects: 0 });
    expect(r.status(), path).toBe(200);
    expect(r.headers()["cross-origin-opener-policy"], path).toBe("same-origin");
    expect(r.headers()["cross-origin-embedder-policy"], path).toBe("require-corp");
    expect(r.headers()["clear-site-data"], path).toBe('"cache"');
    const again = await fresh.get(path, { headers: { "sec-fetch-dest": "document" }, maxRedirects: 0 });
    expect(again.headers()["clear-site-data"], path).toBeUndefined();
    await fresh.dispose();
  }
});

test.describe("phone", () => {
  const { defaultBrowserType: _b, ...pixel } = devices["Pixel 7"];
  void _b;
  test.use(pixel);
  test("P5. phone: both tools; analysis works; slicing explained; the engine is never contacted", async ({ page }) => {
    const net = watch(page);
    await page.goto("/");
    await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
    await page.getByTestId("studio-file-input").setInputFiles(GCODE());
    await ready(page);
    await page.getByTestId("tool-slice").click();
    await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
    await page.getByTestId("model-file-input").setInputFiles(["tests/fixtures/models/realworld/openscad-bracket-binary.stl"]);
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
    await page.getByRole("button", { name: /Objects, transform & print settings/ }).click();
    await page.getByTestId("prep-tab-print").click();
    await expect(page.getByTestId("slice-readiness")).toContainText("phones and tablets");
    expect((await Promise.resolve(net.engineGets()))).toEqual([]);
    expect(net.supabase()).toEqual([]);
  });
});

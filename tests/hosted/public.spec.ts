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
import { showLayers } from "../e2e/helpers";

/** The landing page reads its counts from the pinned catalog; so does this check. */
const PIN_COUNTS = (JSON.parse(readFileSync("profiles/catalog/index.json", "utf8")) as { counts: { experimentalModels: number; experimentalVariants: number } }).counts;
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

test("P1. landing page, then Studio opens G-code anonymously: real G-code, toolpaths, layers; local only, no engine, no Supabase", async ({ page, context }) => {
  expect(await context.cookies()).toEqual([]);
  const net = watch(page);
  const r = await page.goto("/");
  expect(r?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`^${BASE}/?$`));
  await expect(page.getByTestId("landing-counts")).toContainText(String(PIN_COUNTS.experimentalModels));
  await page.getByTestId("landing-launch").click();
  await expect(page).toHaveURL(/\/slice$/);
  await expect(page.getByTestId("prepare-empty")).toContainText("Open a file");
  await expect(page.getByTestId("privacy-note")).toHaveText("Your files never leave your device.");
  await expect(page.getByTestId("nav-sign-in")).toBeVisible();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
  await page.getByTestId("studio-file-input").setInputFiles(GCODE());
  await ready(page);
  await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "preview");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomStudio!.engine.diagnostics().extrudeSegments)).toBeGreaterThan(10_000);
  await expect(page.getByTestId("analysis-layers")).toHaveText("208");
  await showLayers(page, null, 40);
  await expect(page.getByTestId("layer-readout")).toHaveText(/Layer 40 \/ 208/);
  await expect(page.getByTestId("register-print")).toHaveCount(0);
  expect(net.supabase()).toEqual([]);
  expect(net.bodies()).toEqual([]);
  expect(net.offOrigin()).toEqual([]);
  expect(net.engineGets()).toEqual([]);
});

/** Opens the print-settings panel from the toolbar capsule (desktop). */
async function openPrintSettings(page: Page) {
  const panel = page.getByTestId("print-settings");
  if (!(await panel.isVisible())) await page.getByTestId("settings-toggle").click();
  await expect(panel).toBeVisible();
}

test("P2. Slice STL anonymously: import, slice on this device, Preview, confirmed experimental download with exact bytes; nothing uploaded", async ({ page }) => {
  test.skip(!ENGINE_ON, "this deployment doesn't serve the engine");
  test.setTimeout(600_000);
  const net = watch(page);
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("model-file-input").setInputFiles(["tests/fixtures/models/realworld/openscad-bracket-binary.stl"]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
  await expect(page.getByTestId("machine-button")).toContainText("Sovol SV06");
  await openPrintSettings(page);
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

// v1.4.0: one experimental printer per firmware family and manufacturer, each sliced with its own
// upstream presets on the production deployment. Expected bed and firmware come from the
// committed catalog index (profiles/catalog/index.json), the same data the deployment pins.
const MULTI = ["creality-k1-0.4-nozzle", "prusa-mk4-0.4-nozzle", "elegoo-neptune-4-pro-0.4-nozzle", "qidi-q1-pro-0.4-nozzle", "creality-ender-3-v3-se-0.4-nozzle"];
type IndexEntry = { id: string; displayName: string; model: string; volume: [number, number, number]; firmware: string; status: string };

test("P6. Slice STL for printers from several manufacturers: each printer's own profile, plate and firmware; exact bytes; catalog files content-addressed; nothing uploaded", async ({ page }) => {
  test.skip(!ENGINE_ON, "this deployment doesn't serve the engine");
  test.setTimeout(2_400_000);
  const index = JSON.parse(readFileSync("profiles/catalog/index.json", "utf8")) as { entries: IndexEntry[] };
  const net = watch(page);
  const profileGets: string[] = [];
  page.on("request", (r) => r.url().includes("/profiles/") && profileGets.push(r.url()));
  await page.goto("/");
  await page.goto("/analyze");
  await page.goto("/slice");
  expect(profileGets).toEqual([]);
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("model-file-input").setInputFiles(["tests/fixtures/models/realworld/openscad-bracket-binary.stl"]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
  for (const id of MULTI) {
    const e = index.entries.find((x) => x.id === id)!;
    expect(e.status, id).toBe("experimental");
    if (await page.getByRole("tab", { name: "Prepare" }).isVisible()) await page.getByRole("tab", { name: "Prepare" }).click();
    await page.getByTestId("machine-button").click();
    await page.getByTestId("browse-printers").click();
    const sel = page.getByTestId("printer-selector");
    await expect(sel.getByTestId("printer-row").first()).toBeVisible({ timeout: 60_000 });
    await sel.getByTestId("printer-search").fill(e.displayName);
    await sel.locator(`[data-printer="${id}"]`).click();
    await expect(sel).toHaveCount(0);
    await expect(page.getByTestId("slicing-printer")).toContainText(e.displayName, { timeout: 60_000 });
    await expect(page.getByTestId("machine-button")).toContainText(e.model);
    await page.getByTestId("slice-plate").click();
    await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 400_000 });
    await ready(page);
    const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
    await page.getByTestId("download-gcode").click();
    await expect(page.getByTestId("export-validation")).toHaveText(`Not physically validated on the ${e.displayName} with PLA`);
    await page.getByTestId("export-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
    const bytes = readFileSync((await dl.path())!);
    expect(createHash("sha256").update(bytes).digest("hex"), id).toBe(shown!.sha256);
    const text = bytes.toString("utf8");
    // The engine sliced for this printer: its firmware flavour and its own bed.
    expect(text, id).toMatch(new RegExp(`^; gcode_flavor = ${e.firmware}$`, "m"));
    expect(text, id).toMatch(new RegExp(`^; printable_area = 0x0,${e.volume[0]}x0,${e.volume[0]}x${e.volume[1]},0x${e.volume[1]}$`, "m"));
    expect(text, id).not.toMatch(/Sovol SV06/);
    for (const t of ["register-planned", "register-completed", "slice-spool"]) await expect(page.getByTestId(t)).toHaveCount(0);
  }
  expect(profileGets.length).toBeGreaterThan(0);
  for (const u of profileGets) expect(u).toMatch(new RegExp(`^${new URL(BASE).origin}/profiles/orca-2\\.4\\.2/f/[0-9a-f]{64}\\.json$`));
  const ls = await page.evaluate(() => localStorage.getItem("spoolroom.printer.v1") ?? "");
  expect(JSON.parse(ls)).toMatchObject({ v: 1, recent: expect.arrayContaining(MULTI.slice(-3)) });
  expect(ls).not.toMatch(/openscad|positions|G1 /);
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
  for (const path of ["/", "/slice"]) {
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
  test("P5. phone: one Studio; analysis works; slicing explained; the engine is never contacted", async ({ page }) => {
    const net = watch(page);
    await page.goto("/slice");
    await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
    await page.getByTestId("studio-file-input").setInputFiles(GCODE());
    await ready(page);
    await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
    // Studio's one importer: the model goes onto the plate and Prepare opens.
    await page.getByTestId("studio-file-input").setInputFiles(["tests/fixtures/models/realworld/openscad-bracket-binary.stl"]);
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
    await page.getByRole("button", { name: /Objects, transform & print settings/ }).click();
    await page.getByTestId("prep-tab-print").click();
    await expect(page.getByTestId("slice-readiness")).toContainText("isn't available on phones");
    expect((await Promise.resolve(net.engineGets()))).toEqual([]);
    expect(net.supabase()).toEqual([]);
  });
});

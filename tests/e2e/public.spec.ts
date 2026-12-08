/**
 * The public Studio (v1.3.0), as an anonymous visitor: a fresh browser context with no session,
 * cookies or storage. Real workers, parsers, renderer and (where fetched) the real engine.
 *
 * Covers: the homepage and both tools without an account; real G-code and STL; toolpaths,
 * layers, manipulation, the public printer catalog; local slicing, Preview, the experimental
 * download and its exact bytes; no household data, no database records, no uploads; private
 * routes and APIs refuse anonymous access; the tools work with Supabase unreachable; phones
 * never download the engine; isolation headers; tool switching; and signing in.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { type Page, type Request, devices, expect, test } from "@playwright/test";
import pg from "pg";
import { openPrintSettings, showLayers } from "./helpers";

/** The landing page reads its counts from the pinned catalog; so does this check. */
const PIN_COUNTS = (JSON.parse(readFileSync("profiles/catalog/index.json", "utf8")) as { counts: { experimentalModels: number; experimentalVariants: number } }).counts;
const ENGINE = existsSync(join(process.cwd(), "public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm"));
const env = Object.fromEntries(
  (existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2].trim()]),
);
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const GCODE = () => ({ name: "tee-pla-supports.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/tee-pla-supports.gcode.gz")) });
const STL = "tests/fixtures/models/realworld/openscad-bracket-binary.stl";
const PRIVATE = ["/dashboard", "/register", "/studio", "/filament", "/queue", "/history", "/household", "/settings", "/onboarding"];

type W = {
  __spoolroomStudio?: { engine: { diagnostics(): { extrudeSegments: number; visibleSegments: number; triangles: number } }; preview(): { sha256: string; bytes: number } | null };
  __spoolroomPrepare?: { getSnapshot(): { meshes: { id: string; assetId: string; transform: { position: number[] } }[] }; assets: Map<string, { analysis: { triangles: number } }> };
};

async function counts() {
  const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
  await db.connect();
  try {
    const { rows } = await db.query(`select (select count(*) from auth.users)::int users, (select count(*) from public.households)::int households,
      (select count(*) from public.print_jobs)::int jobs, (select count(*) from public.print_artifacts)::int artifacts, (select count(*) from public.print_analysis)::int analyses,
      (select count(*) from public.filament_reservations)::int reservations, (select count(*) from public.filament_ledger)::int ledger, (select count(*) from public.filament_spools)::int spools`);
    return rows[0];
  } finally {
    await db.end();
  }
}

/** Records every request; the public tools must make none to Supabase and send no body anywhere. */
function watch(page: Page) {
  const all: Request[] = [];
  page.on("request", (r) => all.push(r));
  return {
    all,
    supabase: () => all.filter((r) => r.url().startsWith(SUPABASE_URL)).map((r) => r.url()),
    bodies: () => all.filter((r) => r.method() !== "GET" && r.method() !== "HEAD").map((r) => `${r.method()} ${r.url()}`),
    engineGets: () => all.filter((r) => /\/engines\//.test(r.url()) && r.method() === "GET").map((r) => r.url()),
  };
}

const studio = (page: Page) => page.getByTestId("studio");
const diag = (page: Page) => page.evaluate(() => (window as unknown as W).__spoolroomStudio!.engine.diagnostics());

async function openGcode(page: Page) {
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
  await page.getByTestId("studio-file-input").setInputFiles(GCODE());
  await expect(studio(page)).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
}

async function importStl(page: Page, files = [STL]) {
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  // Studio's one importer (present in Prepare and Preview): models go onto the plate.
  await page.getByTestId("studio-file-input").setInputFiles(files);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(files.length);
}

test.describe("public Studio, anonymous", () => {
  test("1–5, 14, 16: landing page, then Studio opens G-code without an account; real G-code, toolpaths, layers; no household UI, no uploads, no Supabase, no engine", async ({ page, context }) => {
    expect(await context.cookies()).toEqual([]);
    const net = watch(page);
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    expect(page.url()).toMatch(/\/$/); // no redirect to sign in
    // The landing page: the catalog's real counts; nothing of Studio is started.
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("landing-counts")).toContainText(String(PIN_COUNTS.experimentalModels));
    await expect(page.getByTestId("landing-counts")).toContainText(String(PIN_COUNTS.experimentalVariants));
    expect(net.all.filter((r) => /\/engines\/|\/profiles\/|worker/.test(r.url()))).toEqual([]);
    await page.getByTestId("landing-launch").click();
    await expect(page).toHaveURL(/\/slice$/);
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    await expect(page.getByTestId("public-nav")).toBeVisible();
    await expect(page.getByTestId("prepare-empty")).toContainText("Open a file");
    await expect(page.getByTestId("studio-formats")).toHaveText("STL · OBJ · 3MF · G-code");
    await expect(page.getByTestId("privacy-note")).toHaveText("Your files never leave your device.");
    await expect(page.getByTestId("nav-sign-in")).toBeVisible();
    await expect(page.getByTestId("stage-preview")).toBeDisabled();
    // G-code goes straight to Preview, with the file's own statistics (no slice approval).
    await openGcode(page);
    await expect(studio(page)).toHaveAttribute("data-mode", "preview");
    await expect(page.getByTestId("stage-preview")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("analysis-layers")).toHaveText("208");
    for (const id of ["result-strip", "download-gcode", "reslice", "result-checks-status", "plate-preview"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // Toolpaths are drawn.
    await expect.poll(async () => (await diag(page)).extrudeSegments).toBeGreaterThan(10_000);
    expect((await diag(page)).visibleSegments).toBeGreaterThan(0);
    // Analysis: time, filament (estimated without a spool, labelled), size, layers, slicer.
    await expect(page.getByTestId("inspector-layers")).toHaveText("208");
    await expect(page.getByTestId("inspector-weight")).toHaveText(/^\d+(\.\d+)? g \(at /);
    await expect(studio(page)).toContainText("PrusaSlicer");
    // Layers and colouring.
    await showLayers(page, null, 40);
    await expect(page.getByTestId("layer-readout")).toHaveText(/Layer 40 \/ 208/);
    expect((await diag(page)).visibleSegments).toBeLessThan((await diag(page)).extrudeSegments);
    await page.getByRole("radio", { name: "Speed" }).first().click();
    await page.getByRole("radio", { name: "Features" }).first().click();
    await expect(page.getByText("Support", { exact: true }).first()).toBeVisible();
    // No household UI anywhere.
    await expect(studio(page)).toHaveAttribute("data-context", "guest");
    for (const id of ["register-print", "register-planned", "register-completed", "slice-spool"]) await expect(page.getByTestId(id)).toHaveCount(0);
    for (const l of ["Spool", "Spool (mobile)", "Spool for slicing"]) await expect(page.getByLabel(l, { exact: true })).toHaveCount(0);
    // Local only.
    expect(net.supabase()).toEqual([]);
    expect(net.bodies()).toEqual([]);
    expect(net.engineGets()).toEqual([]);
    expect(net.all.every((r) => r.url().startsWith(new URL(page.url()).origin) || r.url().startsWith("data:") || r.url().startsWith("blob:"))).toBe(true);
  });

  test("6–13, 15, 16: Slice STL without an account — import, manipulate, public printer, slice, Preview, confirmed download with exact bytes; no records, no uploads", async ({ page }) => {
    test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
    test.setTimeout(480_000);
    const before = await counts();
    const net = watch(page);
    await page.goto("/slice");
    await expect(page.getByTestId("stage-prepare")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("prepare-empty")).toContainText("Open a file");
    expect(net.engineGets(), "no engine download before slicing").toEqual([]);
    await importStl(page);
    const tri = await page.evaluate(() => { const p = (window as unknown as W).__spoolroomPrepare!; return p.assets.get(p.getSnapshot().meshes[0].assetId)!.analysis.triangles; });
    expect(tri).toBe(2428);
    // Manipulation through the real controls: move, duplicate, arrange.
    await page.getByTestId("object-list").getByText("openscad-bracket-binary").click();
    await page.getByTestId("pos-x").fill("70");
    await page.getByTestId("pos-x").press("Enter");
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes[0].transform.position[0])).toBe(70);
    await page.getByTestId("duplicate").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length)).toBe(2);
    await page.getByRole("button", { name: "Arrange" }).first().click();
    // Until another printer is chosen, the reviewed SV06 profile; the catalog isn't loaded yet.
    await expect(page.getByTestId("machine-button")).toContainText("Sovol SV06");
    expect(net.all.filter((r) => r.url().includes("/profiles/")).map((r) => r.url()), "no catalog before the selector opens").toEqual([]);
    // The machine popover: printer, nozzle, material, and the guest's filament values.
    await page.getByTestId("machine-button").click();
    await expect(page.getByTestId("guest-filament")).toContainText("1.75 mm");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("machine-popover")).toHaveCount(0);
    await openPrintSettings(page);
    await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
    await page.getByTestId("set-infillDensity").fill("15");
    await page.getByTestId("set-infillDensity").press("Enter");
    // Slice locally.
    await page.getByTestId("slice-plate").click();
    await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
    await expect(studio(page)).toHaveAttribute("data-mode", "preview");
    await expect(studio(page)).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
    await expect.poll(async () => (await diag(page)).extrudeSegments).toBeGreaterThan(1000);
    await expect(page.getByTestId("result-weight")).toHaveText(/\d+\.\d g/, { timeout: 60_000 });
    for (const id of ["register-planned", "register-completed", "result-after"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // Experimental download: confirmation, acknowledgement, exact bytes.
    const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
    await page.getByTestId("download-gcode").click();
    await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Sovol SV06 with PLA");
    await expect(page.getByTestId("export-confirm")).toBeDisabled();
    await page.getByTestId("export-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
    expect(dl.suggestedFilename()).toBe("openscad-bracket-binary and 1 more.gcode");
    const bytes = readFileSync((await dl.path())!);
    expect(bytes.length).toBe(shown!.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(shown!.sha256);
    // The engine came from this origin; nothing went to Supabase or carried a body.
    expect(net.engineGets().length).toBeGreaterThan(0);
    expect(net.engineGets().every((u) => u.startsWith(new URL(page.url()).origin))).toBe(true);
    expect(net.supabase()).toEqual([]);
    expect(net.bodies()).toEqual([]);
    // v2.9: the offline service worker may keep Spoolroom's own public files (pages, build files,
    // printer profiles, the engine) — never anything the person made.
    const stored = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(`${k} ${new URL(r.url).pathname}`);
      return { ls: Object.values(localStorage).join("\n"), dbs: (await indexedDB.databases?.())?.length ?? 0, urls };
    });
    expect(stored.ls).not.toMatch(/;TYPE:|G1 X|solid|positions|openscad/);
    expect(stored.dbs).toBe(0);
    for (const u of stored.urls) expect(u).toMatch(/^sr-(shell|static|profiles|engine|mascot)-?\S* (\/|\/slice|\/analyze|\/_next\/static\/\S+|\/profiles\/\S+|\/engines\/\S+|\/mascot\/\S+)$/);
    expect(await counts()).toEqual(before);
  });

  test("v1.4.0: printer selector — search, filters, a catalog printer slices with its own profile, changes invalidate, choice remembered locally", async ({ page }) => {
    test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
    test.setTimeout(900_000);
    const net = watch(page);
    // Homepage and analyzer never load the catalog.
    await page.goto("/");
    await page.goto("/analyze");
    await page.goto("/slice");
    expect(net.all.filter((r) => r.url().includes("/profiles/"))).toEqual([]);
    await importStl(page);
    await page.getByTestId("machine-button").click();
    await page.getByTestId("browse-printers").click();
    const sel = page.getByTestId("printer-selector");
    await expect(sel).toBeVisible();
    await expect(sel.getByTestId("printer-row").first()).toBeVisible({ timeout: 30_000 });
    // Only experimental printers by default; unsupported ones appear with their reason on request.
    expect(await sel.locator('[data-printer][data-status="unsupported"]').count()).toBe(0);
    // Filters sit behind one control that counts the active ones.
    await sel.getByTestId("printer-filters").click();
    await sel.getByTestId("filter-status").selectOption("all");
    await expect(sel.getByTestId("filter-count")).toHaveText("1");
    await sel.getByTestId("printer-search").fill("Bambu Lab X1 Carbon");
    await expect(sel.locator('[data-status="unsupported"]').first()).toBeVisible();
    await expect(sel.locator('[data-status="unsupported"]').first()).toBeDisabled();
    await sel.getByTestId("filter-status").selectOption("available");
    await sel.getByTestId("printer-search").fill("Creality K1");
    await sel.getByTestId("filter-firmware").selectOption("klipper");
    await sel.getByTestId("filter-nozzle").selectOption("0.4");
    await expect(sel.getByTestId("filter-count")).toHaveText("2");
    await sel.locator('[data-printer="creality-k1-0.4-nozzle"]').click();
    await expect(sel).toHaveCount(0);
    await expect(page.getByTestId("machine-button")).toContainText("Creality K1");
    await expect(page.getByTestId("slicing-printer")).toContainText("Creality K1", { timeout: 30_000 });
    await expect(page.getByTestId("slicing-printer")).toContainText("Klipper");
    // Its own quality presets (the upstream processes), not the SV06's.
    await openPrintSettings(page);
    await expect(page.getByTestId("quality-seg").getByRole("radio")).toHaveCount(5);
    await expect(page.getByTestId("summary-quality")).toContainText("Standard");
    // Every catalog file was checked and came from this origin.
    expect(net.all.filter((r) => r.url().includes("/profiles/")).every((r) => /\/profiles\/orca-2\.4\.2\/f\/[0-9a-f]{64}\.json$/.test(r.url()) && r.url().startsWith(new URL(page.url()).origin))).toBe(true);
    await page.getByTestId("slice-plate").click();
    await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
    await expect(studio(page)).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
    const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
    await page.getByTestId("download-gcode").click();
    await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Creality K1 with PLA");
    await page.getByTestId("export-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
    const bytes = readFileSync((await dl.path())!);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(shown!.sha256);
    const text = bytes.toString("utf8");
    // The K1's own start G-code (its firmware macro), never another printer's.
    expect(text).toMatch(/^START_PRINT /m);
    expect(text).not.toMatch(/Sovol/);
    // Changing the printer makes the G-code outdated.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await page.getByTestId("machine-button").click();
    await page.getByTestId("browse-printers").click();
    // The K1's filters are still set (Klipper only): the Marlin Ender-3 Pro is hidden until cleared.
    await page.getByTestId("printer-search").fill("Creality Ender-3 Pro");
    await page.getByTestId("clear-filters").click();
    await page.locator('[data-printer="creality-ender-3-pro-0.4-nozzle"]').click();
    await expect(page.getByTestId("slicing-printer")).toContainText("Ender-3 Pro", { timeout: 30_000 });
    await expect(page.getByTestId("slice-outdated")).toBeVisible({ timeout: 30_000 });
    // Remembered in this browser only, without any model data.
    const ls = await page.evaluate(() => localStorage.getItem("spoolroom.printer.v1") ?? "");
    expect(JSON.parse(ls)).toMatchObject({ v: 1, recent: expect.arrayContaining(["creality-k1-0.4-nozzle"]) });
    expect(ls).not.toMatch(/openscad|positions|G1 /);
    expect(net.supabase()).toEqual([]);
    expect(net.bodies()).toEqual([]);
  });

  test("17, 18: private routes require sign-in; private APIs and tables refuse anonymous access", async ({ page, request }) => {
    for (const path of PRIVATE) {
      const r = await request.get(path, { maxRedirects: 0 });
      expect(r.status(), path).toBe(307);
      expect(r.headers()["location"], path).toMatch(/^\/login\?next=/);
    }
    // Old deep links into the household flow keep working (and stay private).
    const legacy = await request.get("/analyze?repeat=00000000-0000-0000-0000-000000000000", { maxRedirects: 0 });
    expect(legacy.status()).toBe(308);
    expect(legacy.headers()["location"]).toMatch(/\/register\?repeat=/);
    const avatar = await request.get("/api/avatars/00000000-0000-0000-0000-000000000000", { maxRedirects: 0 });
    expect([401, 403, 404]).toContain(avatar.status());
    // The database with only the public key: no rows from private tables, no writes.
    const h = { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, "Content-Type": "application/json" };
    for (const t of ["households", "household_members", "printers", "filament_spools", "filament_ledger", "filament_reservations", "print_jobs", "print_artifacts", "print_analysis", "profiles", "activity_log"]) {
      const r = await request.get(`${SUPABASE_URL}/rest/v1/${t}?select=*&limit=5`, { headers: h });
      const body = r.status() === 200 ? await r.json() : [];
      expect(body, t).toEqual([]);
    }
    const write = await request.post(`${SUPABASE_URL}/rest/v1/print_jobs`, { headers: h, data: { name: "anon" } });
    expect(write.status()).toBeGreaterThanOrEqual(400);
    const rpc = await request.post(`${SUPABASE_URL}/rest/v1/rpc/submit_print`, { headers: h, data: {} });
    expect(rpc.status()).toBeGreaterThanOrEqual(400);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  });

  test("19: the tools work with Supabase unreachable", async ({ page, context }) => {
    await context.route(`${SUPABASE_URL}/**`, (r) => r.abort());
    const net = watch(page);
    await page.goto("/slice");
    await openGcode(page);
    await expect.poll(async () => (await diag(page)).extrudeSegments).toBeGreaterThan(10_000);
    await importStl(page);
    expect(net.supabase()).toEqual([]);
  });

  test("21, 22: isolation headers on the public tools and their workers; cache repair on the first full load", async ({ page, request, playwright, baseURL }) => {
    // The former Analyze G-code tool opens Studio; its household deep links still reach /register.
    const old = await request.get("/analyze", { maxRedirects: 0 });
    expect(old.status()).toBe(307);
    expect(old.headers()["location"]).toMatch(/\/slice$/);
    const legacy = await request.get("/analyze?repeat=abc", { maxRedirects: 0 });
    expect(legacy.status()).toBe(308);
    expect(legacy.headers()["location"]).toMatch(/\/register\?repeat=abc$/);
    for (const path of ["/", "/slice"]) {
      // A new client each time: no epoch cookie, as on a browser's first visit.
      const fresh = await playwright.request.newContext({ baseURL });
      const r = await fresh.get(path, { headers: { "sec-fetch-dest": "document" }, maxRedirects: 0 });
      expect(r.status(), path).toBe(200);
      expect(r.headers()["cross-origin-opener-policy"], path).toBe("same-origin");
      expect(r.headers()["cross-origin-embedder-policy"], path).toBe("require-corp");
      expect(r.headers()["clear-site-data"], path).toBe('"cache"');
      expect(r.headers()["set-cookie"], path).toMatch(/sr_cache_epoch=2/);
      // Once the browser has the epoch cookie, later loads don't clear anything.
      const again = await fresh.get(path, { headers: { "sec-fetch-dest": "document" }, maxRedirects: 0 });
      expect(again.headers()["clear-site-data"], path).toBeUndefined();
      await fresh.dispose();
    }
    const forced = await request.get("/slice?repair-cache=1", { headers: { "sec-fetch-dest": "document" }, maxRedirects: 0 });
    expect(forced.status()).toBe(303);
    expect(forced.headers()["location"]).toMatch(/\/slice$/);
    // The worker scripts the page actually starts carry COEP + CORP.
    const workers: Record<string, string | undefined>[] = [];
    page.on("response", (r) => { if (/turbopack-worker|\/_next\/static\/.*worker/.test(r.url())) workers.push(r.headers()); });
    await page.goto("/slice");
    await openGcode(page);
    expect(workers.length).toBeGreaterThan(0);
    for (const h of workers) {
      expect(h["cross-origin-embedder-policy"]).toBe("require-corp");
      expect(h["cross-origin-resource-policy"]).toBe("same-origin");
    }
  });

  test("23, v1.5.0: one Studio — landing to Studio; STL → Prepare → slice → Preview → download; external G-code → Preview with the plate kept; back to the plate's slice; /analyze redirects", async ({ page }) => {
    test.setTimeout(600_000);
    const net = watch(page);
    // Backward-compatible navigation: the former Analyze G-code tool opens Studio.
    await page.goto("/analyze");
    await expect(page).toHaveURL(/\/slice$/);
    await page.goto("/");
    await page.getByTestId("landing-launch").click();
    await expect(page).toHaveURL(/\/slice$/);
    // A model goes to Prepare.
    await importStl(page);
    await expect(studio(page)).toHaveAttribute("data-mode", "prepare");
    await expect(page.getByTestId("plate-count")).toHaveText("· 1");
    if (ENGINE) {
      // The grouped selector: one row per model, a chip per nozzle.
      await page.getByTestId("machine-button").click();
      await page.getByTestId("browse-printers").click();
      const sel = page.getByTestId("printer-selector");
      await sel.getByTestId("printer-search").fill("Creality K1");
      const k1 = sel.getByTestId("printer-row").filter({ has: page.locator('[data-printer="creality-k1-0.4-nozzle"]') });
      await expect(k1.locator("[data-printer]")).not.toHaveCount(1);
      await k1.locator('[data-printer="creality-k1-0.4-nozzle"]').click();
      await expect(page.getByTestId("machine-button")).toContainText("Creality K1");
      // Slice: Preview opens with the slice's result strip.
      await page.getByTestId("slice-plate").click();
      await expect(page.getByTestId("result-strip")).toBeVisible({ timeout: 300_000 });
      await expect(studio(page)).toHaveAttribute("data-mode", "preview");
      await expect(studio(page)).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
      await expect(page.getByTestId("result-checks-status")).not.toBeEmpty();
      await showLayers(page, null, 10);
      await expect(page.getByTestId("layer-readout")).toHaveText(/^Layer 10 \/ \d+ · Z \d+\.\d\d mm$/);
      const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
      await page.getByTestId("download-gcode").click();
      await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Creality K1 with PLA");
      await page.getByTestId("export-ack").check();
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
      expect(createHash("sha256").update(readFileSync((await dl.path())!)).digest("hex")).toBe(shown!.sha256);
    }
    // External G-code: straight to Preview, shown as an opened file — never as the plate's slice.
    await openGcode(page);
    await expect(studio(page)).toHaveAttribute("data-mode", "preview");
    await expect(page.getByTestId("analysis-strip")).toBeVisible();
    await expect(page.getByTestId("analysis-layers")).toHaveText("208");
    for (const id of ["result-strip", "download-gcode"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // The prepared plate is kept.
    await expect(page.getByTestId("plate-count")).toHaveText("· 1");
    if (ENGINE) {
      // And its slice is one click away.
      await page.getByTestId("plate-preview").click();
      await expect(page.getByTestId("result-strip")).toBeVisible({ timeout: 90_000 });
    }
    await page.getByTestId("stage-prepare").click();
    await expect(page.getByTestId("object-list")).toContainText("openscad-bracket-binary");
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    expect(net.supabase()).toEqual([]);
    expect(net.bodies()).toEqual([]);
  });

  test("24: signing in leads to the household workspace; the tools then link to it", async ({ page }) => {
    await page.goto("/slice");
    await page.getByTestId("nav-sign-in").click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId("auth-tools-link")).toBeVisible();
    await page.getByLabel("Email").fill("cleo@spoolroom.test");
    await page.getByLabel("Password", { exact: true }).fill("spoolroom-dev");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("link", { name: "Overview" }).first()).toBeVisible();
    await page.goto("/slice");
    await expect(page.getByTestId("nav-dashboard")).toBeVisible();
    await expect(page.getByTestId("nav-sign-in")).toHaveCount(0);
    // Signed in or not, the public tools are guest tools: no household actions there.
    await openGcode(page);
    await expect(page.getByTestId("register-print")).toHaveCount(0);
    // Leaving a workspace with an open file asks first (the file stays on the device).
    let asked = "";
    page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
    await page.getByTestId("nav-dashboard").click();
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(asked).toMatch(/closes the files in your workspace/);
  });
});

test.describe("public Studio on a phone", () => {
  const { defaultBrowserType: _b, ...pixel } = devices["Pixel 7"];
  void _b;
  test.use(pixel);

  test("13 (mobile), 20: one Studio; analysis works; slicing is explained and the engine is never downloaded", async ({ page }) => {
    const net = watch(page);
    await page.goto("/slice");
    await expect(page.getByTestId("stage-prepare")).toBeVisible();
    await openGcode(page);
    await expect.poll(async () => (await diag(page)).extrudeSegments).toBeGreaterThan(1000);
    await importStl(page);
    await expect(studio(page)).toHaveAttribute("data-mode", "prepare");
    await page.getByRole("button", { name: /Objects, transform & print settings/ }).click();
    await page.getByTestId("prep-tab-print").click();
    await expect(page.getByTestId("slice-readiness")).toContainText("isn't available on phones");
    await expect(page.getByTestId("slice-plate-panel")).toBeDisabled();
    expect(net.all.filter((r) => /\/engines\//.test(r.url())).map((r) => `${r.method()} ${r.url()}`)).toEqual([]);
    expect(net.supabase()).toEqual([]);
  });
});

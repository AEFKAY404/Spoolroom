/**
 * Hosted verification of v1.2.0 local slicing against a deployed Spoolroom (engine enabled)
 * and its hosted Supabase project. Uses the FIRST temporary account only, inside a new
 * household it creates ("Slice <run>"), so real households are never touched. Delete the
 * temporary accounts afterwards.
 *
 *   HOSTED_SLICING=1 HOSTED_BASE_URL=… HOSTED_SUPABASE_URL=… HOSTED_SUPABASE_PUBLISHABLE_KEY=… \
 *   HOSTED_USERS='[…]' npx playwright test -c playwright.hosted.config.ts tests/hosted/slicing.spec.ts
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type Browser, type Page, type Request, devices, expect, test } from "@playwright/test";
import { type SupabaseClient, createClient } from "@supabase/supabase-js";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { VALIDATION_STAGES } from "../../src/lib/slicing/validation";
import release from "../../release/engine-release.json";

const URL_ = process.env.HOSTED_SUPABASE_URL!;
const KEY = process.env.HOSTED_SUPABASE_PUBLISHABLE_KEY!;
const USERS: { email: string; password: string }[] = JSON.parse(process.env.HOSTED_USERS ?? "[]");
const BASE = process.env.HOSTED_BASE_URL ?? "";
const RUN = randomUUID().slice(0, 6);
const model = (f: string) => `tests/fixtures/models/${f}`;

test.describe.configure({ mode: "serial" });
/**
 * HOSTED_ENGINE=enabled for a deployment that serves the engine (engine activation, v1.2.1+).
 * Against an engine-free deployment (v1.2.0) the engine tests are SKIPPED as deferred — they are
 * mandatory activation tests and must never be reported as passed until they actually run.
 */
const ENGINE_ON = process.env.HOSTED_ENGINE === "enabled";
const DEFERRED = "DEFERRED to engine activation (v1.2.1): this deployment doesn't serve the slicing engine";
test.skip(!process.env.HOSTED_SLICING || !BASE || !URL_ || !KEY || USERS.length < 1, "hosted slicing variables not set");

let db: SupabaseClient;
let household = "";
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } };

async function login(browser: Browser, mobile = false) {
  const ctx = await browser.newContext(mobile ? { ...devices["Pixel 7"] } : {});
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(USERS[0].email);
  await page.getByLabel("Password", { exact: true }).fill(USERS[0].password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  if (household) await ctx.addCookies([{ name: "sr_household", value: household, url: BASE }]);
  return page;
}

async function books() {
  const count = async (table: string) => {
    const { count: n, error } = await db.from(table).select("*", { count: "exact", head: true }).eq("household_id", household);
    if (error) throw new Error(`${table}: ${error.message}`);
    return n ?? 0;
  };
  return { jobs: await count("print_jobs"), reservations: await count("filament_reservations"), ledger: await count("filament_ledger"), artifacts: await count("print_artifacts") };
}

/** Opens the print-settings panel from the toolbar capsule (desktop) in the given view. */
async function openPrintSettings(page: Page, view: "recommended" | "custom" = "recommended") {
  const panel = page.getByTestId("print-settings");
  if (!(await panel.isVisible())) await page.getByTestId("settings-toggle").click();
  await expect(panel).toBeVisible();
  if ((await panel.getAttribute("data-view")) !== view) {
    await page.getByTestId("settings-mode").getByRole("radio", { name: view === "custom" ? "Custom" : "Recommended" }).click();
    await expect(panel).toHaveAttribute("data-view", view);
  }
}

async function plate(page: Page, files: string[]) {
  await page.goto("/studio?mode=prepare");
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByTestId("model-file-input").setInputFiles(files.map(model));
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(files.length);
  await openPrintSettings(page);
}

async function sliceAndWait(page: Page) {
  await expect(page.getByTestId("slice-plate")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  await expect(page.getByTestId("result-weight")).toHaveText(/\d+\.\d g/, { timeout: 90_000 });
}

async function setInfill(page: Page, v: number) {
  await page.getByTestId("set-infillDensity").fill(String(v));
  await page.getByTestId("set-infillDensity").press("Enter");
}

test.beforeAll(async () => {
  db = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.auth.signInWithPassword(USERS[0]);
  if (error) throw new Error(`sign-in: ${error.message}`);
});

test("H1. setup: a new household with a Sovol SV06 and a 1,000 g PLA spool", async ({ browser }) => {
  const page = await login(browser);
  await page.goto("/onboarding?new=1");
  await page.getByLabel("Household name").fill(`Slice ${RUN}`);
  await page.getByLabel("Your printer").fill("Sovol SV06");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).not.toHaveURL(/\/onboarding/);
  const { data: h } = await db.from("households").select("id").eq("name", `Slice ${RUN}`).single();
  household = h!.id;
  await page.context().addCookies([{ name: "sr_household", value: household, url: BASE }]);
  await page.goto("/filament/new");
  await page.getByLabel("Name", { exact: true }).fill(`Slice PLA ${RUN}`);
  await page.getByLabel("Net filament").fill("1000");
  await page.getByRole("button", { name: "Add spool" }).click();
  await expect(page.getByRole("heading", { name: `Slice PLA ${RUN}` })).toBeVisible();
  const { data: s } = await db.from("filament_spools").select("id").eq("household_id", household).single();
  expect(s!.id).toBeTruthy();
  await page.context().close();
});

test("H2. engine artifacts: versioned, immutable, Brotli, application/wasm, isolation headers, exact SHA-256", async ({ request }) => {
  test.skip(!ENGINE_ON, DEFERRED);
  test.setTimeout(180_000);
  const base = `${BASE}${ORCAWASM.basePath}`;
  for (const a of [ORCAWASM.artifacts.js, ORCAWASM.artifacts.wasm]) {
    const r = await request.get(`${base}/${a.file}`, { headers: { "accept-encoding": "br, gzip" } });
    expect(r.status()).toBe(200);
    const h = r.headers();
    expect(h["cache-control"]).toMatch(/max-age=31536000.*immutable|immutable.*max-age=31536000/);
    expect(h["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(h["cross-origin-resource-policy"]).toBe("same-origin");
    if (a.file.endsWith(".wasm")) {
      expect(h["content-type"]).toBe("application/wasm");
      expect(h["content-encoding"]).toBe("br");
    }
    expect(createHash("sha256").update(await r.body()).digest("hex")).toBe(a.sha256);
  }
  const studio = await request.get(`${BASE}/studio`, { maxRedirects: 0 });
  const sh = studio.headers();
  if (studio.status() === 200) {
    expect(sh["cross-origin-opener-policy"]).toBe("same-origin");
    expect(sh["cross-origin-embedder-policy"]).toBe("require-corp");
  }
});

test("H3. open source: deployed commit, source and corresponding-source links resolve", async ({ page, request }) => {
  test.skip(!ENGINE_ON, DEFERRED);
  await page.goto("/open-source");
  const os = page.getByTestId("open-source");
  await expect(os).toContainText("AGPL-3.0-or-later");
  // The deployed version (package.json), which the public source tag must match.
  await expect(os).toContainText((JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version);
  const engine = page.getByTestId("open-source-engine");
  await expect(engine).toContainText(ORCAWASM.artifacts.wasm.sha256);
  const hrefs = await page.locator("a[href^='https://github.com/']").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(hrefs.some((h) => /\/releases\/tag\/engine-orcawasm-2\.4\.2-patch29-source$/.test(h))).toBe(true);
  // Public, unauthenticated: source at this version's tag, licence, notices, engine source release.
  // Only the public source repository and the engine's upstream projects are linked.
  const allowed = [release.sourceRepository, "https://github.com/Hiosdra/OrcaWasm", "https://github.com/SoftFever/OrcaSlicer"].map((u) => u.toLowerCase());
  expect(hrefs.filter((h) => !allowed.some((u) => h.toLowerCase().startsWith(u)))).toEqual([]);
  expect(hrefs.some((h) => /\/AEFKAY404\/Spoolroom\/tree\/v\d+\.\d+\.\d+$/.test(h))).toBe(true);
  for (const h of [...new Set(hrefs)]) expect((await request.head(h)).status(), h).toBeLessThan(400);
  // The published archive's checksum matches the pin in release/engine-release.json.
  const tag = release.engineSourceRelease.replace(/^.*\/releases\/tag\//, "");
  const sums = await request.get(`${release.sourceRepository}/releases/download/${tag}/${release.engineSourceArchive}.sha256`);
  expect(sums.status()).toBe(200);
  expect((await sums.text()).startsWith(`${release.engineSourceArchiveSha256}  `)).toBe(true);
  expect((await request.get("/licenses/THIRD-PARTY-LICENSES.txt")).status()).toBe(200);
  expect(await (await request.get("/licenses/engine/README.txt")).text()).toContain("Independent JPEG Group");
});

test("H4. lazy: filament, G-code viewing, preparing and settings never download the engine", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await login(browser);
  const gets: string[] = [];
  page.on("request", (r) => { if (/\/engines\//.test(r.url()) && (r.method() !== "HEAD" || !ENGINE_ON)) gets.push(`${r.method()} ${r.url()}`); });
  await page.goto("/filament");
  await page.goto("/dashboard");
  await page.goto("/studio");
  await page.getByTestId("studio-file-input").setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cube20-pla-020-15infill.gcode.gz")) });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
  await plate(page, ["cube20-binary.stl"]);
  await setInfill(page, 20);
  if (ENGINE_ON) await expect(page.getByTestId("slice-plate")).toBeEnabled({ timeout: 60_000 });
  else await expect(page.getByTestId("slice-readiness")).toContainText("Local slicing is coming soon.");
  expect(gets).toEqual([]);
  await page.context().close();
});

test("H5. slice, preview, experimental export (confirmed, exact bytes), re-slice + compare, cancel; private; no accounting", async ({ browser }) => {
  test.skip(!ENGINE_ON, DEFERRED);
  test.setTimeout(900_000);
  const before = await books();
  const page = await login(browser);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  await plate(page, ["cube20-binary.stl"]);
  await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
  await setInfill(page, 20);
  await sliceAndWait(page);
  await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "preview");
  await expect(page.getByTestId("result-checks-toggle")).toContainText(/All \d+ checks passed/);
  // Experimental export: confirmation with the unvalidated status, then exactly the bytes Preview shows.
  await expect(page.getByTestId("download-gcode")).toContainText("experimental");
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
  const shown = await page.evaluate(() => (window as unknown as { __spoolroomStudio: { preview(): { sha256: string } | null } }).__spoolroomStudio.preview());
  await page.getByTestId("download-gcode").click();
  await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Sovol SV06 with PLA");
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  expect(dl.suggestedFilename()).toBe("cube20-binary.gcode");
  expect(createHash("sha256").update(readFileSync((await dl.path())!)).digest("hex")).toBe(shown!.sha256);
  await page.getByRole("tab", { name: "Prepare" }).click();
  await openPrintSettings(page);
  await setInfill(page, 30);
  await expect(page.getByTestId("slice-outdated")).toBeVisible();
  await sliceAndWait(page);
  await expect(page.getByTestId("slice-compare")).toContainText("Infill density 20% → 30%");
  // Cancel a heavy slice (three objects, supports, fine) once the engine itself is working.
  await plate(page, ["cylinder30x40.stl", "tee_overhang.stl", "plate_60x40x3.stl"]);
  await page.getByTestId("quality-fine").click();
  await openPrintSettings(page, "custom");
  await page.getByTestId("set-supportEnabled").click();
  await expect(page.getByTestId("set-supportEnabled")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("set-wallLoops").fill("6");
  await page.getByTestId("set-wallLoops").press("Enter");
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-stage")).not.toHaveText(/Download|Starting|integrity|Checking/, { timeout: 240_000 });
  await page.getByTestId("slice-cancel").click();
  await expect(page.getByTestId("slice-progress")).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "prepare");
  // Privacy: no geometry or G-code in any request; engine only from this origin; nothing stored.
  const origin = new URL(page.url()).origin;
  for (const r of requests) {
    expect(r.postDataBuffer()?.toString("latin1") ?? "", r.url()).not.toMatch(/;TYPE:|G1 X\d|solid |\bfacet normal\b/);
    if (/slicer-mt|profiles\.json/.test(r.url())) expect(r.url().startsWith(origin)).toBe(true);
  }
  const stored = await page.evaluate(async () => ({ ls: Object.values(localStorage).join("\n"), dbs: (await indexedDB.databases?.())?.map((d) => d.name) ?? [], caches: await caches.keys() }));
  expect(stored.ls).not.toMatch(/;TYPE:|G1 X|solid|positions/);
  expect(stored.dbs).toEqual([]);
  expect(stored.caches).toEqual([]);
  expect(await books()).toEqual(before);
  await page.context().close();
});

test("H6. validation export: reviewed stage 2 cube, inspection sheet, acknowledged download", async ({ browser }) => {
  test.skip(!ENGINE_ON, DEFERRED);
  test.setTimeout(600_000);
  const before = await books();
  const page = await login(browser);
  await page.goto("/studio?mode=prepare");
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("validation-load-calibration-cube").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(1);
  await sliceAndWait(page);
  await expect(page.getByTestId("validation-export")).toContainText("Validation print 2");
  await page.getByTestId("validation-review").click();
  await page.getByTestId("validation-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-validation").click()]);
  expect(dl.suggestedFilename()).toMatch(/^spoolroom-validation-2-calibration-cube_sv06-pla_[0-9a-f]{12}\.gcode$/);
  const g = readFileSync((await dl.path())!, "utf8");
  expect(g).toMatch(/generated by OrcaSlicer 2\.4\.2/);
  expect(g).toMatch(/^M420 S1/m);
  expect(g).not.toMatch(/^M50[0-2]\b/m);
  expect(VALIDATION_STAGES[1].sha256).toHaveLength(64);
  expect(await books()).toEqual(before);
  await page.context().close();
});

test("H7. registration: exactly one job + reservation; settings stored and restored", async ({ browser }) => {
  test.skip(!ENGINE_ON, DEFERRED);
  test.setTimeout(600_000);
  const before = await books();
  const page = await login(browser);
  await plate(page, ["cube20-binary.stl"]);
  await setInfill(page, 35);
  await sliceAndWait(page);
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("register-planned").click();
  await expect(page).toHaveURL(/\/register/, { timeout: 60_000 });
  await page.getByRole("button", { name: /Add to queue/ }).click();
  await expect(page).toHaveURL(/\/queue/, { timeout: 60_000 });
  const after = await books();
  expect(after.jobs).toBe(before.jobs + 1);
  expect(after.reservations).toBe(before.reservations + 1);
  // A reservation is itself one ledger movement (available → reserved); nothing else moves.
  expect(after.ledger).toBe(before.ledger + 1);
  const { data: last } = await db.from("filament_ledger").select("entry_type").eq("household_id", household).order("created_at", { ascending: false }).limit(1).single();
  expect(last!.entry_type).toBe("reservation");
  const { data: job } = await db.from("print_jobs").select("id, artifact_id").eq("household_id", household).order("created_at", { ascending: false }).limit(1).single();
  const { data: art } = await db.from("print_artifacts").select("slice_config, slice_config_hash").eq("id", job!.artifact_id).single();
  expect((art!.slice_config as { settings: { infillDensity: number } }).settings.infillDensity).toBe(35);
  expect(art!.slice_config_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(art!.slice_config)).not.toMatch(/positions|G1 X|solid/);
  await page.goto(`/history/${job!.id}`);
  await expect(page.getByTestId("print-settings-record")).toContainText("35%");
  await page.getByTestId("restore-settings").click();
  await expect(page.getByTestId("settings-toggle")).toBeVisible({ timeout: 60_000 });
  await openPrintSettings(page);
  await expect(page.getByTestId("settings-restored")).toBeVisible();
  await expect(page.getByTestId("set-infillDensity")).toHaveValue("35");
  await page.context().close();
});

test("H8. phone: preparing works, slicing explained and disabled, engine never contacted", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await login(browser, true);
  const eng: string[] = [];
  page.on("request", (r) => { if (/\/engines\//.test(r.url())) eng.push(r.url()); });
  await page.goto("/studio?mode=prepare");
  await page.getByTestId("model-file-input").setInputFiles(model("cube20-binary.stl"));
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(1);
  await page.getByRole("button", { name: "Objects, transform & print settings" }).tap();
  await page.getByTestId("prep-tab-print").tap();
  await expect(page.getByTestId("slice-readiness")).toContainText(ENGINE_ON ? "Slicing isn't available on phones and tablets yet" : "Local slicing is coming soon.");
  await expect(page.getByTestId("slice-plate-panel")).toBeDisabled();
  expect(eng).toEqual([]);
  await page.context().close();
});

test("H9. engine-free deployment: no engine files, no engine requests, slicing clearly unavailable, preparation works", async ({ browser }) => {
  test.skip(ENGINE_ON, "applies to engine-free deployments only");
  test.setTimeout(180_000);
  const page = await login(browser);
  // Fetched by the browser itself (same origin, the browser's own network path).
  const status = (u: string) => page.evaluate(async (url) => (await fetch(url, { cache: "no-store" })).status, u);
  for (const f of [ORCAWASM.artifacts.wasm.file, ORCAWASM.artifacts.js.file, ORCAWASM.profiles.file]) {
    expect(await status(`${ORCAWASM.basePath}/${f}`), f).toBe(404);
  }
  const eng: string[] = [];
  page.on("request", (r) => { if (/\/engines\//.test(r.url())) eng.push(`${r.method()} ${r.url()}`); });
  await plate(page, ["cube20-binary.stl", "cylinder30x40.stl"]);
  await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
  await setInfill(page, 25);
  await expect(page.getByTestId("set-infillDensity")).toHaveValue("25");
  await expect(page.getByTestId("slice-readiness")).toContainText("Local slicing is coming soon.");
  await expect(page.getByTestId("slice-plate")).toBeDisabled();
  await expect(page.getByTestId("validation-prints")).toHaveCount(0);
  const env = await page.evaluate(async () => ({ sw: (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0, caches: await caches.keys() }));
  expect(env).toEqual({ sw: 0, caches: [] });
  expect(eng).toEqual([]);
  await page.goto("/open-source");
  await expect(page.getByTestId("open-source")).toContainText("AGPL-3.0-or-later");
  await expect(page.getByTestId("open-source-engine")).toHaveCount(0);
  for (const path of ["/licenses/LICENSE.txt", "/licenses/THIRD_PARTY_NOTICES.md", "/licenses/THIRD-PARTY-LICENSES.txt"]) expect(await status(path), path).toBe(200);
  await page.context().close();
});

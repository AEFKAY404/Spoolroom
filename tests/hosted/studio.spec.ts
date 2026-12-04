/**
 * Hosted verification of Studio (v1.1.0+) against a deployed Spoolroom and its hosted
 * Supabase project. Same environment variables as production.spec.ts; uses the FIRST
 * temporary account only, inside a new household it creates (named "Studio <run>"), so real
 * households are never touched. Delete the temporary accounts afterwards.
 *
 *   HOSTED_STUDIO=1 HOSTED_BASE_URL=… HOSTED_SUPABASE_URL=… HOSTED_SUPABASE_PUBLISHABLE_KEY=… \
 *   HOSTED_USERS='[…]' npx playwright test -c playwright.hosted.config.ts tests/hosted/studio.spec.ts
 *
 * Accounting is read through the database with the member's own session (RLS), exactly
 * what the app can see.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type Browser, type Page, devices, expect, test } from "@playwright/test";
import { type SupabaseClient, createClient } from "@supabase/supabase-js";
import { showLayers } from "../e2e/helpers";

const URL_ = process.env.HOSTED_SUPABASE_URL!;
const KEY = process.env.HOSTED_SUPABASE_PUBLISHABLE_KEY!;
const USERS: { email: string; password: string }[] = JSON.parse(process.env.HOSTED_USERS ?? "[]");
const BASE = process.env.HOSTED_BASE_URL ?? "";
const RUN = randomUUID().slice(0, 6);
const fixture = (n: string) => gunzipSync(readFileSync(`tests/fixtures/gcode/real/prusaslicer/${n}.gcode.gz`));
const TEE = fixture("tee-pla-supports");
const CUBE = fixture("cube20-pla-020-15infill");

test.describe.configure({ mode: "serial" });
test.skip(!process.env.HOSTED_STUDIO || !BASE || !URL_ || !KEY || USERS.length < 1, "hosted Studio variables not set");

let db: SupabaseClient;
let household = "";
let spool = "";

type W = { __spoolroomStudio?: { engine: { stats(): { extrudeSegments: number } } } };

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

/** Counts this household's accounting rows (member's own view, RLS applies). */
async function books() {
  const count = async (table: string) => {
    const { count: n, error } = await db.from(table).select("*", { count: "exact", head: true }).eq("household_id", household);
    if (error) throw new Error(`${table}: ${error.message}`);
    return n ?? 0;
  };
  const { data: q, error } = await db.from("member_spool_quotas").select("available_mg, reserved_mg, consumed_mg").eq("spool_id", spool);
  if (error) throw error;
  return {
    jobs: await count("print_jobs"),
    reservations: await count("filament_reservations"),
    ledger: await count("filament_ledger"),
    artifacts: await count("print_artifacts"),
    quotas: JSON.stringify(q),
  };
}

async function openFile(page: Page, name: string, buffer: Buffer) {
  // Choose the file only once Studio has initialised (as a person can): earlier, the input's
  // handler isn't attached yet and the selection is lost (tests/e2e/helpers.ts waitForStudio).
  await page.waitForFunction(() => !!(window as unknown as { __spoolroomStudio?: unknown }).__spoolroomStudio, null, { timeout: 60_000 });
  await page.getByTestId("studio-file-input").setInputFiles({ name, mimeType: "text/plain", buffer });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
}

test.beforeAll(async () => {
  db = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.auth.signInWithPassword(USERS[0]);
  if (error) throw new Error(`sign-in: ${error.message}`);
});

test("S1. a new household with a 1,000 g spool (setup, in the app)", async ({ browser }) => {
  const page = await login(browser);
  // The temporary account may already be in other test households: create another one.
  await page.goto("/onboarding?new=1");
  await page.getByLabel("Household name").fill(`Studio ${RUN}`);
  await page.getByLabel("Your printer").fill("SV06 test");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).not.toHaveURL(/\/onboarding/);
  const { data: h } = await db.from("households").select("id").eq("name", `Studio ${RUN}`).single();
  household = h!.id;
  await page.context().addCookies([{ name: "sr_household", value: household, url: BASE }]);
  await page.goto("/filament/new");
  await page.getByLabel("Name", { exact: true }).fill(`Studio PLA ${RUN}`);
  await page.getByLabel("Net filament").fill("1000");
  await page.getByRole("button", { name: "Add spool" }).click();
  await expect(page.getByRole("heading", { name: `Studio PLA ${RUN}` })).toBeVisible();
  const { data: s } = await db.from("filament_spools").select("id").eq("household_id", household).single();
  spool = s!.id;
  const { data: p } = await db.from("printers").select("build_volume_mm, nozzle_diameter_mm, bed_origin").eq("household_id", household).single();
  expect(p).toMatchObject({ build_volume_mm: [220, 220, 250], bed_origin: "front_left" }); // migrated schema, defaults
  await page.context().close();
});

test("S2. Studio: navigation, genuine export, plate, printer, layers, colours, quality, travel, playback; nothing reserved", async ({ browser }) => {
  test.setTimeout(240_000);
  const before = await books();
  const page = await login(browser);
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Studio" }).first().click();
  await expect(page).toHaveURL(/\/studio/);
  await expect(page.getByTestId("studio-canvas")).toBeVisible();
  await expect(page.getByLabel("Printer")).toContainText("220×220×250");
  await openFile(page, "hosted-tee.gcode", TEE);
  await expect(page.getByTestId("inspector-layers")).toHaveText("208");
  expect(await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.engine.stats().extrudeSegments)).toBeGreaterThan(10_000);
  for (const mode of ["Features", "Speed", "Extrusion", "Layers", "Material"]) {
    await page.getByRole("radio", { name: mode }).first().click();
    await expect(page.getByRole("radio", { name: mode }).first()).toHaveAttribute("aria-checked", "true");
  }
  await page.getByTestId("view-options").click();
  await page.getByRole("radio", { name: "Detailed" }).click();
  await page.getByRole("radio", { name: "Fast" }).click();
  await page.getByRole("switch", { name: "Travel moves" }).click();
  await page.getByTestId("view-options").click();
  await showLayers(page, 50, 50);
  await expect(page.getByTestId("layer-readout")).toContainText("50");
  await page.getByRole("button", { name: "Top view" }).first().click();
  await page.getByTestId("play-toggle").click();
  await expect(page.getByTestId("play-readout")).not.toHaveText("");
  await page.getByTestId("play-toggle").click();
  await page.getByRole("link", { name: "Spoolroom" }).first().click();
  await expect(page).not.toHaveURL(/\/studio/);
  expect(await books()).toEqual(before); // opening, previewing, playing and closing changed nothing
  await page.context().close();
});

test("S3. privacy: neither the G-code nor geometry leaves the device; nothing stored in the browser", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await login(browser);
  const sentinel = `SPOOLROOM-STUDIO-SENTINEL-${randomUUID()}`;
  const buffer = Buffer.concat([CUBE, Buffer.from(`\n; ${sentinel}\n`)]);
  const bodies: { url: string; body: Buffer | null }[] = [];
  page.on("request", (r) => bodies.push({ url: r.url(), body: r.postDataBuffer() }));
  await page.goto("/studio");
  await openFile(page, "hosted-private.gcode", buffer);
  await page.getByTestId("play-toggle").click();
  await page.getByTestId("play-toggle").click();
  for (const r of bodies) {
    expect(r.url).not.toMatch(/\/storage\/v1\/object/);
    if (!r.body) continue;
    const t = r.body.toString("latin1");
    expect(t, `request to ${r.url}`).not.toContain(sentinel);
    expect(t).not.toMatch(/G1 X\d/);
    expect(r.body.length).toBeLessThan(64 * 1024);
  }
  const stored = await page.evaluate(async () => {
    const ls = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    const dbs = (await indexedDB.databases?.())?.map((d) => d.name) ?? [];
    const caches_ = "caches" in self ? await caches.keys() : [];
    return { ls, dbs, caches_ };
  });
  expect(stored.ls).not.toContain(sentinel);
  expect(stored.ls).not.toMatch(/G1 X\d/);
  expect(stored.dbs).toEqual([]);
  expect(stored.caches_).toEqual([]);
  await page.context().close();
});

test("S4. cancel a large local file, then open another; register from Studio creates exactly one job + reservation, even double-clicked", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await login(browser);
  await page.goto("/studio");
  // ~30 MB, built in memory (synthetic, not slicer output); it never leaves the browser.
  let big = "; synthetic hosted test file (not slicer output)\nM83\nG1 F1800\n";
  for (let l = 1; big.length < 30 * 1048576; l++) {
    big += `;LAYER_CHANGE\n;Z:${(l * 0.2).toFixed(2)}\n;TYPE:External perimeter\nG1 Z${(l * 0.2).toFixed(2)}\n`;
    for (let i = 0; i < 1500; i++) big += `G1 X${(100 + (i % 40)).toFixed(2)} Y${(100 + Math.floor(i / 40) * 0.4).toFixed(2)} E0.03\n`;
  }
  await page.getByTestId("studio-file-input").setInputFiles({ name: "hosted-big.gcode", mimeType: "text/plain", buffer: Buffer.from(big) });
  const bar = page.getByRole("progressbar", { name: "Building 3D preview" });
  await expect(bar).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(bar).toBeHidden();
  await expect.poll(() => page.workers().length, { timeout: 10_000 }).toBe(0);
  await openFile(page, "hosted-cube.gcode", CUBE);

  const before = await books();
  await page.getByTestId("register-print").click();
  await expect(page).toHaveURL(/\/register\?from=studio/);
  expect(await books()).toEqual(before); // nothing until confirmed
  await page.getByRole("button", { name: /Add to queue/ }).dblclick();
  await expect(page).toHaveURL(/\/queue/);
  const after = await books();
  expect(after.jobs).toBe(before.jobs + 1);
  expect(after.reservations).toBe(before.reservations + 1);
  expect(after.artifacts).toBe(before.artifacts + 1);
  expect(after.ledger).toBe(before.ledger + 1);
  const { data: ok } = await db.rpc("verify_spool_ledger", { p_spool: spool });
  expect((ok as { ok: boolean }).ok).toBe(true);
  await page.context().close();
});

test("S5. historical print: the original file is recognised in Studio", async ({ browser }) => {
  test.setTimeout(180_000);
  const { data: job } = await db.from("print_jobs").select("id").eq("household_id", household).eq("name", "hosted-cube").single();
  const page = await login(browser);
  await page.goto(`/history/${job!.id}`);
  await page.getByTestId("open-in-studio").click();
  await expect(page).toHaveURL(/\/studio\?job=/);
  await openFile(page, "hosted-cube.gcode", CUBE);
  await expect(page.getByTestId("history-match")).toContainText("original file");
  await page.context().close();
});

test("S6. mobile: Studio fills the screen, details sheet, no sideways scroll; mobile navigation still works", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await login(browser, true);
  const nav = page.getByRole("navigation", { name: "Primary" }).last();
  await expect(nav).toBeVisible();
  await page.goto("/studio");
  await openFile(page, "hosted-tee.gcode", TEE);
  const vp = page.viewportSize()!;
  const canvas = await page.getByTestId("studio-canvas").boundingBox();
  expect(canvas!.height / vp.height).toBeGreaterThan(0.5);
  await page.getByRole("button", { name: "Details & layers" }).tap();
  await expect(page.getByTestId("inspector-layers")).toHaveText("208");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.context().close();
});

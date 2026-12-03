/**
 * Regression for v1.2.1's production failure: browsers that had used Studio under v1.1.0 kept
 * Turbopack's worker bootstrap (content-addressed, identical across builds, cached for a year
 * as immutable) WITHOUT the COEP header. On the now cross-origin-isolated /studio, Chrome refused
 * to start every worker from that cached copy, so model import and G-code preview both failed
 * while every test, each in a fresh browser profile, passed.
 *
 * This test keeps ONE persistent browser profile across an upgrade:
 *  phase 1 — a local proxy serves the app as v1.1.0 did (no isolation headers, no cache-epoch
 *            cookie), and Studio is used so the bootstrap is cached;
 *  phase 2 — the app's real headers.
 * It runs only where static assets are long-cached (the production build: `next start`).
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { type BrowserContext, type Page, chromium, expect, test } from "@playwright/test";

const TARGET = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000");
const ISOLATION = ["cross-origin-opener-policy", "cross-origin-embedder-policy", "cross-origin-resource-policy", "clear-site-data"];
const STL = "tests/fixtures/models/realworld/openscad-bracket-binary.stl";
const GCODE = { name: "cad-bracket-pla.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cad-bracket-pla.gcode.gz")) };

type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[]; jobs: { error: string | null }[] } }; __spoolroomStudio?: { engine: { diagnostics(): { extrudeSegments: number } } } };

let mode: "legacy" | "current" = "legacy";
let server: http.Server;
let base = "";
let profile = "";
let ctx: BrowserContext;
/** Whether this server long-caches static assets (production build) — the upgrade path needs it. */
let longCached = false;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const up = http.request({ host: TARGET.hostname, port: TARGET.port || 80, path: req.url, method: req.method, headers: { ...req.headers, host: req.headers.host } }, (r) => {
      const h = { ...r.headers };
      if (mode === "legacy") {
        for (const k of ISOLATION) delete h[k];
        if (h["set-cookie"]) h["set-cookie"] = h["set-cookie"].filter((c) => !c.startsWith("sr_cache_epoch="));
      }
      res.writeHead(r.statusCode ?? 502, h);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const html = await (await fetch(new URL("/login", TARGET))).text();
  const chunk = /\/_next\/static\/[^"'\s]+\.js/.exec(html)?.[0];
  longCached = !!chunk && /immutable|max-age=[1-9]/.test((await fetch(new URL(chunk, TARGET))).headers.get("cache-control") ?? "");
});

test.afterAll(async () => {
  await ctx?.close();
  server?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

async function freshProfile() {
  test.skip(!longCached, "static assets aren't long-cached here (dev server): the upgrade path applies to production builds");
  await ctx?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = mkdtempSync(join(tmpdir(), "spoolroom-upgrade-"));
  ctx = await chromium.launchPersistentContext(profile, { baseURL: base });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto("/login");
  await page.getByLabel("Email").fill("cleo@spoolroom.test");
  await page.getByLabel("Password", { exact: true }).fill("spoolroom-dev");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function importStl(page: Page) {
  await page.goto("/studio?mode=prepare");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("model-file-input").setInputFiles(STL);
  await expect.poll(() => page.evaluate(() => {
    const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
    return s.meshes.length > 0 ? "on plate" : s.jobs.some((j) => j.error) ? "error" : "busy";
  }), { timeout: 60_000 }).not.toBe("busy");
  return page.evaluate(() => ((window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length > 0 ? "on plate" : "error"));
}

async function previewGcode(page: Page) {
  await page.goto("/studio");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
  await page.getByTestId("studio-file-input").setInputFiles(GCODE);
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", /ready|error/, { timeout: 90_000 });
  return page.getByTestId("studio").getAttribute("data-phase");
}

/** Phase 1: use Studio as served by v1.1.0, so the worker bootstrap is cached without COEP. */
async function warmLegacyCache(page: Page) {
  mode = "legacy";
  const cacheable: string[] = [];
  page.on("response", (r) => {
    if (/turbopack-worker|\/workers?\//.test(r.url()) && /immutable|max-age=[1-9]/.test(r.headers()["cache-control"] ?? "")) cacheable.push(r.url());
  });
  expect(await importStl(page)).toBe("on plate");
  expect(await previewGcode(page)).toBe("ready");
  // On a production build the worker bootstrap must have been cached, or this test proves nothing.
  expect(cacheable.length).toBeGreaterThan(0);
  mode = "current";
}

test("an upgrade from a v1.1.0-era cache repairs itself: STL import and G-code preview work", async () => {
  test.setTimeout(240_000);
  const page = await freshProfile();
  await warmLegacyCache(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  expect(await importStl(page)).toBe("on plate");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(await previewGcode(page)).toBe("ready");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomStudio!.engine.diagnostics().extrudeSegments)).toBeGreaterThan(1000);
});

test("if the stale copy is still there, the failure says so and 'Repair and reload' fixes it", async () => {
  test.setTimeout(240_000);
  const page = await freshProfile();
  await warmLegacyCache(page);
  // As if this browser had already passed the automatic repair (epoch cookie present): the
  // stale bootstrap stays cached, the worker can't start.
  const u = new URL(base);
  await ctx.addCookies([{ name: "sr_cache_epoch", value: "2", domain: u.hostname, path: "/" }]);
  expect(await importStl(page)).toBe("error");
  const card = page.getByTestId("processing-failure");
  await expect(card).toHaveAttribute("data-category", "worker-start");
  await expect(card).toContainText("Your file is fine");
  await card.getByText("Technical details").click();
  await expect(card.getByTestId("diagnostic-report")).toContainText("category: worker-start");
  await expect(card.getByTestId("diagnostic-report")).not.toContainText("openscad-bracket");
  await card.getByTestId("repair-studio").click();
  await expect(page).toHaveURL(/\/studio$/);
  expect(await importStl(page)).toBe("on plate");
  expect(await previewGcode(page)).toBe("ready");
});

test("cache repair contract: once per browser on a full Studio load, forced with ?repair-cache=1, never on other pages", async ({ page }) => {
  await page.goto(`${TARGET.origin}/login`);
  await page.getByLabel("Email").fill("cleo@spoolroom.test");
  await page.getByLabel("Password", { exact: true }).fill("spoolroom-dev");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.context().clearCookies({ name: "sr_cache_epoch" });
  const doc = { "sec-fetch-dest": "document" };
  const get = (path: string, headers: Record<string, string> = doc) => page.request.get(`${TARGET.origin}${path}`, { headers, maxRedirects: 0 });

  const other = await get("/dashboard"); // a household page: never repaired
  expect(other.headers()["clear-site-data"]).toBeUndefined();
  const first = await get("/studio");
  expect(first.status()).toBe(200);
  expect(first.headers()["clear-site-data"]).toBe('"cache"');
  expect(first.headers()["cross-origin-embedder-policy"]).toBe("require-corp"); // isolation unchanged
  expect(first.headers()["set-cookie"]).toMatch(/sr_cache_epoch=2;.*HttpOnly/i);
  const second = await get("/studio");
  expect(second.headers()["clear-site-data"]).toBeUndefined();
  const rsc = await get("/studio", { rsc: "1" });
  expect(rsc.headers()["clear-site-data"]).toBeUndefined();
  const forced = await get("/studio?mode=prepare&repair-cache=1");
  expect(forced.status()).toBe(303);
  expect(forced.headers()["clear-site-data"]).toBe('"cache"');
  expect(forced.headers()["location"]).toMatch(/\/studio\?mode=prepare$/);
});

test("public tools: a guest with a v1.1.0-era cache gets working G-code analysis and STL import, no sign-in", async () => {
  test.setTimeout(240_000);
  await ctx?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = mkdtempSync(join(tmpdir(), "spoolroom-upgrade-guest-"));
  ctx = await chromium.launchPersistentContext(profile, { baseURL: base });
  test.skip(!longCached, "static assets aren't long-cached here (dev server): the upgrade path applies to production builds");
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const analyze = async () => {
    await page.goto("/analyze");
    await page.waitForFunction(() => !!(window as unknown as W).__spoolroomStudio);
    await page.getByTestId("studio-file-input").setInputFiles(GCODE);
    await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", /ready|error/, { timeout: 90_000 });
    return page.getByTestId("studio").getAttribute("data-phase");
  };
  mode = "legacy"; // as v1.1.0 served these assets: no isolation headers
  expect(await analyze()).toBe("ready");
  mode = "current";
  expect(await analyze()).toBe("ready");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare);
  await page.getByTestId("model-file-input").setInputFiles(STL);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
});

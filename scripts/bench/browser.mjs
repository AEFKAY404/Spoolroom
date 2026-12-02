#!/usr/bin/env node
/**
 * Browser benchmarks for Studio (docs/VIEWER_BENCHMARKS.md), against a running local build:
 *
 *   node scripts/bench/browser.mjs <parse|render|ux> [baseUrl]
 *
 *  parse  — category A in the browser: /studio?diag=1&render=off, so the worker and uploads
 *           run but nothing is drawn. Synthetic 5–200 MB + cancellation.
 *  render — category B: genuine fixtures + synthetic 5/25 MB; upload, draw calls, frame cost
 *           (static, orbit), layer scrub, playback, detailed vs fast. Frames use gl.finish().
 *  ux     — category C: rendering on, as a person uses it; select → geometry → controls →
 *           complete, main-thread lag while loading, cancel, open another file, leave Studio.
 *
 * On a machine with a GPU (e.g. your Mac), run it in a real, visible Chrome so the GPU is used:
 *   BENCH_CHANNEL=chrome BENCH_HEADED=1 node scripts/bench/browser.mjs render
 * BENCH_USER / BENCH_PASSWORD pick another account (default: the seeded cleo@spoolroom.test).
 *
 * Signs in as the seeded development user (local stack only). Files are opened from disk by
 * the page; nothing is uploaded. Prints one JSON object per case. In a container without a
 * GPU Chromium renders with SwiftShader (software): frame numbers are NOT GPU performance.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { synth } from "./synth.mjs";

const [mode = "parse", base = "http://localhost:3000", only] = process.argv.slice(2);
const log = (...a) => console.error(`[${mode}]`, ...a);

const genuine = () => {
  const dir = "tests/fixtures/gcode/real/prusaslicer";
  return readdirSync(dir).filter((f) => f.endsWith(".gcode.gz")).map((f) => {
    const out = join(tmpdir(), f.replace(/\.gz$/, ""));
    writeFileSync(out, gunzipSync(readFileSync(join(dir, f))));
    return { path: out, label: f.replace(/\.gcode\.gz$/, ""), genuine: true };
  });
};

const b = await chromium.launch({ channel: process.env.BENCH_CHANNEL || undefined, headless: !process.env.BENCH_HEADED });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(900_000);
const cdp = await ctx.newCDPSession(page);
await cdp.send("Performance.enable");
const heapMb = async () => {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return +((metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 1048576).toFixed(1);
};

await page.goto(`${base}/login`);
await page.getByLabel("Email").fill(process.env.BENCH_USER ?? "cleo@spoolroom.test");
await page.getByLabel("Password", { exact: true }).fill(process.env.BENCH_PASSWORD ?? "spoolroom-dev");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
const gl = await (async () => {
  await page.goto(`${base}/studio?diag=1`);
  await page.waitForFunction(() => !!window.__spoolroomStudio);
  return page.evaluate(() => window.__spoolroomStudio.engine.diagnostics().gl);
})();
log("WebGL:", JSON.stringify(gl));

const phase = () => page.evaluate(() => document.querySelector("[data-testid=studio]")?.dataset.phase);
const waitPhase = (p) => page.waitForFunction((p) => document.querySelector("[data-testid=studio]")?.dataset.phase === p, p, { polling: 10 });
const metrics = () => page.evaluate(() => {
  const m = window.__spoolroomStudio.metrics();
  const d = window.__spoolroomStudio.engine.diagnostics();
  const rel = (t) => (t ? Math.round(t - m.startedAt) : null);
  return { firstChunkMs: rel(m.firstChunkAt), firstFrameMs: rel(d.firstGeometryFrameAt), firstLayersMs: rel(m.firstLayersAt), readyMs: rel(m.readyAt), workerMs: m.worker ? Math.round(m.worker.totalMs) : null, chunks: m.chunks, d };
});
async function open(path, query = "") {
  await page.goto(`${base}/studio?diag=1${query}`);
  await page.waitForFunction(() => !!window.__spoolroomStudio);
  await page.getByTestId("studio-file-input").setInputFiles(path);
}
async function cancelAt(path, query, fraction) {
  await open(path, query);
  await page.waitForFunction((f) => document.querySelector("[data-testid=studio]")?.dataset.phase !== "loading" || Number(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow") ?? 0) >= f * 100, fraction, { polling: 10 });
  if ((await phase()) !== "loading") return { cancelUiMs: null, note: "finished before the cancel point" };
  const t0 = Date.now();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await waitPhase("idle");
  const uiMs = Date.now() - t0;
  while (page.workers().length > 0 && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 5));
  return { cancelUiMs: uiMs, workerGoneMs: Date.now() - t0, workersLeft: page.workers().length };
}

const out = (r) => console.log(JSON.stringify({ mode, gpu: gl.renderer, software: gl.software, ...r }));

if (mode === "parse") {
  for (const mb of [5, 25, 50, 100, 200]) {
    if (only && !only.split(",").includes(String(mb))) continue;
    const path = await synth(mb);
    await page.goto(`${base}/`);
    await cdp.send("HeapProfiler.collectGarbage");
    const heapBefore = await heapMb();
    await open(path, "&render=off");
    let heapPeak = heapBefore;
    const sampler = setInterval(async () => { try { heapPeak = Math.max(heapPeak, await heapMb()); } catch {} }, 250);
    await waitPhase("ready");
    clearInterval(sampler);
    const m = await metrics();
    const summary = await page.evaluate(() => document.querySelector("[data-testid=geometry-partial]")?.textContent ?? null);
    const cancel = await cancelAt(path, "&render=off", 0.3);
    await page.goto(`${base}/`);
    await cdp.send("HeapProfiler.collectGarbage");
    out({
      file: `synthetic ${mb} MB`, firstChunkMs: m.firstChunkMs, firstLayersMs: m.firstLayersMs, readyMs: m.readyMs, workerMs: m.workerMs,
      mbPerS: +(mb / (m.workerMs / 1000)).toFixed(1), chunks: m.chunks, segments: m.d.extrudeSegments, travel: m.d.travelSegments,
      geometryMb: +(m.d.gpuBytes / 1048576).toFixed(1), mainHeapBeforeMb: heapBefore, mainHeapPeakMb: heapPeak, mainHeapAfterLeaveMb: await heapMb(),
      partialNotice: summary, ...cancel,
    });
  }
}

if (mode === "render") {
  const want = (l) => !only || only.split(",").includes(l);
  const files = [...genuine().filter((f) => want(f.label)), ...(want("synthetic 5 MB") ? [{ path: await synth(5), label: "synthetic 5 MB" }] : []), ...(want("synthetic 25 MB") || !only ? [{ path: await synth(25), label: "synthetic 25 MB" }] : [])];
  for (const f of files) {
    await open(f.path, "&render=off");
    await waitPhase("ready");
    const r = await page.evaluate(async () => {
      const s = window.__spoolroomStudio;
      const e = s.engine;
      const gl = e.renderer.getContext();
      const frame = async () => { const t = performance.now(); await e.measure(1, false); return performance.now() - t; };
      // First frame after enabling: three uploads every buffer, then draws (gl.finish waits for the GPU).
      const t0 = performance.now();
      e.setRenderingEnabled(true);
      e.render(0); gl.finish();
      const firstFrameMs = performance.now() - t0;
      const d = e.diagnostics();
      const n = d.extrudeSegments > 1_000_000 ? 2 : 5;
      const staticF = await e.measure(n + 1, false);
      const orbit = await e.measure(n + 1, true);
      const layers = e.layers.length;
      e.setView({ layerMin: 0, layerMax: Math.floor(layers / 2) });
      const scrubMs = await frame();
      e.setView({ layerMin: Math.floor(layers / 2), layerMax: Math.floor(layers / 2) });
      const singleMs = await frame();
      const singleVisible = e.diagnostics().visibleSegments;
      e.setView({ layerMin: 0, layerMax: 1e9 });
      e.setPlayback(1, Math.floor(s.index.total / 2), null);
      const playMs = await frame();
      e.setPlayback(0, 0, null);
      e.setView({ quality: "detailed" });
      const detailedAllowed = e.toolpath.quality === "detailed";
      const det = detailedAllowed ? await e.measure(n + 1, false) : null;
      e.setView({ quality: "fast" });
      return {
        segments: d.extrudeSegments, geometryMb: +(d.gpuBytes / 1048576).toFixed(1), drawCalls: d.drawCalls, lines: d.lines, programs: e.diagnostics().programs,
        firstFrameWithUploadMs: Math.round(firstFrameMs), staticFrameMs: staticF.frameMs, orbitFrameMs: orbit.frameMs,
        layerScrubFrameMs: Math.round(scrubMs), singleLayerFrameMs: Math.round(singleMs), singleLayerVisible: singleVisible,
        playbackFrameMs: Math.round(playMs), detailedFrameMs: det?.frameMs ?? null, detailedAllowed, detailedTriangles: detailedAllowed ? null : null,
        canvas: d.canvas, pixelRatio: d.pixelRatio,
      };
    });
    out({ file: f.label, genuine: !!f.genuine, ...r });
  }
}

if (mode === "cancel") {
  for (const mb of [25, 100]) out({ file: `synthetic ${mb} MB`, rendering: "on", ...(await cancelAt(await synth(mb), "", 0.3)) });
}

if (mode === "ux") {
  const files = [...genuine(), { path: await synth(5), label: "synthetic 5 MB" }, { path: await synth(25), label: "synthetic 25 MB" }];
  const cube = files.find((f) => f.label === "cube20-pla-020-15infill");
  for (const f of files) {
    if (only && !only.split(",").includes(f.label)) continue;
    await page.goto(`${base}/studio?diag=1`);
    await page.waitForFunction(() => !!window.__spoolroomStudio);
    // Main-thread responsiveness while loading: the longest gap a 16 ms timer sees.
    await page.evaluate(() => {
      window.__lag = { max: 0, over50: 0 };
      let last = performance.now();
      window.__lagTimer = setInterval(() => {
        const now = performance.now();
        const lag = now - last - 16;
        last = now;
        window.__lag.max = Math.max(window.__lag.max, lag);
        if (lag > 50) window.__lag.over50++;
      }, 16);
    });
    const t0 = Date.now();
    await page.getByTestId("studio-file-input").setInputFiles(f.path);
    await page.getByTestId("layer-slider").first().waitFor({ state: "visible" }).catch(() => {});
    const controlsMs = Date.now() - t0;
    await waitPhase("ready");
    const m = await metrics();
    const lag = await page.evaluate(() => { clearInterval(window.__lagTimer); return window.__lag; });
    // Opening another file after this one.
    const t1 = Date.now();
    await page.getByTestId("studio-file-input").setInputFiles(cube.path);
    await page.waitForFunction(() => window.__spoolroomStudio.metrics()?.readyAt && document.querySelector("[data-testid=studio]")?.dataset.phase === "ready", null, { polling: 10 });
    const nextFileMs = Date.now() - t1;
    // Back to the app.
    const t2 = Date.now();
    await page.getByRole("link", { name: "Spoolroom" }).first().click();
    await page.waitForURL((u) => !u.pathname.startsWith("/studio"));
    await page.locator("main").first().waitFor();
    const leaveMs = Date.now() - t2;
    out({ file: f.label, genuine: !!f.genuine, firstChunkMs: m.firstChunkMs, firstFrameSubmittedMs: m.firstFrameMs, controlsVisibleMs: controlsMs, readyMs: m.readyMs, maxMainThreadLagMs: Math.round(lag.max), lagsOver50ms: lag.over50, openNextFileMs: nextFileMs, leaveStudioMs: leaveMs, segments: m.d.extrudeSegments });
  }
  for (const mb of [25, 100]) out({ file: `synthetic ${mb} MB`, rendering: "on", ...(await cancelAt(await synth(mb), "", 0.3)) });
}
await b.close();

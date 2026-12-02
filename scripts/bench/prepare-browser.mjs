/**
 * Prepare-mode browser benchmark (docs/PREPARE_BENCHMARKS.md): imports synthetic closed meshes
 * through the real UI (mesh worker → store → renderer) and records wall time to "on the plate",
 * main-thread heap, and orbit frame time. Needs the dev or prod server and the seeded user.
 *
 *   node scripts/bench/prepare-browser.mjs [triangles...]
 * BENCH_URL (default http://localhost:3000), BENCH_USER / BENCH_PASSWORD, BENCH_CHANNEL, BENCH_HEADED.
 * In this container Chromium renders with SwiftShader (software): frame times are not GPU figures.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const base = process.env.BENCH_URL ?? "http://localhost:3000";
const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const cases = sizes.length ? sizes : [100_000, 500_000, 1_000_000, 2_000_000];
const dir = mkdtempSync(join(tmpdir(), "prep-bench-"));

/** Same torus as scripts/bench/mesh.ts, written as binary STL. */
function torusStl(target) {
  const u = Math.max(8, Math.round(Math.sqrt(target))), v = Math.max(4, Math.round(target / (2 * u)));
  const R = 35, r = 15, n = u * v * 2;
  const buf = Buffer.alloc(84 + n * 50);
  buf.write("spoolroom bench", 0);
  buf.writeUInt32LE(n, 80);
  const P = (i, j) => {
    const a = ((i % u) / u) * Math.PI * 2, b = ((j % v) / v) * Math.PI * 2;
    return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r * Math.sin(b)];
  };
  let o = 84;
  const tri = (p, q, s) => { o += 12; for (const c of [p, q, s]) for (const x of c) { buf.writeFloatLE(x, o); o += 4; } o += 2; };
  for (let i = 0; i < u; i++) for (let j = 0; j < v; j++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
    tri(a, b, c); tri(a, c, d);
  }
  return buf;
}

const b = await chromium.launch({ channel: process.env.BENCH_CHANNEL || undefined, headless: !process.env.BENCH_HEADED });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(600_000);
const cdp = await ctx.newCDPSession(page);
await cdp.send("Performance.enable");
const heapMb = async () => {
  await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  const { metrics } = await cdp.send("Performance.getMetrics");
  return +((metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 1048576).toFixed(1);
};
await page.goto(`${base}/login`);
await page.getByLabel("Email").fill(process.env.BENCH_USER ?? "cleo@spoolroom.test");
await page.getByLabel("Password", { exact: true }).fill(process.env.BENCH_PASSWORD ?? "spoolroom-dev");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });

for (const t of cases) {
  const file = join(dir, `torus-${t}.stl`);
  writeFileSync(file, torusStl(t));
  await page.goto(`${base}/studio?mode=prepare&diag=1`);
  await page.waitForFunction(() => !!window.__spoolroomStudio && !!window.__spoolroomPrepare);
  const heap0 = await heapMb();
  const t0 = Date.now();
  await page.getByTestId("model-file-input").setInputFiles(file);
  await page.waitForFunction(() => window.__spoolroomPrepare.getSnapshot().state.entities.length === 1 && window.__spoolroomPrepare.getSnapshot().jobs.length === 0, null, { polling: 20 });
  const onPlateMs = Date.now() - t0;
  await page.waitForTimeout(300);
  const heap1 = await heapMb();
  const info = await page.evaluate(() => {
    const e = window.__spoolroomStudio.engine;
    return { drawn: e.models.drawnTriangles, geometryMB: +(e.models.geometryBytes / 1048576).toFixed(1), gl: e.diagnostics().gl.renderer };
  });
  const frame = await page.evaluate(() => window.__spoolroomStudio.engine.measure(30, true));
  console.log(JSON.stringify({ triangles: t, fileMB: +(t * 50 / 1048576).toFixed(1), onPlateMs, drawnTriangles: info.drawn, gpuGeometryMB: info.geometryMB, heapBeforeMB: heap0, heapAfterMB: heap1, orbitFrameMs: frame.frameMs, renderer: info.gl }));
}
await b.close();

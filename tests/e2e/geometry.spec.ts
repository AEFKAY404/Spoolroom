/**
 * v2.11 geometry tools, end to end on the real engine: an oversized model is cut with alignment
 * pins, the parts go onto two plates, both are sliced, checked and downloaded; a boolean hole and
 * embossed text are verified in the generated toolpaths, not only in the UI.
 */
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { ZipReader } from "../../src/lib/mesh/zip";

const ENGINE = (() => { try { readFileSync("public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm", { flag: "r" }); return true; } catch { return false; } })();
interface M { id: string; name: string; transform: { position: number[]; scale: number[] }; provenance?: { op: string; detail?: string; connectors?: unknown[] }; text?: { mode: string } }
type S = { getSnapshot(): { meshes: M[]; allMeshes: M[]; state: { plates: unknown[] }; issues: { code: string; severity: string }[] }; addShape(k: string, size?: number): void; select(id: string, add?: boolean): void; boundsOf(m: M): { min: number[]; max: number[] }; setTransforms(m: Map<string, unknown>): void };
const store = (page: Page) => page.evaluate.bind(page);
const snap = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __spoolroomPrepare: S }).__spoolroomPrepare.getSnapshot();
  return { plates: s.state.plates.length, here: s.meshes.map((m) => ({ name: m.name, op: m.provenance?.op, connectors: m.provenance?.connectors?.length ?? 0 })), all: s.allMeshes.length, errors: s.issues.filter((i) => i.severity === "error").map((i) => i.code) };
});

test.beforeEach(async ({ page }) => {
  // Independent mode: no welcome card or hints in the way of the workflow.
  await page.addInitScript(() => localStorage.setItem("spoolroom.guidance.v1", JSON.stringify({ v: 1, mode: "independent", welcomed: true, mascot: true, mascotAnimations: true, dismissed: [] })));
});

test("oversized model → cut with alignment pins → two plates → slice all → download", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(600_000);
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") bodies.push(`${r.method()} ${r.url()}`); });
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as { __spoolroomPrepare?: S }).__spoolroomPrepare);
  await page.getByTestId("studio-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect.poll(async () => (await snap(page)).here.length, { timeout: 60_000 }).toBe(1);
  // 300 × 160 × 20 mm: too long for the SV06's 220 mm plate.
  await page.getByTestId("transform-scale").click();
  await page.getByRole("button", { name: "Uniform" }).click();
  for (const [k, v] of [["w", "300"], ["d", "160"], ["h", "20"]]) { await page.getByTestId(`size-${k}`).fill(v); await page.getByTestId(`size-${k}`).press("Enter"); }
  await expect.poll(async () => (await snap(page)).errors).toContain("outside_xy");

  await page.getByTestId("cut-start").click();
  const cut = page.getByTestId("cut-panel");
  await cut.getByTestId("cut-direction").getByRole("radio", { name: "Across X" }).click();
  await cut.getByTestId("cut-offset-mm").fill("150");
  await cut.getByRole("checkbox", { name: "Place parts on their cut faces" }).uncheck();
  await cut.getByTestId("connector-count").fill("2");
  await cut.getByTestId("connector-auto").click();
  await expect(cut.getByTestId("connector-item")).toHaveCount(2, { timeout: 60_000 });
  await expect(cut.getByTestId("connector-ok")).toContainText("2 pins", { timeout: 30_000 });
  // An impossible placement is caught before cutting: move a pin off the cut surface.
  await cut.getByTestId("connector-v-0").fill("200");
  await expect(cut.getByTestId("connector-issue")).toHaveCount(1, { timeout: 30_000 });
  await expect(cut.getByTestId("cut-apply")).toBeDisabled();
  await cut.getByTestId("connector-auto").click();
  await expect(cut.getByTestId("connector-ok")).toBeVisible({ timeout: 30_000 });
  await cut.getByTestId("cut-apply").click();
  await expect(cut).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await snap(page)).here.map((m) => `${m.name}|${m.op}|${m.connectors}`).sort()).toEqual(["cube20-binary (A)|connectors|2", "cube20-binary (B)|connectors|2"]);

  await page.getByTestId("arrange-options").locator("summary").click();
  await page.getByTestId("arrange-overflow").click();
  await expect.poll(async () => (await snap(page)).plates).toBe(2);
  expect((await snap(page)).errors).toEqual([]);

  await page.getByTestId("plate-menu").click();
  await page.getByTestId("plate-slice-all").click();
  await expect(page.getByTestId("plate-batch")).toHaveCount(0, { timeout: 400_000 });
  await expect(page.getByTestId("slice-error")).toHaveCount(0);
  // Large G-code may ask (a moment later) before rendering in detail: stay with fast rendering.
  await page.getByTestId("detail-dialog").waitFor({ timeout: 8_000 }).then(() => page.getByTestId("detail-cancel").click(), () => {});
  await page.getByRole("tab", { name: "Prepare" }).click();
  await page.getByTestId("plate-menu").click();
  await page.getByTestId("plate-download-all").click();
  const dlg = page.getByTestId("export-dialog");
  await dlg.getByTestId("export-ack").check();
  const [zip] = await Promise.all([page.waitForEvent("download"), dlg.getByTestId("export-confirm").click()]);
  const z = new ZipReader(new Uint8Array(readFileSync((await zip.path())!)));
  const names = [...z.entries.values()].map((e) => e.name);
  expect(names).toHaveLength(2);
  for (const n of names) {
    const text = new TextDecoder().decode(z.read(n));
    expect(text).toMatch(/;TYPE:Outer wall/);
    expect(text).toMatch(/^M104|^M109/m);
  }
  // Local only: nothing posted anywhere.
  expect(bodies.filter((b) => !b.includes("/_next/") && !b.includes("__nextjs"))).toEqual([]);
});

test("a boolean hole and embossed text reach the toolpaths", async ({ page }) => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(400_000);
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as { __spoolroomPrepare?: S }).__spoolroomPrepare);
  // A 30 mm cube with a 12 mm cylinder through its centre.
  const centre = await store(page)(() => {
    const s = (window as unknown as { __spoolroomPrepare: S }).__spoolroomPrepare;
    s.addShape("cube", 30); s.addShape("cylinder", 12);
    const [a, c] = s.getSnapshot().meshes;
    const b = s.boundsOf(a);
    const mid = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
    s.setTransforms(new Map([[c.id, { ...c.transform, position: [mid[0], mid[1], 15], scale: [1, 1, 3] }]]));
    s.select(a.id); s.select(c.id, true);
    return mid;
  });
  await page.getByTestId("boolean-start").click();
  const bp = page.getByTestId("boolean-panel");
  await bp.getByTestId("boolean-op-difference").click();
  await expect(bp.getByTestId("boolean-stats")).toBeVisible({ timeout: 60_000 });
  await bp.getByTestId("boolean-apply").click();
  await expect.poll(async () => (await snap(page)).here.map((m) => m.op)).toEqual(["boolean"]);

  // Emboss text on top: the print gets 1.2 mm taller.
  await page.getByTestId("text-start").click();
  const tp = page.getByTestId("text-panel");
  await tp.getByTestId("text-input").fill("HI");
  await tp.getByTestId("text-size").fill("6");
  await expect(tp.getByTestId("text-size-readout")).toBeVisible({ timeout: 60_000 });
  await tp.getByTestId("text-apply").click();
  await expect.poll(async () => (await snap(page)).here.map((m) => m.op)).toEqual(["text"]);

  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
  if (await page.getByTestId("detail-dialog").isVisible().catch(() => false)) await page.getByTestId("detail-cancel").click();
  await page.getByTestId("download-gcode").click();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const gcode = readFileSync((await dl.path())!, "utf8");
  // Height: the last layer is at 31.2 mm (30 mm cube + 1.2 mm text).
  const zs = [...gcode.matchAll(/^;Z:([\d.]+)/gm)].map((m) => Number(m[1]));
  expect(Math.max(...zs)).toBeCloseTo(31.2, 1);
  // The hole: at mid-height no extrusion comes within 5 mm of the cylinder's axis (radius 6 mm).
  const mid = gcode.split(/^;Z:/m).find((chunk) => Math.abs(parseFloat(chunk) - 15) < 0.11)!;
  expect(mid).toBeTruthy();
  let x = 0, y = 0, near = 0, moves = 0;
  for (const line of mid.split("\n")) {
    const m = /^G1 (?:.*?X([-\d.]+))?(?:.*?Y([-\d.]+))?.*?E([-\d.]+)/.exec(line);
    const g = /^G[01] .*?X([-\d.]+).*?Y([-\d.]+)/.exec(line);
    if (g) { x = Number(g[1]); y = Number(g[2]); }
    if (m && Number(m[3]) > 0) { moves++; if (Math.hypot(x - centre[0], y - centre[1]) < 5) near++; }
  }
  expect(moves).toBeGreaterThan(20);
  expect(near).toBe(0);
});

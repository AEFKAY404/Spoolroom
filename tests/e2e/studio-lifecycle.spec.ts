import { createWriteStream, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { type CDPSession, type Page, expect, test } from "@playwright/test";
import { addSpool, createHousehold, signup } from "./helpers";

/**
 * Studio resource lifecycle. An init script counts, for the whole tab: live Web Workers,
 * pending animation frames, event listeners on window/document/media queries, active
 * Resize/Mutation observers and live WebGL contexts. Every scenario must return each
 * counter to the value it had on the dashboard before Studio was opened. Memory is checked
 * over ten open/close cycles (after forced GC), and a heap snapshot must hold no File.
 */

const real = (name: string) => gunzipSync(readFileSync(`tests/fixtures/gcode/real/prusaslicer/${name}.gcode.gz`));
const CUBE = real("cube20-pla-020-15infill");
const TEE = real("tee-pla-supports");
const GYROID = real("cylinder-pla-gyroid");

type Counters = { workers: number; raf: number; listeners: number; observers: number; contexts: number };
type Win = { __res: () => Counters; __spoolroomStudio?: unknown };

const instrument = () => {
  const w = window as unknown as Record<string, unknown>;
  let workers = 0;
  const workerNames = new Set<string>();
  w.__workerNames = () => [...workerNames];
  const raf = new Set<number>();
  const listeners = new Map<EventTarget, Map<string, Set<unknown>>>();
  const observers = new Set<object>();
  let contexts = 0;

  const W = window.Worker;
  window.Worker = class extends W {
    private alive = true;
    private label: string;
    constructor(url: string | URL, opts?: WorkerOptions) {
      super(url, opts);
      workers++;
      this.label = `${opts?.name ?? "worker"}#${workers}`;
      workerNames.add(this.label);
    }
    terminate() {
      if (this.alive) workers--;
      this.alive = false;
      workerNames.delete(this.label);
      super.terminate();
    }
  } as typeof Worker;

  const rAF = window.requestAnimationFrame.bind(window);
  const cAF = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => {
    const id: number = rAF((t) => {
      raf.delete(id);
      cb(t);
    });
    raf.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    raf.delete(id);
    cAF(id);
  };

  const tracked = (t: EventTarget) => t === window || t === document || (typeof MediaQueryList !== "undefined" && t instanceof MediaQueryList);
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions) {
    if (l && tracked(this)) {
      const byType = listeners.get(this) ?? new Map();
      listeners.set(this, byType);
      const set = byType.get(type) ?? new Set();
      byType.set(type, set);
      set.add(l);
    }
    return add.call(this, type, l, o);
  };
  EventTarget.prototype.removeEventListener = function (type: string, l: EventListenerOrEventListenerObject | null, o?: boolean | EventListenerOptions) {
    if (l && tracked(this)) listeners.get(this)?.get(type)?.delete(l);
    return remove.call(this, type, l, o);
  };

  for (const O of [ResizeObserver, MutationObserver] as unknown as { prototype: { observe: (...a: unknown[]) => void; disconnect: () => void } }[]) {
    const observe = O.prototype.observe;
    const disconnect = O.prototype.disconnect;
    O.prototype.observe = function (...a: unknown[]) {
      observers.add(this);
      return observe.apply(this, a);
    };
    O.prototype.disconnect = function () {
      observers.delete(this);
      return disconnect.call(this);
    };
  }

  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    const had = (this as unknown as { __ctx?: unknown }).__ctx;
    const ctx = (getContext as (...a: unknown[]) => unknown).call(this, type, ...rest);
    if (ctx && !had && (type === "webgl2" || type === "webgl")) {
      (this as unknown as { __ctx?: unknown }).__ctx = ctx;
      contexts++;
      const gl = ctx as WebGL2RenderingContext;
      const getExt = gl.getExtension.bind(gl);
      let counted = false;
      gl.getExtension = ((name: string) => {
        const ext = getExt(name);
        if (name === "WEBGL_lose_context" && ext) {
          const lose = ext.loseContext.bind(ext);
          ext.loseContext = () => {
            if (!counted) contexts--;
            counted = true;
            lose();
          };
        }
        return ext;
      }) as typeof gl.getExtension;
    }
    return ctx;
  } as typeof HTMLCanvasElement.prototype.getContext;

  w.__res = (): Counters => {
    let n = 0;
    for (const byType of listeners.values()) for (const set of byType.values()) n += set.size;
    return { workers, raf: raf.size, listeners: n, observers: observers.size, contexts };
  };
  w.__resTypes = () => {
    const out: Record<string, number> = {};
    for (const [t, byType] of listeners) {
      const who = t === window ? "window" : t === document ? "document" : "media";
      for (const [type, set] of byType) if (set.size) out[`${who}:${type}`] = (out[`${who}:${type}`] ?? 0) + set.size;
    }
    return out;
  };
};

async function setup(page: Page, who: string, printer?: string) {
  await page.addInitScript(instrument);
  await signup(page, who);
  if (printer) {
    await page.goto("/onboarding");
    await page.getByLabel("Household name").fill(`${who} Flat`);
    await page.getByLabel("Your printer").fill(printer);
    await page.getByRole("button", { name: "Create household" }).click();
    await expect(page).toHaveURL(/\/filament\/new/);
  } else await createHousehold(page, `${who} Flat`);
  await addSpool(page, `${who} PLA`, 1000);
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Studio" }).first()).toBeVisible();
}

const counters = (page: Page) => page.evaluate(() => (window as unknown as Win).__res());
/**
 * The baseline, once the page has settled: in development Next's dev tools register a few
 * listeners shortly after load, which must not be blamed on Studio.
 */
async function baseline(page: Page) {
  // Studio is loaded as its own (cross-origin-isolated) document, and leaks can only build up
  // within one document. So the baseline is taken in a document that has already opened and
  // left Studio once; tests then re-enter Studio with Back (a client-side navigation that keeps
  // this document) and must return to exactly this state.
  await page.getByRole("link", { name: "Studio" }).first().click();
  await expect(page).toHaveURL(/\/studio/);
  await page.waitForFunction(() => !!(window as unknown as { __spoolroomStudio?: unknown }).__spoolroomStudio);
  await leave(page);
  await page.waitForLoadState("networkidle");
  let prev = await counters(page);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500);
    const c = await counters(page);
    if (JSON.stringify(c) === JSON.stringify(prev)) return c;
    prev = c;
  }
  return prev;
}
/** Waits until every counter is back at (or, for listeners, at most) the baseline. */
async function expectReleased(page: Page, base: Counters) {
  if (process.env.LIFECYCLE_DEBUG) console.info("[lifecycle] listeners", JSON.stringify(await page.evaluate(() => (window as unknown as { __resTypes: () => unknown }).__resTypes())));
  await expect.poll(async () => {
    const c = await counters(page);
    return { workers: c.workers, raf: c.raf, observers: Math.max(0, c.observers - base.observers), contexts: c.contexts, listenersOver: Math.max(0, c.listeners - base.listeners) };
  }, { timeout: 10_000 }).toEqual({ workers: 0, raf: 0, observers: 0, contexts: 0, listenersOver: 0 });
}

async function enterStudio(page: Page) {
  // Back to Studio within the same document (see baseline()).
  await page.goBack();
  await expect(page).toHaveURL(/\/studio/);
  await expect(page.getByText("Open a G-code file", { exact: true })).toBeVisible();
  await page.waitForFunction(() => !!(window as unknown as { __spoolroomStudio?: unknown }).__spoolroomStudio);
}
async function load(page: Page, name: string, buffer: Buffer) {
  await page.getByTestId("studio-file-input").setInputFiles({ name, mimeType: "text/plain", buffer });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
}
/**
 * Sets the file from inside the page (DataTransfer + change event). Unlike setInputFiles it
 * leaves no DevTools handle on the input, which would otherwise keep every closed Studio's
 * DOM alive and make the heap look like it grows.
 */
async function loadInPage(page: Page, name: string, buffer: Buffer) {
  await page.evaluate(({ name, b64 }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: "text/plain" }));
    const input = document.querySelector<HTMLInputElement>("[data-testid=studio-file-input]")!;
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, { name, b64: buffer.toString("base64") });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
}
async function leave(page: Page) {
  await page.getByRole("link", { name: "Spoolroom" }).first().click();
  await expect(page).not.toHaveURL(/\/studio/);
  await expect(page.getByRole("link", { name: "Studio" }).first()).toBeVisible();
}
async function heapMb(cdp: CDPSession) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return usedSize / 1048576;
}
/**
 * Counts live objects by constructor name in a heap snapshot. Only objects reachable from
 * the GC roots *without* passing through V8PerContextData or FunctionTemplateInfo (where
 * Blink keeps one template/prototype object per DOM type once it has been used — File,
 * Blob, Worker, … — for the page's lifetime) or a function's `prototype` property are
 * counted, so a count is real instances held by something.
 */
async function heapObjects(cdp: CDPSession, names: string[]) {
  await cdp.send("HeapProfiler.collectGarbage");
  let json = "";
  const onChunk = (e: { chunk: string }) => (json += e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  const snap = JSON.parse(json) as {
    snapshot: { meta: { node_fields: string[]; node_types: [string[]]; edge_fields: string[]; edge_types: [string[]] } };
    nodes: number[]; edges: number[]; strings: string[];
  };
  const { node_fields: nf, edge_fields: ef } = snap.snapshot.meta;
  const N = nf.length, E = ef.length;
  const nName = nf.indexOf("name"), nType = nf.indexOf("type"), nEdges = nf.indexOf("edge_count");
  const eType = ef.indexOf("type"), eTo = ef.indexOf("to_node"), eName = ef.indexOf("name_or_index");
  const property = snap.snapshot.meta.edge_types[0].indexOf("property");
  const objectType = snap.snapshot.meta.node_types[0].indexOf("object");
  const weak = snap.snapshot.meta.edge_types[0].indexOf("weak");
  const count = snap.nodes.length / N;
  const firstEdge = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++) firstEdge[i + 1] = firstEdge[i] + snap.nodes[i * N + nEdges] * E;
  // Objects that are some function's `prototype` (File.prototype, Worker.prototype, …).
  const isPrototype = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += E) {
      if (snap.edges[e + eType] === property && snap.strings[snap.edges[e + eName]] === "prototype") isPrototype[snap.edges[e + eTo] / N] = 1;
    }
  }
  const seen = new Uint8Array(count);
  const queue = [0];
  seen[0] = 1;
  const out: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));
  while (queue.length) {
    const i = queue.pop()!;
    const name = snap.strings[snap.nodes[i * N + nName]];
    if (name.includes("V8PerContextData") || name.includes("FunctionTemplateInfo")) continue;
    if (snap.nodes[i * N + nType] === objectType && name in out && !isPrototype[i]) out[name]++;
    for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += E) {
      if (snap.edges[e + eType] === weak) continue;
      // Handles the test harness holds (Playwright element handles) aren't the app's.
      if (name === "(Global handles)" && String(snap.strings[snap.edges[e + eName]] ?? "").includes("DevTools")) continue;
      const to = snap.edges[e + eTo] / N;
      if (!seen[to]) {
        seen[to] = 1;
        queue.push(to);
      }
    }
  }
  if (process.env.SNAPSHOT_OUT) (await import("node:fs")).writeFileSync(process.env.SNAPSHOT_OUT, json);
  return out;
}

async function layered(mb: number): Promise<string> {
  const path = join(tmpdir(), `spoolroom-lifecycle-${mb}mb.gcode`);
  if (existsSync(path) && statSync(path).size > mb * 1048576) return path;
  const ws = createWriteStream(path);
  ws.write("; synthetic test file (not slicer output)\nM83\nG1 F1800\n");
  let written = 0;
  for (let layer = 1; written < mb * 1048576; layer++) {
    let block = `;LAYER_CHANGE\n;Z:${(layer * 0.2).toFixed(2)}\n;TYPE:External perimeter\nG1 Z${(layer * 0.2).toFixed(2)}\n`;
    for (let i = 0; i < 2000; i++) block += `G1 X${(100 + (i % 40)).toFixed(2)} Y${(100 + Math.floor(i / 40) * 0.4).toFixed(2)} E0.03\n`;
    if (!ws.write(block)) await new Promise<void>((r) => ws.once("drain", () => r()));
    written += block.length;
  }
  await new Promise<void>((r) => ws.end(() => r()));
  return path;
}

test.describe("Studio lifecycle", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "uses Chromium DevTools for GC and heap snapshots");

  test("same file, different files and small → large → small release everything when Studio closes", async ({ page }) => {
    test.setTimeout(240_000);
    await setup(page, "Cycler");
    const base = await baseline(page);
    if (process.env.LIFECYCLE_DEBUG) console.info("[lifecycle] base listeners", JSON.stringify(await page.evaluate(() => (window as unknown as { __resTypes: () => unknown }).__resTypes())));
    await enterStudio(page);
    for (let i = 0; i < 3; i++) await load(page, "cube.gcode", CUBE);
    const one = await page.evaluate(() => (window as unknown as { __spoolroomStudio: { engine: { diagnostics(): { extrudeSegments: number } } } }).__spoolroomStudio.engine.diagnostics().extrudeSegments);
    await load(page, "tee.gcode", TEE);
    await load(page, "gyroid.gcode", GYROID);
    await load(page, "big.gcode", readFileSync(await layered(20)));
    await load(page, "cube.gcode", CUBE);
    // Replacing a file replaces the geometry (nothing accumulates), with at most one worker at a time.
    expect(await page.evaluate(() => (window as unknown as { __spoolroomStudio: { engine: { diagnostics(): { extrudeSegments: number } } } }).__spoolroomStudio.engine.diagnostics().extrudeSegments)).toBe(one);
    const during = await counters(page);
    expect(during.workers).toBe(0);
    expect(during.contexts).toBe(1);
    await leave(page);
    await expectReleased(page, base);
    expect(await page.evaluate(() => !!(window as unknown as Win).__spoolroomStudio)).toBe(false);
  });

  test("leaving during parsing and during playback stops the worker and the render loop", async ({ page }) => {
    test.setTimeout(180_000);
    const big = await layered(60);
    await setup(page, "Leaver");
    const base = await baseline(page);

    await enterStudio(page);
    await page.getByTestId("studio-file-input").setInputFiles(big);
    await expect(page.getByRole("progressbar", { name: "Building 3D preview" })).toBeVisible();
    expect((await counters(page)).workers).toBe(1);
    await leave(page);
    await expectReleased(page, base);

    await enterStudio(page);
    await load(page, "cube.gcode", CUBE);
    await page.getByTestId("play-toggle").click();
    await expect.poll(async () => (await counters(page)).raf).toBeGreaterThan(0);
    await leave(page);
    await expectReleased(page, base);

    // Back and forward: Studio comes back empty (nothing cached) and leaves cleanly again.
    await page.goBack();
    await expect(page).toHaveURL(/\/studio/);
    await expect(page.getByText("Open a G-code file", { exact: true })).toBeVisible();
    expect((await counters(page)).contexts).toBe(1);
    await page.goForward();
    await expect(page).not.toHaveURL(/\/studio/);
    await expectReleased(page, base);
  });

  test("ten open/close cycles: no sustained memory growth, and no File is retained", async ({ page, context }) => {
    test.setTimeout(300_000);
    await setup(page, "Tenner");
    const cdp = await context.newCDPSession(page);
    const base = await baseline(page);
    if (process.env.LIFECYCLE_DEBUG) console.info("[lifecycle] base listeners", JSON.stringify(await page.evaluate(() => (window as unknown as { __resTypes: () => unknown }).__resTypes())));
    const heap: number[] = [await heapMb(cdp)];
    for (let i = 0; i < 10; i++) {
      await enterStudio(page);
      await loadInPage(page, `gyroid-${i}.gcode`, GYROID);
      await leave(page);
      await expectReleased(page, base);
      heap.push(await heapMb(cdp));
    }
    console.info(`[lifecycle] main-thread heap after GC, MB: ${heap.map((h) => h.toFixed(1)).join(" → ")}`);
    // The first cycles warm caches (route code, JIT); after that the heap must plateau.
    const early = (heap[2] + heap[3] + heap[4]) / 3;
    const late = (heap[8] + heap[9] + heap[10]) / 3;
    // Production build: < 1 MB. The dev server (no E2E_BASE_URL) runs development React,
    // which keeps extra debug data per render, so it gets more room; the retained-object
    // check below is the same for both.
    expect(late - early).toBeLessThan(process.env.E2E_BASE_URL ? 1 : 2.5);
    // DOM types keep their names in production builds (app classes are minified).
    const objects = await heapObjects(cdp, ["File", "Blob", "Worker", "WebGL2RenderingContext", "HTMLCanvasElement", "ResizeObserver"]);
    console.info(`[lifecycle] heap snapshot after leaving: ${JSON.stringify(objects)}`);
    expect(objects).toEqual({ File: 0, Blob: 0, Worker: 0, WebGL2RenderingContext: 0, HTMLCanvasElement: 0, ResizeObserver: 0 });
  });

  test("the Analyze ↔ Studio hand-off is kept only on the way back to Analyze, and released after", async ({ page, context }) => {
    test.setTimeout(120_000);
    await setup(page, "Handoff");
    const cdp = await context.newCDPSession(page);
    const files = async () => (await heapObjects(cdp, ["File"])).File;
    for (const way of ["link", "browser back"] as const) {
      await page.getByRole("link", { name: "Analyze G-code" }).first().click();
      await expect(page).toHaveURL(/\/register/);
      await page.locator("input[type=file]").first().setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: CUBE });
      await page.getByTestId("open-in-studio").click();
      await expect(page).toHaveURL(/\/studio/);
      await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
      if (way === "link") await page.getByRole("link", { name: "Analyze" }).first().click();
      else await page.goBack();
      await expect(page).toHaveURL(/\/register/);
      // Analyze has the same file again without asking for it.
      await expect(page.getByTestId("open-in-studio")).toBeVisible();
      await expect(page.getByText("cube.gcode").first()).toBeVisible();
      await page.getByRole("link", { name: "Overview" }).first().click();
      await expect(page).toHaveURL(/\/dashboard$/);
      expect(await files()).toBe(0);
    }
  });

  test("Prepare: ten import/clear cycles release models; leaving mid-import stops the worker; closing frees everything", async ({ page, context }) => {
    test.setTimeout(300_000);
    await setup(page, "Modeller");
    const cdp = await context.newCDPSession(page);
    const base = await baseline(page);
    await enterStudio(page);
    await page.getByRole("tab", { name: "Prepare" }).click();
    const models = ["cube20-binary.stl", "tee_overhang.stl", "cylinder30x40.stl"].map((n) => ({ name: n, b64: readFileSync(`tests/fixtures/models/${n}`).toString("base64") }));
    const importInPage = () => page.evaluate((files) => {
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name));
      const input = document.querySelector<HTMLInputElement>("[data-testid=model-file-input]")!;
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, models);
    type P = { __spoolroomPrepare: { getSnapshot(): { meshes: unknown[]; jobs: unknown[] }; assets: Map<string, unknown> } };
    const prep = () => page.evaluate(() => {
      const p = (window as unknown as P).__spoolroomPrepare;
      return { meshes: p.getSnapshot().meshes.length, jobs: p.getSnapshot().jobs.length, assets: p.assets.size };
    });
    const heap: number[] = [];
    for (let i = 0; i < 10; i++) {
      await importInPage();
      await expect.poll(async () => { const p = await prep(); return p.jobs === 0 ? p.meshes : -1; }, { timeout: 60_000 }).toBe(3);
      page.once("dialog", (d) => d.accept());
      await page.getByTestId("clear-plate").click();
      await expect.poll(prep).toEqual({ meshes: 0, jobs: 0, assets: 0 });
      // Geometry workers (health checks, orientation metrics) stop when Prepare's insights see
      // their assets gone — the effect after the store change, so allow that one render.
      await expect.poll(async () => page.evaluate(() => (window as unknown as { __workerNames: () => string[] }).__workerNames()), { timeout: 2000 }).toEqual([]);
      expect((await counters(page)).workers).toBe(0);
      heap.push(await heapMb(cdp));
    }
    console.info(`[lifecycle] Prepare heap after GC per import/clear cycle, MB: ${heap.map((h) => h.toFixed(1)).join(" → ")}`);
    expect((heap[7] + heap[8] + heap[9]) / 3 - (heap[1] + heap[2] + heap[3]) / 3).toBeLessThan(process.env.E2E_BASE_URL ? 1 : 2.5);
    // Leave while models are being read: the worker stops (the "unsaved models" prompt is accepted).
    page.on("dialog", (d) => d.accept());
    await importInPage();
    await leave(page);
    await expectReleased(page, base);
    const objects = await heapObjects(cdp, ["File", "Blob", "Worker", "WebGL2RenderingContext", "HTMLCanvasElement"]);
    expect(objects).toEqual({ File: 0, Blob: 0, Worker: 0, WebGL2RenderingContext: 0, HTMLCanvasElement: 0 });
  });

  test("Slicing: repeated slices keep one engine worker; leaving Studio stops it and frees the G-code", async ({ page, context }) => {
    test.skip(!existsSync("public/engines/orcawasm/2.4.2-patch29-sr1/slicer-mt.wasm"), "slicing engine not fetched (npm run engine:fetch)");
    test.setTimeout(480_000);
    await setup(page, "Slicelife", "Sovol SV06");
    const cdp = await context.newCDPSession(page);
    const base = await baseline(page);
    await enterStudio(page);
    await page.getByRole("tab", { name: "Prepare" }).click();
    await page.evaluate((b64) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "cube.stl"));
      const input = document.querySelector<HTMLInputElement>("[data-testid=model-file-input]")!;
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, readFileSync("tests/fixtures/models/cube20-binary.stl").toString("base64"));
    await expect(page.getByTestId("slice-plate")).toBeEnabled({ timeout: 60_000 });
    for (let i = 0; i < 3; i++) {
      if (i) await page.getByRole("tab", { name: "Prepare" }).click();
      await page.getByTestId("slice-plate").click();
      await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 240_000 });
      await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
      // Only the engine worker remains (reused; the preview's analysis worker has finished).
      await expect.poll(async () => (await counters(page)).workers).toBe(1);
    }
    page.on("dialog", (d) => d.accept());
    await leave(page);
    await expectReleased(page, base);
    const objects = await heapObjects(cdp, ["File", "Worker"]);
    expect(objects).toEqual({ File: 0, Worker: 0 });
  });

  test("Projects and plates: reopening a project and switching plates replace everything — assets, GPU geometry, workers", async ({ page }) => {
    test.setTimeout(240_000);
    page.on("dialog", (d) => d.accept());
    await page.addInitScript(instrument);
    await page.goto("/slice");
    type S = { __spoolroomPrepare: { addShape(k: string): void; addPlate(): void; setActivePlate?(id: string): void; assets: Map<string, unknown>; getSnapshot(): { state: { plates: { id: string }[] } } }; __spoolroomStudio: { engine: { models: { geometryBytes: number; instanceCount: number } } } };
    await page.waitForFunction(() => !!(window as unknown as S).__spoolroomPrepare);
    await page.evaluate(() => { const p = (window as unknown as S).__spoolroomPrepare; p.addShape("cube"); p.addShape("cylinder"); p.addPlate(); p.addShape("sphere"); });
    await page.getByTestId("project-button").click();
    await page.getByTestId("project-export").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-project-confirm").click()]);
    const file = (await dl.path())!;
    const state = () => page.evaluate(() => {
      const w = window as unknown as S;
      return { assets: w.__spoolroomPrepare.assets.size, bytes: w.__spoolroomStudio.engine.models.geometryBytes, workers: (window as unknown as { __res(): { workers: number } }).__res().workers };
    });
    const after: { assets: number; bytes: number; workers: number }[] = [];
    for (let i = 0; i < 5; i++) {
      await page.getByTestId("project-file-input").setInputFiles(file);
      await expect.poll(() => state().then((s) => s.assets), { timeout: 30_000 }).toBe(3);
      // Switch plates back and forth: nothing is created or kept per switch.
      for (const k of [1, 0, 1]) await page.evaluate((n) => { const p = (window as unknown as S).__spoolroomPrepare; p.setActivePlate!(p.getSnapshot().state.plates[n].id); }, k);
      // Workers that belong to a loaded model (the Insights stats worker, the engine) may stay;
      // reopening must not add more.
      await page.waitForTimeout(1500);
      after.push(await state());
    }
    console.info(`[lifecycle] after each reopen: ${JSON.stringify(after)}`);
    // The same project each time: exactly its three assets, the same GPU memory, the same workers.
    expect(after[0].workers).toBeLessThanOrEqual(2);
    expect(new Set(after.map((a) => JSON.stringify(a))).size).toBe(1);
  });
});

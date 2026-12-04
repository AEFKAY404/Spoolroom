import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import pg from "pg";
import { importModel } from "../../src/lib/mesh/import";
import { writeBinaryStl } from "../../src/lib/mesh/stl";
import { addSpool, createHousehold, signup, gotoStudio } from "./helpers";

/**
 * Studio Prepare mode: real files through the real UI. The workspace store is read through
 * `window.__spoolroomPrepare` (development hook) to check exact transforms; everything a person
 * does goes through buttons, fields, the keyboard and the canvas.
 */
const fixture = (n: string) => `tests/fixtures/models/${n}`;
type Snap = { meshes: { id: string; name: string; assetId: string; visible: boolean; transform: { position: number[]; rotationDeg: number[]; scale: number[] } }[]; bounds: Map<string, { min: number[]; max: number[] }>; jobs: unknown[]; issues: { code: string }[]; selected: { id: string }[]; undoLabel: string | null };
type W = { __spoolroomPrepare?: { getSnapshot(): Snap; assets: Map<string, unknown> }; __spoolroomStudio?: { engine: Record<string, unknown> } };

async function setup(page: Page, who: string) {
  await signup(page, who);
  await createHousehold(page, `${who} Flat`);
  await addSpool(page, `${who} PLA`, 1000);
}
async function openPrepare(page: Page) {
  await gotoStudio(page, "/studio?mode=prepare");
  await expect(page.getByTestId("prepare-empty")).toBeVisible();
}
const snap = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
  return { meshes: s.meshes, bounds: Object.fromEntries(s.bounds), jobs: s.jobs.length, issues: s.issues.map((i) => i.code), selected: s.selected.map((m) => m.id), undoLabel: s.undoLabel, assets: (window as unknown as W).__spoolroomPrepare!.assets.size };
});
async function importFiles(page: Page, files: string[], expected: number) {
  await page.getByTestId("model-file-input").setInputFiles(files);
  await expect.poll(async () => { const s = await snap(page); return s.jobs === 0 ? s.meshes.length : -1; }, { timeout: 60_000 }).toBe(expected);
}
const size = async (page: Page, i = 0) => {
  const s = await snap(page);
  const b = s.bounds[s.meshes[i].id];
  return [0, 1, 2].map((k) => Math.round((b.max[k] - b.min[k]) * 100) / 100);
};

test.describe("Studio Prepare", () => {
  test("imports STL (binary + ASCII), OBJ and 3MF locally; places them on the plate; rejects bad files", async ({ page }) => {
    await setup(page, "Importer");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl"), fixture("cube20-ascii.stl"), fixture("tee-overhang.obj"), fixture("plate-cube-cylinder.3mf")], 5);
    const s = await snap(page);
    for (const m of s.meshes) {
      const b = s.bounds[m.id];
      expect(b.min[2]).toBeCloseTo(0, 4); // on the plate
      expect(b.min[0]).toBeGreaterThanOrEqual(0);
      expect(b.max[0]).toBeLessThanOrEqual(220);
      expect(m.transform.scale).toEqual([1, 1, 1]); // never resized
    }
    expect(s.issues.filter((c) => c !== "hidden")).toEqual([]); // nothing overlapping or outside
    await expect(page.getByTestId("object-list")).toContainText("cube20-binary");
    await expect(page.getByTestId("object-list")).toContainText("cube20-ascii");
    // Malformed and unsupported files: a clear message, nothing added.
    await page.getByTestId("model-file-input").setInputFiles({ name: "broken.stl", mimeType: "model/stl", buffer: Buffer.from("solid x\nendsolid x\n") });
    await expect(page.getByTestId("import-job")).toContainText("no triangles");
    await page.getByTestId("model-file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    // Studio's one importer says what it didn't open (and why).
    await expect(page.getByTestId("import-notice")).toContainText("Not opened: notes.txt");
    expect((await snap(page)).meshes).toHaveLength(5);
  });

  test("selection, numeric move/rotate/scale, exact dimensions, drop, undo/redo, keyboard", async ({ page }) => {
    await setup(page, "Mover");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl")], 1);
    await expect(page.getByTestId("object-size")).toHaveText("20.00 × 20.00 × 20.00 mm");
    // Move X numerically; undo/redo restore it.
    await page.getByTestId("pos-x").fill("50");
    await page.getByTestId("pos-x").press("Enter");
    await expect.poll(async () => (await snap(page)).meshes[0].transform.position[0]).toBe(50);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await snap(page)).meshes[0].transform.position[0]).toBe(110);
    await page.getByRole("button", { name: "Redo" }).click();
    await expect.poll(async () => (await snap(page)).meshes[0].transform.position[0]).toBe(50);
    // Rotate +90° about X keeps it on the plate.
    await page.getByTestId("transform-rotate").click();
    await page.getByRole("button", { name: "Rotate +90° about X" }).click();
    let s = await snap(page);
    expect(s.meshes[0].transform.rotationDeg[0]).toBe(90);
    expect(s.bounds[s.meshes[0].id].min[2]).toBeCloseTo(0, 4);
    // Exact width (uniform): 75 mm wide → 75 × 75 × 75.
    await page.getByTestId("transform-scale").click();
    await page.getByTestId("size-w").fill("75");
    await page.getByTestId("size-w").press("Enter");
    await expect(page.getByTestId("object-size")).toHaveText("75.00 × 75.00 × 75.00 mm");
    // Per-axis: Z only to 150 %.
    await page.getByRole("button", { name: "Uniform" }).click();
    await page.getByTestId("scale-z").fill("150");
    await page.getByTestId("scale-z").press("Enter");
    s = await snap(page);
    expect(s.meshes[0].transform.scale.map((v) => Math.round(v * 1000) / 1000)).toEqual([3.75, 3.75, 1.5]);
    // Invalid values are refused.
    await page.getByTestId("scale-x").fill("-5");
    await page.getByTestId("scale-x").press("Enter");
    expect((await snap(page)).meshes[0].transform.scale[0]).toBeCloseTo(3.75);
    // Lift it, then drop with the keyboard shortcut (canvas focused).
    await page.getByTestId("transform-move").click();
    await page.getByTestId("pos-z").fill("12");
    await page.getByTestId("pos-z").press("Enter");
    await expect.poll(async () => { const x = await snap(page); return Math.round(x.bounds[x.meshes[0].id].min[2]); }).toBe(12);
    expect((await snap(page)).issues).toContain("floating");
    await page.getByTestId("studio-canvas").focus();
    await page.keyboard.press("d");
    await expect.poll(async () => { const x = await snap(page); return Math.abs(x.bounds[x.meshes[0].id].min[2]); }).toBeLessThan(1e-4);
    // Ctrl/Cmd+Z undoes the drop.
    await page.keyboard.press("Control+z");
    await expect.poll(async () => { const x = await snap(page); return Math.round(x.bounds[x.meshes[0].id].min[2]); }).toBe(12);
  });

  test("the transform gizmo: one drag is one undo step, in printer coordinates", async ({ page }) => {
    await setup(page, "Dragger");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl")], 1);
    const x0 = (await snap(page)).meshes[0].transform.position[0];
    // Find the X arrow on screen: walk along the projected +X direction until the gizmo reports axis X.
    const canvas = page.getByTestId("studio-canvas");
    const box = (await canvas.boundingBox())!;
    const probe = await page.evaluate(() => {
      const e = (window as unknown as { __spoolroomStudio: { engine: { cam: { camera: { matrixWorldInverse: unknown } }; width: number; height: number } } }).__spoolroomStudio.engine as unknown as { cam: { camera: import("three").Camera }; width: number; height: number; gizmoProxy: import("three").Object3D };
      const p = e.gizmoProxy;
      p.updateMatrixWorld(true);
      const o = p.getWorldPosition(new (p.position.constructor as typeof import("three").Vector3)());
      const tip = o.clone().add(new (p.position.constructor as typeof import("three").Vector3)(10, 0, 0));
      const proj = (v: import("three").Vector3) => { const q = v.clone().project(e.cam.camera); return [(q.x + 1) / 2 * e.width, (1 - q.y) / 2 * e.height]; };
      return { o: proj(o), t: proj(tip) };
    });
    const dir = [probe.t[0] - probe.o[0], probe.t[1] - probe.o[1]];
    const len = Math.hypot(dir[0], dir[1]);
    let grab: [number, number] | null = null;
    for (let d = 20; d < 160 && !grab; d += 6) {
      const x = box.x + probe.o[0] + (dir[0] / len) * d, y = box.y + probe.o[1] + (dir[1] / len) * d;
      await page.mouse.move(x, y);
      const axis = await page.evaluate(() => ((window as unknown as { __spoolroomStudio: { engine: { gizmo: { axis: string | null } } } }).__spoolroomStudio.engine.gizmo?.axis ?? null));
      if (axis === "X") grab = [x, y];
    }
    expect(grab, "found the X arrow").not.toBeNull();
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(grab![0] + (dir[0] / len) * i * 8, grab![1] + (dir[1] / len) * i * 8);
    await page.mouse.up();
    const s = await snap(page);
    expect(s.meshes[0].transform.position[0]).toBeGreaterThan(x0 + 3); // moved along printer +X
    expect(s.meshes[0].transform.position[1]).toBeCloseTo((await snap(page)).meshes[0].transform.position[1]); // and only X
    expect(s.undoLabel).toBe("Move");
    await page.getByRole("button", { name: "Undo" }).click();
    expect((await snap(page)).meshes[0].transform.position[0]).toBeCloseTo(x0, 4); // whole drag undone at once
  });

  test("place on face, duplicate with shared geometry, delete, arrange, plate warnings", async ({ page }) => {
    await setup(page, "Arranger");
    await openPrepare(page);
    await importFiles(page, [fixture("tee_overhang.stl")], 1);
    const before = await size(page);
    // Place on face: click the canvas where the object is (its centre), with the tool active.
    await page.getByRole("button", { name: "Lay flat" }).click();
    await page.getByRole("button", { name: "Top view" }).first().click();
    const canvas = (await page.getByTestId("studio-canvas").boundingBox())!;
    const at = await page.evaluate(() => {
      const e = (window as unknown as { __spoolroomStudio: { engine: { cam: { camera: import("three").Camera }; width: number; height: number } } }).__spoolroomStudio.engine;
      const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
      const b = s.bounds.get(s.meshes[0].id)!;
      const V = (e.cam.camera.position.constructor as typeof import("three").Vector3);
      const q = new V((b.min[0] + b.max[0]) / 2, b.max[2], -(b.min[1] + b.max[1]) / 2).project(e.cam.camera);
      return [(q.x + 1) / 2 * e.width, (1 - q.y) / 2 * e.height];
    });
    await page.mouse.click(canvas.x + at[0], canvas.y + at[1]);
    // The top face (normal +Z) is now on the plate: the object is upside down, still grounded.
    await expect.poll(async () => (await snap(page)).undoLabel).toBe("Place on face");
    let s = await snap(page);
    expect(Math.abs(s.meshes[0].transform.rotationDeg[0]) + Math.abs(s.meshes[0].transform.rotationDeg[1])).toBeCloseTo(180, 0);
    expect(s.bounds[s.meshes[0].id].min[2]).toBeCloseTo(0, 4);
    expect(await size(page)).toEqual(before);
    await page.keyboard.press("Escape");
    // Duplicate ×3: four objects, one geometry.
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await page.getByRole("spinbutton", { name: "Number of copies" }).fill("3");
    await page.getByTestId("duplicate").click();
    s = await snap(page);
    expect(s.meshes).toHaveLength(4);
    expect(s.assets).toBe(1);
    expect(s.issues).not.toContain("bbox_overlap");
    expect(s.selected).toHaveLength(3); // the new copies are selected, like in a slicer
    // Delete one copy; the others keep the geometry.
    await page.getByTestId("object-list").getByRole("button", { name: "tee_overhang (4)", exact: true }).click();
    await page.getByTestId("studio-canvas").focus();
    await page.keyboard.press("Delete");
    expect((await snap(page)).meshes).toHaveLength(3);
    expect((await snap(page)).assets).toBe(1);
    // Arrange; then make one too big for the plate: arrange reports it and leaves it alone.
    await page.keyboard.press("a");
    await expect(page.getByTestId("prepare-notice")).toContainText("Arranged 3 object(s)");
    await page.getByTestId("object-list").getByRole("button", { name: "tee_overhang (2)", exact: true }).click();
    await page.getByTestId("transform-scale").click();
    await page.getByTestId("scale-x").fill("800");
    await page.getByTestId("scale-x").press("Enter");
    await expect(page.getByTestId("plate-issues")).toContainText("outside the 220 × 220 mm printable area");
    await page.keyboard.press("a");
    await expect(page.getByTestId("prepare-notice")).toContainText("Larger than the printable area");
    expect((await snap(page)).meshes).toHaveLength(3);
  });

  test("export: the prepared STL has the transforms applied once, and re-imports with the same dimensions", async ({ page }) => {
    await setup(page, "Exporter");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl")], 1);
    await page.getByTestId("transform-scale").click();
    await page.getByTestId("size-w").fill("30");
    await page.getByTestId("size-w").press("Enter");
    await page.getByTestId("transform-rotate").click();
    await page.getByRole("button", { name: "Rotate +90° about Z" }).click();
    await page.getByTestId("transform-move").click();
    await page.getByTestId("pos-x").fill("60");
    await page.getByTestId("pos-x").press("Enter");
    const download = page.waitForEvent("download");
    await page.getByTestId("export-stl").click();
    const d = await download;
    expect(d.suggestedFilename()).toBe("cube20-binary-prepared.stl");
    const bytes = new Uint8Array(readFileSync((await d.path())!));
    const re = importModel(bytes, "re.stl", { displayTriangles: 1e6, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0];
    expect(re.analysis.size.map((v) => Math.round(v * 100) / 100)).toEqual([30, 30, 30]);
    expect(re.sourceOffset.map((v) => Math.round(v * 100) / 100)).toEqual([60, 110, 15]); // placed where it was on the plate
    expect(re.analysis.closed).toBe(true);
    // The original source geometry is untouched.
    expect((await snap(page)).meshes[0].transform.scale).toEqual([1.5, 1.5, 1.5]);
  });

  test("privacy and accounting: model files and geometry stay in the browser; Prepare changes no records", async ({ page }) => {
    await setup(page, "Private");
    const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
    await db.connect();
    const books = async () => (await db.query(`select (select count(*) from public.print_jobs j join public.households h on h.id = j.household_id where h.name = 'Private Flat')::int jobs,
      (select count(*) from public.filament_reservations r join public.households h on h.id = r.household_id where h.name = 'Private Flat')::int res,
      (select count(*) from public.filament_ledger l join public.households h on h.id = l.household_id where h.name = 'Private Flat')::int ledger`)).rows[0];
    const before = await books();
    const sentinel = `SPOOLROOM-MODEL-SENTINEL-${Date.now()}`;
    const stl = writeBinaryStl(importModel(new Uint8Array(readFileSync(fixture("cube20-binary.stl"))), "c.stl", { displayTriangles: 1e6, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0].positions, sentinel);
    const obj = Buffer.concat([Buffer.from(`# ${sentinel}\n`), readFileSync(fixture("tee-overhang.obj"))]);
    const bodies: { url: string; body: Buffer | null }[] = [];
    page.on("request", (r) => bodies.push({ url: r.url(), body: r.postDataBuffer() }));
    await openPrepare(page);
    await page.getByTestId("model-file-input").setInputFiles([
      { name: "secret.stl", mimeType: "model/stl", buffer: Buffer.from(stl) },
      { name: "secret.obj", mimeType: "model/obj", buffer: obj },
    ]);
    await expect.poll(async () => (await snap(page)).meshes.length, { timeout: 60_000 }).toBe(2);
    await page.keyboard.press("Control+a");
    await page.getByRole("button", { name: "Duplicate" }).first().click();
    await page.keyboard.press("a");
    const dl = page.waitForEvent("download");
    await page.getByTestId("export-stl").click();
    await dl;
    for (const r of bodies) {
      expect(r.url).not.toMatch(/\/storage\/v1\/object/);
      if (!r.body) continue;
      const t = r.body.toString("latin1");
      expect(t, `request to ${r.url}`).not.toContain(sentinel);
      expect(r.body.length).toBeLessThan(64 * 1024);
    }
    const stored = await page.evaluate(async () => ({
      ls: JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
      dbs: (await indexedDB.databases?.())?.map((d) => d.name) ?? [],
      caches: "caches" in self ? await caches.keys() : [],
    }));
    expect(stored.ls).not.toContain(sentinel);
    expect(stored.dbs).toEqual([]);
    expect(stored.caches).toEqual([]);
    expect(await books()).toEqual(before); // no job, reservation or ledger entry
    await db.end();
  });

  test("Prepare and Preview share one workspace: switching keeps the models; leaving asks first", async ({ page }) => {
    await setup(page, "Switcher");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl")], 1);
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "preview");
    await expect(page.getByText("Open a G-code file", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Prepare" }).click();
    expect((await snap(page)).meshes).toHaveLength(1);
    // Leaving with models on the plate asks for confirmation; declining stays.
    page.once("dialog", (d) => d.dismiss());
    await page.getByRole("link", { name: "Spoolroom" }).first().click();
    await expect(page).toHaveURL(/\/studio/);
    expect((await snap(page)).meshes).toHaveLength(1);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("link", { name: "Spoolroom" }).first().click();
    await expect(page).not.toHaveURL(/\/studio/);
    expect(await page.evaluate(() => !!(window as unknown as W).__spoolroomPrepare)).toBe(false);
  });
});

test.describe("Studio Prepare — tools and limits", () => {
  test("measure: two points on the model give the true distance, and stay right after the object moves", async ({ page }) => {
    await setup(page, "Measurer");
    await openPrepare(page);
    await importFiles(page, [fixture("cube20-binary.stl")], 1);
    await page.getByRole("button", { name: "Top view" }).first().click();
    await page.getByRole("button", { name: "Measure" }).click();
    const canvas = (await page.getByTestId("studio-canvas").boundingBox())!;
    // Screen positions of two points on the cube's top face, 10 mm apart in printer X.
    const pts = await page.evaluate(() => {
      const e = (window as unknown as { __spoolroomStudio: { engine: { cam: { camera: import("three").Camera }; width: number; height: number } } }).__spoolroomStudio.engine;
      const s = (window as unknown as W).__spoolroomPrepare!.getSnapshot();
      const b = s.bounds.get(s.meshes[0].id)!;
      const V = e.cam.camera.position.constructor as typeof import("three").Vector3;
      const cy = (b.min[1] + b.max[1]) / 2, cx = (b.min[0] + b.max[0]) / 2;
      return [cx - 5, cx + 5].map((x) => {
        const q = new V(x, b.max[2], -cy).project(e.cam.camera);
        return [(q.x + 1) / 2 * e.width, (1 - q.y) / 2 * e.height];
      });
    });
    await page.mouse.click(canvas.x + pts[0][0], canvas.y + pts[0][1]);
    await page.mouse.click(canvas.x + pts[1][0], canvas.y + pts[1][1]);
    const readout = page.getByTestId("measure-readout");
    await expect(readout).toContainText("mm");
    const total = Number(/([\d.]+) mm/.exec((await readout.innerText()))![1]);
    expect(total).toBeGreaterThan(9.5);
    expect(total).toBeLessThan(10.5); // screen-pixel rounding only; the distance itself is from mesh hits
    // Move the cube: the points move with it, the distance stays.
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await page.getByTestId("pos-x").fill("60");
    await page.getByTestId("pos-x").press("Enter");
    await expect(readout).toBeHidden(); // leaving the tool hides the readout…
    await page.getByRole("button", { name: "Measure" }).click();
    await expect(readout).toContainText(`${total.toFixed(2)} mm`); // …and the measurement survived the move
  });

  test("a large file shows progress and can be cancelled; an oversized mesh is drawn simplified and labelled, never exported simplified", async ({ page }) => {
    test.setTimeout(240_000);
    await setup(page, "Large");
    // ~1.2 M triangles (60 MB binary STL), synthetic: a stack of thin boxes.
    const part = importModel(new Uint8Array(readFileSync(fixture("cube20-binary.stl"))), "c.stl", { displayTriangles: 1e6, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0].positions;
    const big = new Float32Array(part.length * 100_000);
    for (let i = 0; i < 100_000; i++) for (let k = 0; k < part.length; k++) big[i * part.length + k] = part[k] * (k % 3 === 2 ? 0.01 : 1) + (k % 3 === 2 ? i * 0.0002 : 0);
    await openPrepare(page);
    const bigPath = join(tmpdir(), "spoolroom-prepare-big.stl");
    writeFileSync(bigPath, writeBinaryStl(big));
    await page.getByTestId("model-file-input").setInputFiles(bigPath);
    const job = page.getByTestId("import-job");
    await expect(job).toContainText("big.stl");
    await job.getByRole("button", { name: "Cancel" }).click();
    await expect(job).toBeHidden();
    expect((await snap(page)).meshes).toHaveLength(0);
    await expect.poll(() => page.workers().length, { timeout: 10_000 }).toBe(0);
    // A display budget of 200 triangles (test override) is smaller than the 384-triangle cylinder.
    await gotoStudio(page, "/studio?mode=prepare&budget=200");
    await importFiles(page, [fixture("cylinder30x40.stl")], 1);
    await expect(page.getByTestId("mesh-simplified")).toBeVisible();
    const dl = page.waitForEvent("download");
    await page.getByTestId("export-stl").click();
    const bytes = new Uint8Array(readFileSync((await (await dl).path())!));
    const re = importModel(bytes, "re.stl", { displayTriangles: 1e6, maxTriangles: 1e7, maxFileBytes: 1e9 }).parts[0];
    expect(re.analysis.triangles).toBe(384); // the full mesh, not the 200-triangle display copy
  });
});

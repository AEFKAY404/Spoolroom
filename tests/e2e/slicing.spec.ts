/**
 * Local slicing end to end (docs/SLICER_ARCHITECTURE.md): the real OrcaWasm engine in the
 * browser, through Studio's UI. Skipped when the engine isn't fetched locally (it is never
 * committed or deployed: docs/SLICER_LICENSING.md).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test, type Page, type Request } from "@playwright/test";
import pg from "pg";
import { addSpool, gotoStudio, openPrintSettings, waitForStudio } from "./helpers";
import { signup } from "./helpers";

const ENGINE = existsSync(join(process.cwd(), "public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm"));
const fixture = (f: string) => join(process.cwd(), "tests/fixtures/models", f);
type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: { id: string; transform: { position: number[] } }[] } } };

async function books(household: string) {
  const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
  await db.connect();
  try {
    const { rows } = await db.query(
      `select (select count(*) from public.print_jobs j join public.households h on h.id = j.household_id where h.name = $1)::int jobs,
              (select count(*) from public.filament_reservations r join public.households h on h.id = r.household_id where h.name = $1)::int res,
              (select count(*) from public.filament_ledger l join public.households h on h.id = l.household_id where h.name = $1)::int ledger`, [household]);
    return rows[0] as { jobs: number; res: number; ledger: number };
  } finally {
    await db.end();
  }
}

async function setup(page: Page, who: string) {
  await signup(page, who);
  await page.goto("/onboarding");
  await page.getByLabel("Household name").fill(`${who} Flat`);
  await page.getByLabel("Your printer").fill("Sovol SV06");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/filament\/new/);
  await addSpool(page, `${who} PLA`, 1000);
}

async function plateWith(page: Page, files: string[]) {
  await gotoStudio(page, "/studio?mode=prepare"); // a document load: Studio is cross-origin isolated
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByTestId("model-file-input").setInputFiles(files.map(fixture));
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(files.length);
  await openPrintSettings(page);
}

async function sliceAndWait(page: Page) {
  await expect(page.getByTestId("slice-plate")).toBeEnabled();
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "preview");
  await expect(page.getByTestId("result-weight")).toHaveText(/\d+\.\d g/, { timeout: 60_000 });
}

test.describe("local slicing", () => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(480_000);

  test("configure, slice, preview, download, compare and register — accounting only on registration", async ({ page }) => {
    await setup(page, "Slicer");
    const requests: Request[] = [];
    page.on("request", (r) => requests.push(r));
    const before = await books("Slicer Flat");

    await plateWith(page, ["cube20-binary.stl"]);
    // Basic settings reflect the spool and the SV06 profile.
    await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
    await expect(page.getByTestId("set-layerHeight-value")).toHaveText("0.20 mm");
    await page.getByTestId("set-infillDensity").fill("15");
    await page.getByTestId("set-infillDensity").press("Enter");
    await sliceAndWait(page);

    // The preview is the generated G-code (OrcaSlicer recognised by Spoolroom's analyzer).
    await expect(page.getByTestId("result-checks-toggle")).toContainText(/All \d+ checks passed/);
    await page.getByTestId("result-details").locator("summary").click();
    await expect(page.getByTestId("result-details")).toContainText(/OrcaSlicer \(OrcaWasm\) 2\.4\.2/);
    // Slicing changed nothing in the books.
    expect(await books("Slicer Flat")).toEqual(before);

    // The profile isn't physically validated: the ordinary download is experimental (with a
    // confirmation; tests/e2e/gcode-export.spec.ts). This plate is exactly the reviewed 20 mm
    // cube with the reviewed settings, so it's also offered as validation print 2 — only after
    // the inspection sheet is acknowledged.
    await expect(page.getByTestId("download-gcode")).toContainText("experimental");
    await expect(page.getByTestId("download-gcode")).toBeEnabled();
    await expect(page.getByTestId("validation-export")).toContainText("Validation print 2");
    await page.getByTestId("validation-review").click();
    await expect(page.getByTestId("validation-sheet")).toContainText("M420 S1");
    await expect(page.getByTestId("validation-sheet")).toContainText("G27");
    await expect(page.getByTestId("download-validation")).toBeDisabled();
    await page.getByTestId("validation-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-validation").click()]);
    expect(dl.suggestedFilename()).toMatch(/^spoolroom-validation-2-calibration-cube_sv06-pla_[0-9a-f]{12}\.gcode$/);
    const gcode = readFileSync((await dl.path())!, "utf8");
    expect(gcode).toMatch(/generated by OrcaSlicer 2\.4\.2/);
    expect(gcode).toMatch(/^G28/m);
    expect(gcode).toMatch(/^M420 S1/m);
    expect(gcode).toMatch(/^; sparse_infill_density = 15%$/m);

    // Change a setting: the result goes out of date; slicing again compares the two.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await openPrintSettings(page);
    await page.getByTestId("set-infillDensity").fill("30");
    await page.getByTestId("set-infillDensity").press("Enter");
    await expect(page.getByTestId("slice-outdated")).toBeVisible();
    await sliceAndWait(page);
    const cmp = page.getByTestId("slice-compare");
    await expect(cmp).toContainText("Infill density 15% → 30%");
    await expect(cmp).toContainText(/Filament\s*[\d.]+ g → [\d.]+ g \(\+\d+%\)/);
    // Not a reviewed validation print: no validation export, but the experimental download is offered.
    await expect(page.getByTestId("validation-export")).toHaveCount(0);
    await expect(page.getByTestId("download-gcode")).toBeEnabled();
    await expect(page.getByTestId("export-status")).toContainText("Experimental");

    // Moving the object outdates the result too; download and registration are then blocked.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await page.evaluate(() => {
      const s = (window as unknown as { __spoolroomPrepare: { getSnapshot(): { meshes: { id: string; transform: { position: number[]; rotationDeg: number[]; scale: number[] } }[] }; setTransforms(m: Map<string, unknown>): void } }).__spoolroomPrepare;
      const m = s.getSnapshot().meshes[0];
      s.setTransforms(new Map([[m.id, { ...m.transform, position: [m.transform.position[0] + 20, m.transform.position[1], m.transform.position[2]] }]]));
    });
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(page.getByTestId("result-outdated")).toBeVisible();
    await expect(page.getByTestId("download-gcode")).toBeDisabled();
    await expect(page.getByTestId("download-blocked")).toContainText("Slice again");
    await page.getByRole("tab", { name: "Prepare" }).click();
    await sliceAndWait(page);

    // Privacy: nothing about the model or the G-code left the browser; the engine came from Spoolroom's own origin.
    const origin = new URL(page.url()).origin;
    for (const r of requests) {
      const body = r.postDataBuffer()?.toString("latin1") ?? "";
      expect(body, `request to ${r.url()}`).not.toMatch(/;TYPE:|G1 X\d|solid |SPOOLROOM/);
      if (/slicer-mt|profiles\.json/.test(r.url())) expect(r.url().startsWith(origin)).toBe(true);
      expect(r.url()).not.toMatch(/github|githubusercontent/);
    }
    expect(await books("Slicer Flat")).toEqual(before);
    // Nothing about the model or G-code was written to browser storage; only settings preferences.
    const stored = await page.evaluate(async () => ({
      keys: Object.keys(localStorage),
      ls: Object.values(localStorage).join("\n"),
      dbs: (await indexedDB.databases?.())?.map((d) => d.name) ?? [],
      caches: await caches.keys(),
    }));
    expect(stored.ls).not.toMatch(/;TYPE:|G1 X|solid|positions/);
    expect(stored.keys.filter((k) => k.startsWith("spoolroom."))).toEqual(expect.arrayContaining(["spoolroom.slicing.v1"]));
    expect(stored.dbs).toEqual([]);
    expect(stored.caches).toEqual([]);

    // Explicit registration is the only thing that touches accounting.
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("register-planned").click();
    await expect(page).toHaveURL(/\/register/);
    await page.getByRole("button", { name: /Add to queue/ }).click();
    await expect(page).toHaveURL(/\/queue/, { timeout: 30_000 });
    const after = await books("Slicer Flat");
    expect(after.jobs).toBe(before.jobs + 1);
    expect(after.res).toBe(before.res + 1);

    // The print remembers its settings (never the model or G-code) and can restore them in Studio.
    const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
    await db.connect();
    const { rows } = await db.query(`select j.id, a.slice_config from public.print_jobs j join public.households h on h.id = j.household_id
      left join public.print_artifacts a on a.id = j.artifact_id where h.name = 'Slicer Flat' order by j.created_at desc limit 1`);
    await db.end();
    expect(rows[0].slice_config.settings.infillDensity).toBe(30);
    expect(JSON.stringify(rows[0].slice_config)).not.toMatch(/positions|G1 X|solid/);
    await page.goto(`/history/${rows[0].id}`);
    await expect(page.getByTestId("print-settings-record")).toContainText("30% crosshatch");
    await page.getByTestId("restore-settings").click();
    await waitForStudio(page, true);
    await openPrintSettings(page);
    await expect(page.getByTestId("settings-restored")).toBeVisible();
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("30");
  });

  test("the engine is downloaded only when slicing: filament, G-code viewing, preparing and settings don't fetch it", async ({ page }) => {
    await setup(page, "Lazy");
    const gets: string[] = [];
    page.on("request", (r) => { if (/\/engines\//.test(r.url()) && r.method() !== "HEAD") gets.push(r.url()); });
    await page.goto("/filament");
    await page.goto("/dashboard");
    await gotoStudio(page, "/studio");
    await page.getByTestId("studio-file-input").setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cube20-pla-020-15infill.gcode.gz")) });
    await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
    await plateWith(page, ["cube20-binary.stl"]);
    await page.getByTestId("set-infillDensity").fill("20");
    await page.getByTestId("set-infillDensity").press("Enter");
    await expect(page.getByTestId("slice-plate")).toBeEnabled();
    expect(gets, "no engine download before Slice").toEqual([]);
    await page.getByTestId("slice-plate").click();
    await expect.poll(() => gets.some((u) => /slicer-mt\.wasm/.test(u)), { timeout: 60_000 }).toBe(true);
    await page.getByTestId("slice-cancel").click().catch(() => {});
  });

  test("validation print 1: loaded with the reviewed model and settings, sliced, reviewed, downloaded", async ({ page }) => {
    await setup(page, "Validator");
    const before = await books("Validator Flat");
    await gotoStudio(page, "/studio?mode=prepare");
    await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
    await openPrintSettings(page);
    await page.getByTestId("set-infillDensity").fill("40"); // a customisation the stage must replace
    await page.getByTestId("set-infillDensity").press("Enter");
    await page.keyboard.press("Escape");
    // Validation prints are offered in the printer popover.
    await page.getByTestId("machine-button").click();
    await expect(page.getByTestId("validation-prints")).toContainText("downloads are experimental");
    await page.getByTestId("validation-load-first-layer").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(1);
    await openPrintSettings(page);
    await expect(page.getByTestId("set-infillDensity")).not.toHaveValue("40");
    await sliceAndWait(page);
    await expect(page.getByTestId("validation-export")).toContainText("Validation print 1");
    await page.getByTestId("validation-review").click();
    await page.getByTestId("validation-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-validation").click()]);
    expect(dl.suggestedFilename()).toMatch(/^spoolroom-validation-1-first-layer_sv06-pla_[0-9a-f]{12}\.gcode$/);
    const gcode = readFileSync((await dl.path())!, "utf8");
    expect(gcode).toMatch(/^M420 S1/m);
    expect(gcode).not.toMatch(/^M50[0-2]\b/m);
    // Changing anything turns it back into an ordinary (experimental) slice.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await openPrintSettings(page);
    await page.getByTestId("set-infillDensity").fill("25");
    await page.getByTestId("set-infillDensity").press("Enter");
    await sliceAndWait(page);
    await expect(page.getByTestId("validation-export")).toHaveCount(0);
    await expect(page.getByTestId("download-gcode")).toContainText("experimental");
    expect(await books("Validator Flat")).toEqual(before);
  });

  test("cancelling a slice creates nothing, and the engine slices again afterwards", async ({ page }) => {
    await setup(page, "Canceller");
    const before = await books("Canceller Flat");
    await plateWith(page, ["cylinder30x40.stl", "tee_overhang.stl", "plate_60x40x3.stl"]);
    await page.getByTestId("quality-fine").click();
    await openPrintSettings(page, "custom");
    await page.getByTestId("set-supportEnabled").click();
    await expect(page.getByTestId("set-supportEnabled")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("set-wallLoops").fill("6");
    await page.getByTestId("set-wallLoops").press("Enter");
    await page.getByTestId("slice-plate").click();
    // Wait until the engine itself is working (past download and start-up), then cancel.
    await expect(page.getByTestId("slice-stage")).not.toHaveText(/Download|Starting|integrity|Checking/, { timeout: 240_000 });
    await page.getByTestId("slice-cancel").click();
    await expect(page.getByTestId("slice-progress")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByTestId("slice-result")).toHaveCount(0);
    await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "prepare");
    expect(await books("Canceller Flat")).toEqual(before);

    await openPrintSettings(page);
    await page.getByTestId("quality-draft").click();
    await sliceAndWait(page);
    expect(await books("Canceller Flat")).toEqual(before);
  });
});

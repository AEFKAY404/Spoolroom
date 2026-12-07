/**
 * G-code export from Studio (src/lib/slicing/export.ts), with the real OrcaWasm engine:
 *  - the Download button is there once a slice succeeds, and blocked (with the reason) while
 *    the slice is out of date;
 *  - an unvalidated profile asks for confirmation, showing the print's facts and the
 *    validation status, and downloads only after the acknowledgement; Cancel downloads nothing;
 *  - the downloaded bytes are exactly the file Preview displays (its worker's SHA-256), with
 *    the slicer's commands and metadata intact, named after the model or plate;
 *  - repeated downloads are identical, local (no request carries G-code) and never touch
 *    accounting: no job, reservation, ledger entry or spool change.
 * Critical safety violations are blocked by the same decision; their checks are unit-tested on
 * engine-format G-code (src/lib/slicing/export.test.ts), as the engine itself can't be made to
 * emit them.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Download, type Page, type Request } from "@playwright/test";
import pg from "pg";
import { addSpool, gotoStudio, openPrintSettings, signup } from "./helpers";

const ENGINE = existsSync(join(process.cwd(), "public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm"));
const model = (f: string) => join(process.cwd(), "tests/fixtures/models", f);
type W = {
  __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } };
  __spoolroomStudio?: { preview(): { sha256: string; bytes: number; fileName: string } | null };
};

async function books(household: string) {
  const db = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
  await db.connect();
  try {
    const { rows } = await db.query(
      `select (select count(*) from public.print_jobs j join public.households h on h.id = j.household_id where h.name = $1)::int jobs,
              (select count(*) from public.filament_reservations r join public.households h on h.id = r.household_id where h.name = $1)::int res,
              (select count(*) from public.filament_ledger l join public.households h on h.id = l.household_id where h.name = $1)::int ledger,
              (select coalesce(sum(s.remaining_mg), 0) from public.filament_spools s join public.households h on h.id = s.household_id where h.name = $1)::bigint remaining`, [household]);
    return rows[0] as { jobs: number; res: number; ledger: number; remaining: string };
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

async function slicePlate(page: Page, files: string[]) {
  await gotoStudio(page, "/studio?mode=prepare");
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
  // One file at a time: objects join the plate in the order their import finishes, and the
  // download is named after the first one.
  for (const [i, f] of files.entries()) {
    await page.getByTestId("model-file-input").setInputFiles(model(f));
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(i + 1);
  }
  await openPrintSettings(page);
  await expect(page.getByTestId("download-gcode")).toHaveCount(0); // nothing to download before slicing
  await page.getByTestId("slice-plate").click();
  await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 240_000 });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });
  await expect(page.getByTestId("result-weight")).toHaveText(/\d+\.\d g/, { timeout: 60_000 });
}

/** Confirms the experimental export and returns the download. */
async function exportExperimental(page: Page): Promise<Download> {
  await page.getByTestId("download-gcode").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
  await page.getByTestId("export-ack").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  await expect(dialog).toBeHidden();
  return dl;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const preview = (page: Page) => page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());

/** X/Y extent of extruding moves (relative E) in a G-code text. */
function extrusionExtent(text: string) {
  let x = 0, y = 0;
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const l of text.split("\n")) {
    if (!/^G[01] /.test(l)) continue;
    const g = (k: string) => { const m = new RegExp(`\\b${k}(-?[\\d.]+)`).exec(l.split(";")[0]); return m ? Number(m[1]) : undefined; };
    x = g("X") ?? x; y = g("Y") ?? y;
    const e = g("E");
    if (e !== undefined && e > 0 && (g("X") !== undefined || g("Y") !== undefined)) {
      lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y);
    }
  }
  return [hi[0] - lo[0], hi[1] - lo[1]];
}

test.describe("G-code export", () => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(480_000);

  test("single model: confirmation with the print's facts, exact bytes, repeated downloads, no accounting, nothing uploaded", async ({ page }) => {
    await setup(page, "Exporter");
    const before = await books("Exporter Flat");
    await slicePlate(page, ["realworld/openscad-bracket-binary.stl"]);
    const requests: Request[] = [];
    page.on("request", (r) => requests.push(r));

    const button = page.getByTestId("download-gcode");
    await expect(button).toBeEnabled();
    await expect(button).toContainText("Download G-code (experimental)");
    await expect(page.getByTestId("export-status")).toContainText("Experimental");
    await expect(page.getByTestId("download-filename")).toContainText("openscad-bracket-binary.gcode");

    // The confirmation shows the facts of this print and that it's unvalidated; Cancel downloads nothing.
    let downloads = 0;
    page.on("download", () => downloads++);
    await button.click();
    const dialog = page.getByTestId("export-dialog");
    await expect(dialog).toContainText("hasn't been physically validated on the Sovol SV06");
    await expect(page.getByTestId("export-printer")).toHaveText("Sovol SV06");
    await expect(page.getByTestId("export-material")).toContainText("PLA · Exporter PLA");
    await expect(page.getByTestId("export-nozzle")).toHaveText(/^\d+ °C first layer, \d+ °C after \(highest in file \d+ °C\)$/);
    await expect(page.getByTestId("export-bed")).toHaveText(/^\d+ °C first layer, \d+ °C after/);
    await expect(page.getByTestId("export-time")).toHaveText(/\d+ min/);
    await expect(page.getByTestId("export-filament")).toHaveText(/^\d+\.\d g · \d+\.\d\d m$/);
    await expect(page.getByTestId("export-layers")).toHaveText(/^1\d\d$/); // 30 mm at 0.2 mm
    await expect(page.getByTestId("export-size")).toHaveText("60.0 × 30.0 × 30.0 mm");
    await expect(page.getByTestId("export-validation")).toHaveText("Not physically validated on the Sovol SV06 with PLA");
    await expect(page.getByTestId("export-warnings")).toBeVisible();
    await expect(page.getByTestId("export-confirm")).toBeDisabled();
    await page.getByTestId("export-cancel").click();
    await expect(dialog).toBeHidden();
    expect(downloads).toBe(0);

    // Download: exactly the bytes Preview displays, all commands and metadata intact.
    const shown = (await preview(page))!;
    const dl = await exportExperimental(page);
    expect(dl.suggestedFilename()).toBe("openscad-bracket-binary.gcode");
    const bytes = readFileSync((await dl.path())!);
    expect(bytes.length).toBe(shown.bytes);
    expect(sha(bytes)).toBe(shown.sha256);
    const text = bytes.toString("utf8");
    expect(text).toMatch(/^; HEADER_BLOCK_START/);
    expect(text).toMatch(/generated by OrcaSlicer 2\.4\.2/);
    expect(text).toMatch(/^G28/m);
    expect(text).toContain("; EXECUTABLE_BLOCK_END");
    expect(text).toMatch(/; CONFIG_BLOCK_END\s*$/);
    expect(text).toMatch(/^; sparse_infill_density = /m);
    await expect(page.getByTestId("download-saved")).toContainText("Nothing was reserved or recorded");

    // Repeated downloads: identical, and still nothing in the books.
    for (let i = 0; i < 2; i++) {
      const again = await exportExperimental(page);
      expect(sha(readFileSync((await again.path())!))).toBe(shown.sha256);
    }
    await expect(page.getByTestId("download-saved")).toContainText("(3×)");
    expect(await books("Exporter Flat")).toEqual(before);

    // Local only: no request during the exports, and none carries G-code.
    for (const r of requests) {
      const body = r.postDataBuffer()?.toString("latin1") ?? "";
      expect(body, r.url()).not.toMatch(/;TYPE:|G1 X\d|EXECUTABLE_BLOCK/);
    }
    expect(requests.filter((r) => r.method() !== "GET")).toEqual([]);
    const stored = await page.evaluate(async () => ({ ls: Object.values(localStorage).join("\n"), dbs: (await indexedDB.databases?.())?.length ?? 0, caches: (await caches.keys()).length }));
    expect(stored.ls).not.toMatch(/;TYPE:|G1 X/);
    expect(stored).toMatchObject({ dbs: 0, caches: 0 });

    // Registration is still a separate, explicit action.
    await expect(page.getByTestId("register-planned")).toBeEnabled();
  });

  test("multi-object plate: one file with both objects, named after the plate; out-of-date slices are blocked with the reason", async ({ page }) => {
    await setup(page, "Plater");
    const before = await books("Plater Flat");
    await slicePlate(page, ["cube20-binary.stl", "cylinder30x40.stl"]);
    await expect(page.getByTestId("download-filename")).toContainText("cube20-binary and 1 more.gcode");
    await page.getByTestId("download-gcode").click();
    await expect(page.getByTestId("export-size")).toContainText("(2 objects)");
    await page.getByTestId("export-cancel").click();
    const shown = (await preview(page))!;
    const dl = await exportExperimental(page);
    expect(dl.suggestedFilename()).toBe("cube20-binary and 1 more.gcode");
    const bytes = readFileSync((await dl.path())!);
    expect(sha(bytes)).toBe(shown.sha256);
    // Both objects are printed: the extruded area spans more than the larger one alone (30 mm).
    const [w, d] = extrusionExtent(bytes.toString("utf8"));
    expect(Math.max(w, d)).toBeGreaterThan(50);

    // Moving an object outdates the slice: the download is blocked, saying what to do.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await page.evaluate(() => {
      const s = (window as unknown as { __spoolroomPrepare: { getSnapshot(): { meshes: { id: string; transform: { position: number[] } }[] }; setTransforms(m: Map<string, unknown>): void } }).__spoolroomPrepare;
      const m = s.getSnapshot().meshes[0];
      s.setTransforms(new Map([[m.id, { ...m.transform, position: [m.transform.position[0] + 10, m.transform.position[1], m.transform.position[2]] }]]));
    });
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(page.getByTestId("download-gcode")).toBeDisabled();
    await expect(page.getByTestId("download-blocked")).toContainText("Slice again");
    expect(await books("Plater Flat")).toEqual(before);
  });
});

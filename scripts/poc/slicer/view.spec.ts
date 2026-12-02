/**
 * Slicer PoC: loads each engine's experimental G-code into the existing Studio viewer (Preview),
 * records what the viewer reports, saves a screenshot, and checks that nothing was written.
 * POC_GCODE_DIR holds kiri.gcode / cura.gcode / orca.gcode; POC_SHOTS is where screenshots go.
 */
import { readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { createHousehold, signup } from "../../../tests/e2e/helpers";

const DIR = process.env.POC_GCODE_DIR ?? join(tmpdir(), "spoolroom-poc-slicers", "out");
const SHOTS = process.env.POC_SHOTS ?? DIR;
type W = { __spoolroomStudio?: { engine: { stats(): { extrudeSegments: number; travelSegments: number; layers?: number } } } };

test("experimental engine output opens in the Studio viewer without touching accounting", async ({ page }) => {
  await signup(page, "SlicerPoc");
  await createHousehold(page, "SlicerPoc Flat");
  const results: Record<string, unknown> = {};
  for (const engine of ["kiri", "cura", "orca"]) {
    const file = join(DIR, `${engine}.gcode`);
    if (!existsSync(file)) continue;
    await page.goto("/studio");
    await expect(page.getByText("Open a G-code file", { exact: true })).toBeVisible();
    await page.getByTestId("studio-file-input").setInputFiles({ name: `${engine}-cube20.gcode`, mimeType: "text/plain", buffer: readFileSync(file) });
    await expect(page.getByTestId("register-print")).toBeEnabled({ timeout: 60_000 });
    await page.waitForTimeout(500);
    results[engine] = await page.evaluate(() => (window as unknown as W).__spoolroomStudio?.engine.stats());
    await page.screenshot({ path: join(SHOTS, `studio-${engine}.png`) });
  }
  console.log("VIEWER", JSON.stringify(results));
  const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
  await c.connect();
  const { rows } = await c.query(
    `select (select count(*) from public.print_jobs j where j.household_id = h.id)::int as jobs,
            (select count(*) from public.filament_ledger l where l.household_id = h.id)::int as ledger
       from public.households h where h.name = 'SlicerPoc Flat' order by h.created_at desc limit 1`);
  await c.end();
  expect(rows[0]).toEqual({ jobs: 0, ledger: 0 });
});

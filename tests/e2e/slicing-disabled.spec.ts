/**
 * Engine-free builds (v1.2.0 production; E2E_EXPECT_SLICING=off with SPOOLROOM_SLICING=off and no
 * public/engines): Studio's preparation and preview work, slicing is plainly unavailable, and the
 * slicing engine is not distributed in any form — no files, no probes, no workers, no caches.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { addSpool, gotoStudio, openPrintSettings, signup } from "./helpers";

test.skip(process.env.E2E_EXPECT_SLICING !== "off", "runs against engine-free builds only");

type W = { __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } } };

test("engine-free build: Prepare and Preview work, slicing is unavailable, no engine is served or requested", async ({ page, request }) => {
  // Direct asset URLs: nothing to download.
  for (const f of [ORCAWASM.artifacts.wasm.file, ORCAWASM.artifacts.js.file, ORCAWASM.profiles.file]) {
    expect((await request.get(`${ORCAWASM.basePath}/${f}`)).status(), f).toBe(404);
  }

  const engineRequests: string[] = [];
  page.on("request", (r) => { if (/\/engines\//.test(r.url())) engineRequests.push(`${r.method()} ${r.url()}`); });
  await signup(page, "Engineless");
  await page.goto("/onboarding");
  await page.getByLabel("Household name").fill("Engineless Flat");
  await page.getByLabel("Your printer").fill("Sovol SV06");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/filament\/new/);
  await addSpool(page, "Engineless PLA", 1000);

  // Preview of an existing G-code file is fully available.
  await gotoStudio(page, "/studio");
  await page.getByTestId("studio-file-input").setInputFiles({ name: "cube.gcode", mimeType: "text/plain", buffer: gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/cube20-pla-020-15infill.gcode.gz")) });
  await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 60_000 });

  // Prepare: import, transform, print settings — all available.
  await gotoStudio(page, "/studio?mode=prepare");
  await page.getByTestId("model-file-input").setInputFiles("tests/fixtures/models/cube20-binary.stl");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare?.getSnapshot().meshes.length ?? 0), { timeout: 60_000 }).toBe(1);
  await openPrintSettings(page);
  await expect(page.getByTestId("print-settings")).toContainText("Sovol SV06");
  await page.getByTestId("set-infillDensity").fill("20");
  await page.getByTestId("set-infillDensity").press("Enter");
  await expect(page.getByTestId("set-infillDensity")).toHaveValue("20");

  // Slicing: clearly unavailable, one concise message, nothing pretending otherwise.
  await expect(page.getByTestId("slice-readiness")).toContainText("Local slicing is coming soon.");
  await expect(page.getByTestId("slice-plate")).toBeDisabled();
  await expect(page.getByTestId("validation-prints")).toHaveCount(0);
  await expect(page.getByText("Prepare the slicing engine now")).toHaveCount(0);
  await expect(page.getByTestId("print-settings")).not.toContainText("Experimental");
  await expect(page.getByTestId("studio")).not.toContainText("Experimental");

  // No engine traffic of any kind, no service worker, no caches.
  expect(engineRequests).toEqual([]);
  const env = await page.evaluate(async () => ({
    sw: (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0,
    caches: await caches.keys(),
  }));
  expect(env).toEqual({ sw: 0, caches: [] });

  // The open-source page doesn't present an engine this deployment doesn't serve.
  await page.goto("/open-source");
  await expect(page.getByTestId("open-source")).toContainText("AGPL-3.0-or-later");
  await expect(page.getByTestId("open-source-engine")).toHaveCount(0);
  expect((await request.get("/licenses/LICENSE.txt")).status()).toBe(200);
  expect((await request.get("/licenses/THIRD_PARTY_NOTICES.md")).status()).toBe(200);
});

/**
 * AGPL-3.0: every user of a deployment can reach its source and the slicing engine's
 * corresponding source — without signing in, from the sign-in screen and from Settings.
 */
import { expect, test } from "@playwright/test";
import release from "../../release/engine-release.json";
import { login } from "./helpers";

test("the source, licences and engine corresponding source are reachable by anyone", async ({ page, request }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Open source" }).click();
  await expect(page).toHaveURL(/\/open-source$/);
  const os = page.getByTestId("open-source");
  await expect(os).toContainText("AGPL-3.0-or-later");
  // The public repository at this version's tag — never the private development repository.
  await expect(os.getByRole("link", { name: /Spoolroom @ v\d+\.\d+\.\d+/ })).toHaveAttribute("href", /^https:\/\/github\.com\/AEFKAY404\/Spoolroom\/tree\/v\d+\.\d+\.\d+$/);
  const hrefs = await page.locator("a[href^='https://github.com/']").evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href));
  const allowed = [release.sourceRepository, "https://github.com/Hiosdra/OrcaWasm", "https://github.com/SoftFever/OrcaSlicer"].map((u) => u.toLowerCase());
  expect(hrefs.filter((h) => !allowed.some((u) => h.toLowerCase().startsWith(u)))).toEqual([]);
  const engine = page.getByTestId("open-source-engine");
  await expect(engine).toContainText("wasm-v2.4.2-patch29-multithreaded");
  await expect(engine.getByRole("link", { name: /Complete source of this exact engine build/ })).toHaveAttribute("href", /\/releases\/tag\/engine-orcawasm-2\.4\.2-patch29-source$/);
  await expect(engine).toContainText("34614074e543bf51ca923606279673efaf8b628f80b513b96cb51c923ed574b0");

  const lic = await request.get("/licenses/THIRD-PARTY-LICENSES.txt");
  expect(lic.status()).toBe(200);
  const text = await lic.text();
  expect(text).toContain("react@");
  expect(text).toContain("three@");
  expect(text).toMatch(/Permission is hereby granted/);
  // The engine's component licence texts are served with it.
  const idx = await request.get("/licenses/engine/README.txt");
  expect(idx.status()).toBe(200);
  expect(await idx.text()).toContain("This software is based in part on the work of the Independent JPEG Group.");
  for (const f of ["orcaslicer-LICENSE.txt", "gmp-COPYING.LESSERv3.txt", "eigen-COPYING.MPL2.txt", "musl-COPYRIGHT.txt"]) expect((await request.get(`/licenses/engine/${f}`)).status(), f).toBe(200);

  await login(page, "cleo@spoolroom.test");
  await page.goto("/settings");
  const panel = page.getByTestId("settings-open-source");
  await expect(panel).toContainText("AGPL-3.0-or-later");
  await expect(panel.getByRole("link", { name: "Engine source" })).toHaveAttribute("href", /engine-orcawasm-2\.4\.2-patch29-source/);
  await expect(panel.getByRole("link", { name: "Source code" })).toHaveAttribute("href", /^https:\/\/github\.com\/AEFKAY404\/Spoolroom\/tree\/v\d+\.\d+\.\d+$/);
});

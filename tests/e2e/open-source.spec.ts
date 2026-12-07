/**
 * AGPL-3.0: every user of a deployment can reach its licence, notices and dependency licence
 * texts without signing in. Source links appear only once the source repository is public, and
 * the engine section only when the deployment serves the engine (no dead or misleading links).
 */
import { ORCAWASM } from "../../src/lib/slicing/engines/orcawasm/manifest";
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import release from "../../release/engine-release.json";
import { login } from "./helpers";

const ENGINE = process.env.E2E_EXPECT_SLICING !== "off" && existsSync("public/engines/orcawasm/2.4.2-patch29-sr1/slicer-mt.wasm");
const ALLOWED_GITHUB = [release.sourceRepository, "https://github.com/Hiosdra/OrcaWasm", "https://github.com/SoftFever/OrcaSlicer"].map((u) => u.toLowerCase());

test("licences and notices are reachable by anyone; source and engine links only when they exist", async ({ page, request }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Open source" }).click();
  await expect(page).toHaveURL(/\/open-source$/);
  const os = page.getByTestId("open-source");
  await expect(os).toContainText("AGPL-3.0-or-later");

  const hrefs = await page.locator("a[href^='https://github.com/']").evaluateAll((as) => as.map((x) => (x as HTMLAnchorElement).href));
  expect(hrefs.filter((h) => !ALLOWED_GITHUB.some((u) => h.toLowerCase().startsWith(u)))).toEqual([]);
  if (release.applicationSourcePublished) {
    await expect(os.getByRole("link", { name: /Spoolroom @ v\d+\.\d+\.\d+/ })).toHaveAttribute("href", /^https:\/\/github\.com\/AEFKAY404\/Spoolroom\/tree\/v\d+\.\d+\.\d+$/);
  } else {
    // No link to the unpublished repository. (Where the engine is served, its corresponding-source
    // release is the one exception — the engine activation gate requires it to be published.)
    const toRepo = hrefs.filter((h) => h.toLowerCase().startsWith(release.sourceRepository.toLowerCase()));
    expect(toRepo.filter((h) => !(ENGINE && h === release.engineSourceRelease))).toEqual([]);
  }

  // Served by the deployment itself.
  for (const [path, needle] of [["/licenses/LICENSE.txt", "GNU AFFERO GENERAL PUBLIC LICENSE"], ["/licenses/THIRD_PARTY_NOTICES.md", "Third-party notices"], ["/licenses/THIRD-PARTY-LICENSES.txt", "Permission is hereby granted"]] as const) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    expect(await r.text(), path).toContain(needle);
  }
  const lic = await (await request.get("/licenses/THIRD-PARTY-LICENSES.txt")).text();
  expect(lic).toContain("react@");
  expect(lic).toContain("three@");

  const engine = page.getByTestId("open-source-engine");
  if (ENGINE) {
    await expect(engine).toContainText("wasm-v2.4.2-patch29-multithreaded");
    await expect(engine.getByRole("link", { name: "Source archive" })).toHaveAttribute("href", /\/releases\/tag\/engine-orcawasm-2\.4\.2-patch29-source$/);
    // Spoolroom's patches and build script: at this version's tag, never a moving branch.
    await expect(engine.getByRole("link", { name: /Spoolroom's patches/ })).toHaveAttribute("href", /\/tree\/v\d+\.\d+\.\d+\/engine$/);
    await expect(engine.getByRole("link", { name: "build script" })).toHaveAttribute("href", /\/blob\/v\d+\.\d+\.\d+\/scripts\/slicer\/build-engine\.sh$/);
    await expect(engine.getByRole("link", { name: "OrcaWasm" })).toHaveAttribute("href", /Hiosdra\/OrcaWasm\/tree\/wasm-v2\.4\.2-patch29-multithreaded$/);
    await expect(engine).toContainText(ORCAWASM.artifacts.wasm.sha256);
    await expect(engine).toContainText(ORCAWASM.artifacts.js.sha256);
    const idx = await request.get("/licenses/engine/README.txt");
    expect(idx.status()).toBe(200);
    expect(await idx.text()).toContain("This software is based in part on the work of the Independent JPEG Group.");
    for (const f of ["orcaslicer-LICENSE.txt", "gmp-COPYING.LESSERv3.txt", "eigen-COPYING.MPL2.txt", "musl-COPYRIGHT.txt", "libnoise-NOTICE.txt", "libnoise-LGPL-2.1.txt"]) {
      expect((await request.get(`/licenses/engine/${f}`)).status(), f).toBe(200);
    }
  } else {
    await expect(engine).toHaveCount(0);
  }

  await login(page, "cleo@spoolroom.test");
  await page.goto("/settings");
  const panel = page.getByTestId("settings-open-source");
  await expect(panel).toContainText("AGPL-3.0-or-later");
  await expect(panel.getByRole("link", { name: "Licences & notices" })).toHaveAttribute("href", "/open-source");
  await expect(panel.getByRole("link", { name: "Source code" })).toHaveCount(release.applicationSourcePublished ? 1 : 0);
  await expect(panel.getByRole("link", { name: "Engine source" })).toHaveCount(ENGINE ? 1 : 0);
});

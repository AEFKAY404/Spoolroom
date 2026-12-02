import { defineConfig, devices } from "@playwright/test";

/** Slicer PoC only (docs/SLICER_ENGINE_EVALUATION.md): opens engine output in the existing Studio viewer. */
export default defineConfig({
  testDir: ".",
  testMatch: /view\.spec\.ts/,
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "off" },
  webServer: { command: "npm run dev", url: "http://localhost:3000/login", reuseExistingServer: true, timeout: 120_000, cwd: "../../.." },
});

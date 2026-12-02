import { defineConfig, devices } from "@playwright/test";

/**
 * Hosted verification against a deployed Spoolroom (see tests/hosted/production.spec.ts).
 * Never starts a local server.
 */
export default defineConfig({
  testDir: "tests/hosted",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.HOSTED_BASE_URL, trace: "off", ...devices["Desktop Chrome"] },
});

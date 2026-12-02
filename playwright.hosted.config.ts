import { defineConfig, devices } from "@playwright/test";

// Where outbound HTTPS must go through an egress proxy (CI containers), route Playwright's
// own API client (the `request` fixture) and the browser through it; Node's client ignores
// HTTPS_PROXY otherwise and fails DNS. No-op when no proxy is configured.
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy;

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
  use: { baseURL: process.env.HOSTED_BASE_URL, trace: "off", ...devices["Desktop Chrome"], ...(PROXY ? { proxy: { server: PROXY } } : {}) },
});

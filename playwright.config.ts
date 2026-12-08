import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a real local Supabase stack (`npx supabase start`,
 * seeded with `npx supabase db reset`) and the Next.js app.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /(mobile|tablet)\.spec\.ts/ },
    // v2.9: a tablet (iPad Pro 11, landscape, touch) emulated in Chromium, the browser available here.
    { name: "tablet", use: { ...devices["iPad Pro 11 landscape"], browserName: "chromium" }, testMatch: /tablet\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "npm run dev", url: "http://localhost:3000/login", reuseExistingServer: true, timeout: 120_000 },
});

import { randomUUID } from "node:crypto";
import { type Page, expect } from "@playwright/test";

export const SEED_PASSWORD = "spoolroom-dev";

export async function login(page: Page, email: string, password = SEED_PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export const TEST_PASSWORD = "correct-horse-battery";

export function uniqueEmail(name: string) {
  return `${name.toLowerCase().replace(/\W/g, "")}.${randomUUID().slice(0, 8)}@e2e.test`;
}

/** Fills and submits the registration form (no email confirmation: signed in at once). */
export async function fillSignup(page: Page, name: string, email: string, password = TEST_PASSWORD, confirm = password) {
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(confirm);
  await page.getByRole("button", { name: "Create account" }).click();
}

export async function signup(page: Page, name: string, next?: string) {
  const email = uniqueEmail(name);
  await page.goto(`/signup${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await fillSignup(page, name, email);
  await expect(page).not.toHaveURL(/\/signup/);
  return email;
}

export async function createHousehold(page: Page, name: string) {
  await page.goto("/onboarding");
  await page.getByLabel("Household name").fill(name);
  await page.getByLabel("Your printer").fill("Test printer");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page).toHaveURL(/\/filament\/new/);
}

export async function addSpool(page: Page, name: string, grams = 1000) {
  await page.goto("/filament/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Net filament").fill(String(grams));
  await page.getByRole("button", { name: "Add spool" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/**
 * Opens Studio and waits until it has hydrated. Studio is loaded as its own document
 * (cross-origin isolated), so the server-rendered page is visible slightly before its
 * handlers are attached; tests must not act in that window.
 */
export async function gotoStudio(page: Page, url = "/studio") {
  await page.goto(url);
  await waitForStudio(page, url.includes("mode=prepare"));
}
export async function waitForStudio(page: Page, prepare = false) {
  await page.waitForFunction((p) => {
    const w = window as unknown as { __spoolroomStudio?: unknown; __spoolroomPrepare?: unknown };
    return !!w.__spoolroomStudio && (!p || !!w.__spoolroomPrepare);
  }, prepare, { timeout: 60_000 });
}

/**
 * Opens the print-settings panel from the toolbar capsule (desktop layout) in the given view.
 * Settings are edited there since v1.4.1; the inspector holds plate, printer and slicing status.
 */
export async function openPrintSettings(page: Page, view: "recommended" | "custom" = "recommended") {
  const panel = page.getByTestId("print-settings");
  if (!(await panel.isVisible())) await page.getByTestId("settings-toggle").click();
  await expect(panel).toBeVisible();
  if ((await panel.getAttribute("data-view")) !== view) {
    await page.getByTestId("settings-mode").getByRole("radio", { name: view === "custom" ? "Custom" : "Recommended" }).click();
    await expect(panel).toHaveAttribute("data-view", view);
  }
}

/** Desktop layer rail: choose the layers shown by number (null leaves that end as it is). */
export async function showLayers(page: Page, from: number | null, to: number | null) {
  if (!(await page.getByTestId("layer-precise").isVisible())) await page.getByTestId("layer-readout").click();
  for (const [id, v] of [["layer-from", from], ["layer-to", to]] as const) {
    if (v === null) continue;
    await page.getByTestId(id).fill(String(v));
    await page.getByTestId(id).press("Enter");
  }
}

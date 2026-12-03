import { expect, test } from "@playwright/test";
import { addSpool, createHousehold, signup } from "./helpers";

test("sign up, create a household, add a spool and see the whole quota", async ({ page }) => {
  await signup(page, "Robin");
  await expect(page).toHaveURL(/\/onboarding/);
  await createHousehold(page, "E2E Flat");
  await addSpool(page, "E2E Black PLA", 1000);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: /Robin\./ })).toBeVisible();
  await expect(page.getByText("Available to you")).toBeVisible();
  await expect(page.locator("p.num").first()).toContainText("1,000");
});

test("an invited member joins and the spool is re-shared equally", async ({ page, browser }) => {
  await signup(page, "Owner");
  await createHousehold(page, "Invite Flat");
  await addSpool(page, "Shared PETG", 1000);

  await page.goto("/household");
  await page.getByRole("button", { name: "Invite someone" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByTestId("invite-link").textContent();
  // The token travels in the URL fragment, so it never reaches server logs.
  expect(link).toMatch(/\/join#[A-Za-z0-9_-]{20,}$/);

  const ctx2 = await browser.newContext();
  const guest = await ctx2.newPage();
  await guest.goto(link!);
  await guest.getByRole("link", { name: "Create an account" }).click();
  await signup(guest, "Guest", "/join");
  await expect(guest).toHaveURL(/\/join$/);
  await guest.getByRole("button", { name: /Join Invite Flat/ }).click();
  await expect(guest).toHaveURL(/\/dashboard$/);
  await expect(guest.getByText("Available to you")).toBeVisible();
  await expect(guest.locator("p.num").first()).toContainText("500");

  // The owner now sees 500 g too.
  await page.goto("/dashboard");
  await expect(page.locator("p.num").first()).toContainText("500");
  await ctx2.close();
});

test("members of another household cannot open its spools or files", async ({ page, browser }) => {
  await signup(page, "Alice");
  await createHousehold(page, "Private Flat");
  await addSpool(page, "Secret Silk", 750);
  const spoolUrl = page.url();

  const ctx2 = await browser.newContext();
  const other = await ctx2.newPage();
  await signup(other, "Mallory");
  await createHousehold(other, "Other Flat");
  // RLS hides the row, so the page is a real HTTP 404.
  const res = await other.goto(spoolUrl);
  expect(res?.status()).toBe(404);
  await expect(other.getByText("isn't on any spool")).toBeVisible();
  await expect(other.getByText("Secret Silk")).toHaveCount(0);
  const api = await other.request.get(`/api/files/00000000-0000-0000-0000-000000000000`);
  expect(api.status()).toBe(404);
  // Avatars are private too.
  const avatar = await other.request.get(`/api/avatars/00000000-0000-0000-0000-000000000000`);
  expect(avatar.status()).toBe(404);
  await ctx2.close();
});

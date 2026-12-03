import { expect, test } from "@playwright/test";
import { addSpool, createHousehold, signup } from "./helpers";

test("keep-gifts redistribution: a gift survives a new flatmate joining", async ({ page, browser }) => {
  test.setTimeout(240_000); // three accounts sign up
  await signup(page, "Ana");
  await createHousehold(page, "Gift Flat");
  await addSpool(page, "Gift PLA", 1000);
  const spoolUrl = page.url();

  // Admin switches the spool to "Keep gifts".
  await page.getByRole("radio", { name: /Keep gifts/ }).click();
  await expect(page.getByText("Gifts between members will be kept")).toBeVisible();

  // Invite Bea.
  const invite = async () => {
    await page.goto("/household");
    await page.getByRole("button", { name: "Invite someone" }).click();
    await page.getByRole("button", { name: "Create link" }).click();
    return (await page.getByTestId("invite-link").textContent())!;
  };
  const join = async (name: string, link: string) => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(link);
    await expect(p.getByRole("link", { name: "Create an account" })).toBeVisible(); // token saved for after sign-up
    await signup(p, name, "/join");
    await p.getByRole("button", { name: /Join Gift Flat/ }).click();
    await expect(p.getByText("Available to you")).toBeVisible();
    return { ctx, p };
  };
  const bea = await join("Bea", await invite());
  await expect(bea.p.locator("p.num").first()).toContainText("500");

  // Bea gives Ana 100 g.
  await bea.p.goto(spoolUrl);
  await bea.p.getByRole("button", { name: "Give filament" }).click();
  await bea.p.getByLabel("Amount").fill("100");
  await bea.p.getByRole("button", { name: /^Give 100 g/ }).click();
  await expect(bea.p.getByRole("dialog")).toBeHidden();

  // Cleo joins: base share 333.3 g, Ana +100, Bea −100.
  const cleo = await join("Cleo", await invite());
  await expect(cleo.p.locator("p.num").first()).toContainText("333.3");
  await page.goto("/dashboard");
  await expect(page.locator("p.num").first()).toContainText("433.3");
  await bea.p.goto("/dashboard");
  await expect(bea.p.locator("p.num").first()).toContainText("233.3");
  await bea.ctx.close();
  await cleo.ctx.close();
});

test("household defaults pre-fill new spools", async ({ page }) => {
  await signup(page, "Dee");
  await createHousehold(page, "Defaults Flat");
  await page.goto("/household");
  await page.getByRole("radio", { name: "By percentage" }).click();
  await page.getByLabel("Dee percent").fill("60");
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect(page.getByText("New spools will use these settings")).toBeVisible();

  await page.goto("/filament/new");
  await expect(page.getByText(/household percentages: Dee 60%/)).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Defaulted PLA");
  await page.getByLabel("Net filament").fill("1000");
  await page.getByRole("button", { name: "Add spool" }).click();
  await expect(page.getByRole("heading", { name: "Defaulted PLA" })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.locator("p.num").first()).toContainText("600");
});

test("help, no email-based password reset, and private avatars", async ({ page }) => {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(page.getByText("Spoolroom doesn't send emails, so there's no reset link")).toBeVisible();
  await expect(page.getByRole("button", { name: /reset link/i })).toHaveCount(0);
  // The email reset pages are gone: the old URL is just a gated app path now.
  await page.goto("/reset-password");
  await expect(page).toHaveURL(/\/login/);

  await signup(page, "Eve");
  await createHousehold(page, "Avatar Flat");
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "How it works" }).first().click();
  await expect(page.getByRole("heading", { name: "How Spoolroom works" })).toBeVisible();

  await page.goto("/settings");
  await page.getByLabel("Avatar").setInputFiles("tests/e2e/fixtures/avatar.png");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await page.reload();
  const src = await page.locator('img[src^="/api/avatars/"]').first().getAttribute("src");
  expect(src).toBeTruthy();
  const res = await page.request.get(src!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
  // The public bucket URL no longer works.
  const userPath = src!.split("/api/avatars/")[1].split("?")[0];
  const pub = await page.request.get(`http://127.0.0.1:54321/storage/v1/object/public/avatars/${userPath}/x.png`);
  expect(pub.status()).toBeGreaterThanOrEqual(400);
});

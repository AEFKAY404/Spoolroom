import { expect, test } from "@playwright/test";
import { TEST_PASSWORD, addSpool, createHousehold, fillSignup, login, signup, uniqueEmail } from "./helpers";

test.describe("email + password authentication without email confirmation", () => {
  test("register → signed in immediately → household onboarding; profile created", async ({ page }) => {
    const email = uniqueEmail("Nora");
    await page.goto("/signup");
    await expect(page.getByLabel("Confirm password")).toBeVisible();
    await fillSignup(page, "Nora", email);
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByText("Hi Nora")).toBeVisible();
    await expect(page.getByText(/check your (email|inbox)/i)).toHaveCount(0);
  });

  test("registration validation: mismatched passwords, short password, duplicate email", async ({ page }) => {
    const email = uniqueEmail("Dup");
    await page.goto("/signup");
    await fillSignup(page, "Dup", email, TEST_PASSWORD, "something-else-1");
    await expect(page.getByText("The passwords don't match.")).toBeVisible();
    // What was typed is kept.
    await expect(page.getByLabel("Email")).toHaveValue(email);
    await expect(page.getByLabel("Your name")).toHaveValue("Dup");
    await fillSignup(page, "Dup", email, "short", "short");
    await expect(page.getByText("Use at least 8 characters.")).toBeVisible();

    await fillSignup(page, "Dup", email);
    await expect(page).toHaveURL(/\/onboarding$/);
    await page.context().clearCookies();
    await page.goto("/signup");
    await fillSignup(page, "Dup again", email);
    await expect(page.getByText("There's already an account with this email. Sign in instead.")).toBeVisible();
  });

  test("login, wrong password, session persistence across reloads and tabs, logout", async ({ page, browser }) => {
    const email = await signup(page, "Sam");
    await createHousehold(page, "Session Flat");
    await page.context().clearCookies();

    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That email and password don't match.")).toBeVisible();
    // Unknown accounts get the same answer.
    await page.getByLabel("Email").fill(uniqueEmail("nobody"));
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That email and password don't match.")).toBeVisible();

    await login(page, email, TEST_PASSWORD);
    await expect(page).toHaveURL(/\/dashboard$/);
    // Survives a reload and a new tab in the same browser.
    await page.reload();
    await expect(page.getByRole("heading", { name: /Sam\./ })).toBeVisible();
    const tab = await page.context().newPage();
    await tab.goto("/queue");
    await expect(tab).toHaveURL(/\/queue$/);
    // The session cookie is persistent (not a session-only cookie).
    const auth = (await page.context().cookies()).filter((c) => c.name.includes("auth-token"));
    expect(auth.length).toBeGreaterThan(0);
    expect(auth.every((c) => c.expires > Date.now() / 1000 + 86_400)).toBe(true);
    expect(auth.every((c) => c.sameSite === "Lax")).toBe(true);
    // ...and carries over to a fresh browser context restored from storage.
    const state = await page.context().storageState();
    const ctx2 = await browser.newContext({ storageState: state });
    const p2 = await ctx2.newPage();
    await p2.goto("/dashboard");
    await expect(p2.getByRole("heading", { name: /Sam\./ })).toBeVisible();
    await ctx2.close();

    // Logout ends the session; protected pages send you to login, the cookie is gone.
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/login/);
    expect((await page.context().cookies()).filter((c) => c.name.includes("auth-token"))).toHaveLength(0);
    await page.goto("/queue");
    await expect(page).toHaveURL(/\/login\?next=%2Fqueue/);
  });

  test("change password in Settings: current password required, old one stops working", async ({ page }) => {
    const email = await signup(page, "Pat");
    await createHousehold(page, "Password Flat");
    await page.goto("/settings");
    await page.getByLabel("Current password").fill("wrong-current-pass");
    await page.getByLabel("New password", { exact: true }).fill("a-brand-new-secret");
    await page.getByLabel("Confirm new password").fill("a-brand-new-secret");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Your current password isn't right.")).toBeVisible();
    // Still signed in after a wrong attempt.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Preferences" })).toBeVisible();

    await page.getByLabel("Current password").fill(TEST_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("a-brand-new-secret");
    await page.getByLabel("Confirm new password").fill("a-brand-new-secret-typo");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("The new passwords don't match.")).toBeVisible();

    await page.getByLabel("Current password").fill(TEST_PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("a-brand-new-secret");
    await page.getByLabel("Confirm new password").fill("a-brand-new-secret");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed.")).toBeVisible();

    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That email and password don't match.")).toBeVisible();
    await login(page, email, "a-brand-new-secret");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("invitation → register → signed in → join without email → balance → analyze", async ({ page, browser }) => {
    await signup(page, "Host");
    await createHousehold(page, "Invite Auth Flat");
    await addSpool(page, "Invite PLA", 1000);
    await page.goto("/household");
    await page.getByRole("button", { name: "Invite someone" }).click();
    await page.getByRole("button", { name: "Create link" }).click();
    const link = (await page.getByTestId("invite-link").textContent())!;

    const ctx = await browser.newContext();
    const guest = await ctx.newPage();
    const t0 = Date.now();
    await guest.goto(link);
    await guest.getByRole("link", { name: "Create an account" }).click();
    await expect(guest.getByText("Then you'll join the household straight away.")).toBeVisible();
    await fillSignup(guest, "Flatmate", uniqueEmail("Flatmate"));
    await expect(guest).toHaveURL(/\/join$/);
    await guest.getByRole("button", { name: /Join Invite Auth Flat/ }).click();
    await expect(guest).toHaveURL(/\/dashboard$/);
    await expect(guest.locator("p.num").first()).toContainText("500");
    await guest.getByRole("link", { name: "Analyze G-code" }).first().click();
    await expect(guest.getByText("Drop a .gcode file here")).toBeVisible();
    console.info(`[auth] invitation → registered → joined → ready to analyse in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    // The link was single-use: a second registration with it can't join.
    const ctx2 = await browser.newContext();
    const other = await ctx2.newPage();
    await other.goto(link);
    await other.getByRole("link", { name: "Create an account" }).click();
    await fillSignup(other, "Second", uniqueEmail("Second"));
    await expect(other).toHaveURL(/\/join$/);
    await expect(other.getByText("This invitation can't be used")).toBeVisible();
    await ctx.close();
    await ctx2.close();
  });

  test("public registration grants no household access", async ({ page, browser }) => {
    await signup(page, "Owner2");
    await createHousehold(page, "Closed Flat");
    await addSpool(page, "Closed PLA", 800);
    const spoolUrl = page.url();
    const ctx = await browser.newContext();
    const stranger = await ctx.newPage();
    await signup(stranger, "Stranger");
    await expect(stranger).toHaveURL(/\/onboarding$/);
    // Without a household the app keeps them in onboarding; with one, the spool is a 404.
    await stranger.goto(spoolUrl);
    await expect(stranger).toHaveURL(/\/onboarding|\/filament\//);
    await expect(stranger.getByText("Closed PLA")).toHaveCount(0);
    await createHousehold(stranger, "Stranger Flat");
    const res = await stranger.goto(spoolUrl);
    expect(res?.status()).toBe(404);
    await expect(stranger.getByText("Closed PLA")).toHaveCount(0);
    await ctx.close();
  });
});

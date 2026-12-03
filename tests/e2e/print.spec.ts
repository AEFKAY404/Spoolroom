import { expect, test } from "@playwright/test";
import { addSpool, createHousehold, signup } from "./helpers";

const FIXTURES = "tests/e2e/fixtures";

test("analyze G-code locally, see the estimate, queue it, start and finish it", async ({ page }) => {
  await signup(page, "Maker");
  await createHousehold(page, "Print Flat");
  await addSpool(page, "Print PLA", 1000);

  await page.goto("/register");
  await page.getByTestId("file-input").setInputFiles(`${FIXTURES}/planter-prusaslicer.gcode`);
  await expect(page.getByText("How the estimate is worked out")).toBeVisible();
  await expect(page.getByText("Slicer-reported weight")).toBeVisible();
  await expect(page.getByText("high confidence", { exact: false })).toBeVisible();
  await expect(page.getByText("987.6", { exact: false })).toBeVisible(); // 1000 − 12.4 g
  await page.getByRole("button", { name: /Add to queue/ }).click();
  await expect(page).toHaveURL(/\/queue/);
  await expect(page.getByText(/planter-prusaslicer/).first()).toBeVisible();

  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("printing", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Finished" }).click();
  await page.getByRole("radio", { name: "Weighed it" }).click();
  await page.getByLabel("Measured weight").fill("11.9");
  await page.getByRole("button", { name: "Mark as printed" }).click();
  await expect(page.getByRole("heading", { name: "Queue is clear" })).toBeVisible();

  await page.goto("/history");
  await expect(page.getByText(/planter-prusaslicer/).first()).toBeVisible();
  await expect(page.getByText("measured").first()).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.locator("p.num").first()).toContainText("988.1");
});

test("multi-material files require a manual weight", async ({ page }) => {
  await signup(page, "Mmu");
  await createHousehold(page, "MMU Flat");
  await addSpool(page, "MMU PLA", 1000);
  await page.goto("/register");
  await page.getByTestId("file-input").setInputFiles(`${FIXTURES}/multi-tool.gcode`);
  await expect(page.getByText("needs a manual weight")).toBeVisible();
  await expect(page.getByRole("button", { name: /Add to queue/ })).toBeDisabled();
  await page.getByLabel("Filament weight").fill("30");
  await expect(page.getByRole("button", { name: /Add to queue/ })).toBeEnabled();
});

test("insufficient quota blocks queueing and offers alternatives", async ({ page }) => {
  await signup(page, "Tiny");
  await createHousehold(page, "Tiny Flat");
  await addSpool(page, "Sample spool", 5);
  await page.goto("/register");
  await page.getByTestId("file-input").setInputFiles(`${FIXTURES}/planter-prusaslicer.gcode`);
  await expect(page.getByText(/short on Sample spool/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask someone for filament" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Request an allocation change" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Add to queue/ })).toBeDisabled();
  // Drafts reserve nothing, so they are allowed.
  await page.getByRole("radio", { name: "Save for later" }).click();
  await expect(page.getByRole("button", { name: /Save for later/ })).toBeEnabled();
});

test("rejects non-G-code files before uploading", async ({ page }) => {
  await signup(page, "Stl");
  await createHousehold(page, "STL Flat");
  await page.goto("/register");
  await page.getByTestId("file-input").setInputFiles({ name: "model.stl", mimeType: "model/stl", buffer: Buffer.from("solid x") });
  await expect(page.getByText("not a G-code file")).toBeVisible();
});

test("a real PrusaSlicer export (Sovol SV06 profile) is analysed locally and recorded", async ({ page }) => {
  const { gunzipSync } = await import("node:zlib");
  const { readFileSync } = await import("node:fs");
  const buffer = gunzipSync(readFileSync("tests/fixtures/gcode/real/prusaslicer/tee-pla-supports.gcode.gz"));
  await signup(page, "Realist");
  await createHousehold(page, "Real Flat");
  await addSpool(page, "Real PLA", 1000);
  await page.goto("/register");
  await page.getByTestId("file-input").setInputFiles({ name: "tee-pla-supports.gcode", mimeType: "text/plain", buffer });
  await expect(page.getByText("How the estimate is worked out")).toBeVisible();
  await expect(page.getByText("PrusaSlicer 2.7.2", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("high confidence", { exact: false })).toBeVisible();
  await expect(page.getByText("995", { exact: false }).first()).toBeVisible(); // 1000 − 5.01 g
  await expect(page.getByText("enabled", { exact: true })).toBeVisible(); // supports
});

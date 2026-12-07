/**
 * v1.4.1 print-settings controls (the approved slicer-controls design): the toolbar capsule, the
 * machine popover and the Recommended / Custom panel over one settings object. Everything here
 * drives the real Studio on /slice (guest, local only) and reads real state: the capsule's
 * values, the controls, localStorage, and — where the engine is present — the generated G-code.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { addSpool, gotoStudio, signup } from "./helpers";

const ENGINE = existsSync(join(process.cwd(), "public/engines/orcawasm/2.4.2-patch29-sr1/slicer-mt.wasm"));
const STL = "tests/fixtures/models/realworld/openscad-bracket-binary.stl";
type W = {
  __spoolroomPrepare?: { getSnapshot(): { meshes: unknown[] } };
  __spoolroomStudio?: { preview(): { sha256: string; bytes: number } | null };
};

async function openSlice(page: Page, withModel = true) {
  await page.goto("/slice");
  await page.waitForFunction(() => !!(window as unknown as W).__spoolroomPrepare, null, { timeout: 120_000 });
  if (!withModel) return;
  await page.getByTestId("model-file-input").setInputFiles(STL);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__spoolroomPrepare!.getSnapshot().meshes.length), { timeout: 60_000 }).toBe(1);
}
const panel = (page: Page) => page.getByTestId("print-settings");
async function setNum(page: Page, id: string, v: string) {
  await page.getByTestId(id).fill(v);
  await page.getByTestId(id).press("Enter");
}
async function view(page: Page, v: "Recommended" | "Custom") {
  await page.getByTestId("settings-mode").getByRole("radio", { name: v }).click();
  await expect(panel(page)).toHaveAttribute("data-view", v.toLowerCase());
}

test.describe("print settings: capsule and panel", () => {
  test("the capsule shows the live settings; each item opens its section and focuses its control; Escape and outside clicks close and restore focus", async ({ page }) => {
    await openSlice(page);
    const cap = page.getByTestId("config-control");
    await expect(cap.getByTestId("machine-button")).toContainText("Sovol SV06");
    await expect(cap.getByTestId("machine-button")).toContainText("0.4");
    await expect(cap.getByTestId("machine-material")).toHaveText("PLA");
    await expect(page.getByTestId("summary-quality")).toContainText("Standard");
    await expect(page.getByTestId("summary-quality")).toContainText("0.20");
    await expect(page.getByTestId("summary-strength")).toContainText("15%");
    await expect(page.getByTestId("summary-supports")).toContainText("Off");
    await expect(page.getByTestId("summary-adhesion")).toContainText("Skirt");
    await expect(page.getByTestId("summary-strength")).toHaveAttribute("aria-label", "Infill 15 percent");

    // Infill opens Strength with the infill field focused.
    await page.getByTestId("summary-strength").click();
    await expect(panel(page)).toHaveAttribute("data-view", "recommended");
    await expect(page.getByTestId("set-infillDensity")).toBeFocused();
    // Supports, Adhesion and Quality open their own sections.
    await page.getByTestId("summary-supports").click();
    await expect(page.getByTestId("set-supportEnabled")).toBeFocused();
    await page.getByTestId("summary-adhesion").click();
    await expect(page.getByTestId("adhesion-switch")).toBeFocused();
    await page.getByTestId("summary-quality").click();
    await expect(page.getByTestId("quality-seg").getByRole("radio", { checked: true })).toBeFocused();

    // Escape closes and returns focus to the summary item that opened it.
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId("summary-quality")).toBeFocused();
    // A click outside (the canvas) closes it too; the canvas isn't resized while it's open.
    const before = await page.getByTestId("studio-canvas").boundingBox();
    await page.getByTestId("settings-toggle").click();
    await expect(panel(page)).toBeVisible();
    expect(await page.getByTestId("studio-canvas").boundingBox()).toEqual(before);
    await page.mouse.click(before!.x + 40, before!.y + before!.height - 40);
    await expect(panel(page)).toHaveCount(0);
    // The panel stays inside the window and above everything (nothing covers its controls).
    await page.getByTestId("settings-toggle").click();
    const box = (await panel(page).boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    const top = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="settings-restore"], [data-testid="settings-footer"]')!.getBoundingClientRect();
      return document.elementFromPoint(el.left + 5, el.top + 5)?.closest('[data-testid="print-settings"]') !== null;
    });
    expect(top).toBe(true);
  });

  test("Recommended and Custom edit one settings object: changes survive switching, the view is remembered, the summary follows", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("settings-toggle").click();
    await setNum(page, "set-infillDensity", "35");
    await expect(page.getByTestId("summary-strength")).toContainText("35%");
    await view(page, "Custom");
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("35");
    await expect(page.getByTestId("custom-count")).toHaveText(/^120 engine settings/);
    await setNum(page, "set-wallLoops", "4");
    await page.getByTestId("set-infillPattern").selectOption("gyroid");
    await view(page, "Recommended");
    await expect(page.getByTestId("set-wallLoops-value")).toHaveText("4");
    await expect(page.getByTestId("set-infillPattern")).toHaveValue("gyroid");
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("35");
    await view(page, "Custom");
    await page.reload();
    await openSlice(page, false);
    await page.getByTestId("settings-toggle").click();
    // The last view and the settings come back (this browser only).
    await expect(panel(page)).toHaveAttribute("data-view", "custom");
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("35");
    await expect(page.getByTestId("set-infillPattern")).toHaveValue("gyroid");
    expect(await page.evaluate(() => localStorage.getItem("spoolroom.settings-view.v1"))).toBe("custom");
  });

  test("Modified marks on the field, the section, the summary and the count; reset by keyboard; Reset all and a quality preset announce what they replace, with Undo", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("summary-strength").click();
    await expect(page.getByTestId("modified-count")).toHaveCount(0);
    await setNum(page, "set-infillDensity", "25");
    await expect(page.getByTestId("mod-infillDensity")).toHaveAttribute("data-modified", "true");
    await expect(page.getByTestId("summary-strength")).toHaveAttribute("data-modified", "true");
    await expect(page.locator("#rec-strength").getByTestId("section-reset")).toBeVisible();
    await expect(page.getByTestId("modified-count")).toHaveText("1");
    await expect(page.getByTestId("settings-footer")).toContainText("1 change from Standard");
    // Reset one field without a mouse: Tab to its Modified mark, Enter.
    await page.getByTestId("set-infillDensity").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("mod-infillDensity")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("15");
    await expect(page.getByTestId("modified-count")).toHaveCount(0);
    await expect(page.getByTestId("summary-strength")).toHaveAttribute("data-modified", "false");

    // A quality preset replaces the layer height it sets: said in a toast, undone by Undo.
    await page.getByTestId("set-layerHeight").getByRole("button", { name: "Decrease layer height" }).click();
    await expect(page.getByTestId("set-layerHeight-value")).toHaveText("0.18 mm");
    await expect(page.getByTestId("summary-quality")).toHaveAttribute("data-modified", "true");
    await page.getByTestId("quality-fine").click();
    await expect(page.getByTestId("settings-toast")).toContainText("Fine replaced your layer height");
    await expect(page.getByTestId("summary-quality")).toContainText("Fine");
    await expect(page.getByTestId("set-layerHeight-value")).toHaveText("0.12 mm");
    await page.getByTestId("settings-undo").click();
    await expect(page.getByTestId("summary-quality")).toContainText("Standard");
    await expect(page.getByTestId("set-layerHeight-value")).toHaveText("0.18 mm");
    // The engine request is built from the restored state (the saved settings say so too).
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem("spoolroom.slicing.v1")))!)).toMatchObject({ quality: "standard", overrides: { layerHeight: 0.18 } });

    // Reset all, then Undo brings every change back.
    await setNum(page, "set-infillDensity", "40");
    await page.getByTestId("settings-restore").click();
    await expect(page.getByTestId("settings-toast")).toContainText("Restored the Standard settings");
    await expect(page.getByTestId("modified-count")).toHaveCount(0);
    await page.getByTestId("settings-undo").click();
    await expect(page.getByTestId("modified-count")).toHaveText("2");
    await expect(page.getByTestId("set-infillDensity")).toHaveValue("40");

    // A material replaces its temperatures: announced, undoable.
    await view(page, "Custom");
    await setNum(page, "set-nozzleTemp", "205");
    await page.getByTestId("set-materialType").selectOption("PETG");
    await expect(page.getByTestId("settings-toast")).toContainText("PETG: nozzle 255 °C · bed 80 °C. Replaced your nozzle temperature");
    await expect(page.getByTestId("set-nozzleTemp")).toHaveValue("255");
    await expect(page.getByTestId("machine-material")).toHaveText("PETG");
    await page.getByTestId("settings-undo").click();
    await expect(page.getByTestId("machine-material")).toHaveText("PLA");
    await expect(page.getByTestId("set-nozzleTemp")).toHaveValue("205");
  });

  test("derived wall and shell values follow the engine's rules; supports and adhesion reveal only their own options", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("summary-strength").click();
    // SV06 Standard: 0.42 outer + 2 × 0.45 inner at 0.20 mm (overlapping) ≈ 1.2 mm; 5 / 5 layers.
    await expect(page.getByTestId("wall-thickness")).toContainText("≈ 1.2 mm");
    await expect(page.getByTestId("shell-thickness")).toContainText("≈ 1.00 / 1.04 mm");
    await page.getByTestId("set-wallLoops").getByRole("button", { name: "Increase walls" }).click();
    await expect(page.getByTestId("wall-thickness")).toContainText("≈ 1.6 mm");
    await page.getByTestId("set-topLayers").getByRole("button", { name: "Decrease top layers" }).click();
    await page.getByTestId("set-topLayers").getByRole("button", { name: "Decrease top layers" }).click();
    // 3 top layers at 0.20 mm is 0.60 mm, under the 0.8 mm minimum: the engine prints 4.
    await expect(page.getByTestId("shell-thickness")).toContainText("≈ 0.80 /");
    await expect(page.getByTestId("shell-thickness")).toContainText("top raised to 4 layers by the 0.8 mm minimum");

    // Supports: options appear only when switched on; the summary follows.
    await expect(page.getByTestId("set-supportType")).toBeHidden();
    await page.getByTestId("set-supportEnabled").click();
    await expect(page.getByTestId("set-supportEnabled")).toHaveAttribute("role", "switch");
    await expect(page.getByTestId("set-supportEnabled")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("set-supportType")).toBeVisible();
    await page.getByTestId("set-supportType").getByRole("radio", { name: "Tree" }).click();
    await expect(page.getByTestId("summary-supports")).toContainText("Tree");
    // Adhesion: off is "none"; the switch brings back the last type; each type shows its own parameter.
    await page.getByTestId("adhesion-switch").click();
    await expect(page.getByTestId("summary-adhesion")).toContainText("Off");
    await expect(page.getByTestId("set-skirtLoops")).toBeHidden();
    await page.getByTestId("adhesion-switch").click();
    await expect(page.getByTestId("summary-adhesion")).toContainText("Skirt");
    await page.getByTestId("set-adhesion").getByRole("radio", { name: "Brim" }).click();
    await expect(page.getByTestId("set-brimWidth")).toBeVisible();
    await expect(page.getByTestId("set-skirtLoops")).toHaveCount(0);
    await expect(page.getByTestId("summary-adhesion")).toContainText("Brim");
    // Custom still lists inactive settings, dimmed, with the reason.
    await view(page, "Custom");
    await expect(page.getByTestId("row-skirtLoops")).toContainText("Only used with a skirt.");
    await expect(page.getByTestId("set-skirtLoops")).toBeDisabled();
  });

  test("Custom search, numeric entry (clamp, revert, arrows, Shift), segmented controls by keyboard", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("settings-toggle").click();
    await view(page, "Custom");
    await page.getByTestId("settings-search").fill("retract");
    await expect(page.getByTestId("row-retractionLength")).toBeVisible();
    await expect(page.getByTestId("row-infillDensity")).toHaveCount(0);
    // "Retraction & travel" matches the category name too: all ten of its settings.
    await expect(page.getByTestId("category-advanced")).toContainText("10");
    await expect(page.getByTestId("category-quality")).toBeDisabled();
    // Escape clears the search first; the panel stays open.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-search")).toHaveValue("");
    await expect(panel(page)).toBeVisible();
    await page.getByTestId("settings-search").fill("seam");
    await expect(page.getByTestId("row-seamPosition")).toBeVisible();
    await page.getByTestId("settings-search").fill("zzz-nothing");
    await expect(panel(page)).toContainText("No setting matches");
    await page.getByTestId("settings-search").fill("");

    const f = page.getByTestId("set-infillDensity");
    await setNum(page, "set-infillDensity", "150"); // clamped to the schema's 100 %
    await expect(f).toHaveValue("100");
    await setNum(page, "set-infillDensity", "abc"); // not a number: discarded
    await expect(f).toHaveValue("100");
    await f.fill("42");
    await f.press("Escape"); // reverts the draft, doesn't close the panel
    await expect(f).toHaveValue("100");
    await expect(panel(page)).toBeVisible();
    await f.focus();
    await page.keyboard.press("ArrowDown");
    await expect(f).toHaveValue("99");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(f).toHaveValue("89");
    await setNum(page, "set-layerHeight", "0,16"); // a decimal comma is accepted
    await expect(page.getByTestId("set-layerHeight")).toHaveValue("0.16");
    await expect(page.getByTestId("issue-layerHeight")).toHaveCount(0);
    await setNum(page, "set-layerHeight", "0.3"); // beyond the SV06's 0.25 mm: validation says so under the field
    await expect(page.getByTestId("issue-layerHeight").first()).toBeVisible();

    // Segmented controls are radio groups: arrows move the selection.
    await view(page, "Recommended");
    await page.getByTestId("settings-mode").getByRole("radio", { name: "Recommended" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(panel(page)).toHaveAttribute("data-view", "custom");
    await expect(page.getByTestId("settings-mode").getByRole("radio", { name: "Custom" })).toBeFocused();
  });

  test("machine popover: printer, nozzle and material from the catalog; a printer change keeps other changes, says what changed and can be undone", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("summary-strength").click();
    await setNum(page, "set-infillDensity", "30");
    await page.getByTestId("machine-button").click();
    const pop = page.getByTestId("machine-popover");
    await expect(pop).toBeVisible();
    // The SV06 profile offers six materials; PA and PC are disabled for it.
    await expect(pop.getByTestId("machine-material-PA")).toBeDisabled();
    await expect(pop.getByTestId("machine-material-PETG")).toBeEnabled();
    await expect(pop.getByTestId("machine-nozzle")).toContainText("High-Speed", { timeout: 30_000 });
    await pop.getByTestId("browse-printers").click();
    const sel = page.getByTestId("printer-selector");
    await sel.getByTestId("printer-search").fill("Creality K1");
    await sel.locator('[data-printer="creality-k1-0.4-nozzle"]').click();
    await expect(page.getByTestId("settings-toast")).toContainText("Creality K1: quality comes from its profile");
    await expect(page.getByTestId("machine-button")).toContainText("Creality K1");
    await expect(page.getByTestId("summary-strength")).toContainText("30%"); // kept
    await expect(page.getByTestId("slicing-printer")).toContainText("Klipper", { timeout: 30_000 });
    // Its own five quality presets.
    await page.getByTestId("summary-quality").click();
    await expect(page.getByTestId("quality-seg").getByRole("radio")).toHaveCount(5);
    // Another nozzle of the same model: its qualities and plate.
    await page.getByTestId("machine-button").click();
    await page.getByTestId("machine-nozzle").getByRole("radio", { name: "0.6 mm" }).click();
    await expect(page.getByTestId("settings-toast")).toContainText("quality and line widths come from its profile");
    await expect(page.getByTestId("machine-button")).toContainText("0.6");
    await expect(page.getByTestId("slicing-printer")).toContainText("0.6 mm nozzle", { timeout: 30_000 });
    await expect(page.getByTestId("summary-quality")).toContainText("0.30");
    // Undo returns to the 0.4 nozzle and its settings.
    await page.getByTestId("settings-undo").click();
    await expect(page.getByTestId("machine-button")).toContainText("0.4");
    await expect(page.getByTestId("slicing-printer")).toContainText("0.4 mm nozzle", { timeout: 30_000 });
    await expect(page.getByTestId("summary-quality")).toContainText("0.20");
    await expect(page.getByTestId("summary-strength")).toContainText("30%");
  });
});

test.describe("print settings: layout", () => {
  for (const width of [1470, 1366, 1280, 1180, 1024]) {
    test(`${width} px: one toolbar row, nothing overlapping, no horizontal scroll, the panel inside the window`, async ({ page }) => {
      await page.setViewportSize({ width, height: width >= 1366 ? 880 : 760 });
      await openSlice(page);
      const ids = ["machine-button", "summary-quality", "summary-strength", "summary-supports", "summary-adhesion", "settings-toggle", "slice-plate"];
      const boxes = await Promise.all(ids.map(async (id) => (await page.getByTestId(id).boundingBox())!));
      for (const b of boxes) expect(b.y).toBeLessThan(110); // the toolbar row
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].x, `${ids[i]} after ${ids[i - 1]}`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width - 1);
      expect(boxes.at(-1)!.x + boxes.at(-1)!.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // Labels by width (the design's breakpoints).
      // Labels give way to the room the capsule has (container queries; the design's breakpoints
      // were the starting point): full labels on wide windows, icon + value on laptops, the short
      // printer name at 1024 px. Nothing is ever cut off.
      // The thresholds are the capsule container's (750 px for labels, 590 px for the full printer
      // name), not the window's: how much room the capsule gets depends on the rest of the toolbar.
      const room = await page.getByTestId("config-control").evaluate((e) => {
        let c: HTMLElement | null = e as HTMLElement;
        while (c && !getComputedStyle(c).containerType.includes("inline")) c = c.parentElement;
        return c!.getBoundingClientRect().width;
      });
      if (width >= 1366) expect(room).toBeGreaterThanOrEqual(750);
      if (room >= 750) await expect(page.getByTestId("summary-strength")).toContainText("Infill", { useInnerText: true });
      else await expect(page.getByTestId("summary-strength")).not.toContainText("Infill", { useInnerText: true });
      await expect(page.getByTestId("machine-name")).toHaveText(room >= 590 ? "Sovol SV06" : "SV06", { useInnerText: true });
      for (const id of ["machine-name", "machine-button", "config-control"]) {
        expect(await page.getByTestId(id).evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${id} not cut off`).toBe(true);
      }
      // The inspector starts collapsed below 1280 px so the canvas keeps its width.
      await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveCount(width >= 1280 ? 1 : 0);
      for (const v of ["Recommended", "Custom"] as const) {
        if (!(await panel(page).isVisible())) await page.getByTestId("settings-toggle").click();
        await view(page, v);
        const b = (await panel(page).boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(width);
        expect(b.y + b.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      }
    });
  }

  test("household Studio: the same capsule fits beside the back link and the extra mode; the spool is chosen in the machine popover", async ({ page }) => {
    test.setTimeout(240_000);
    await signup(page, "Toolbar");
    await page.goto("/onboarding");
    await page.getByLabel("Household name").fill("Toolbar Flat");
    await page.getByLabel("Your printer").fill("Sovol SV06");
    await page.getByRole("button", { name: "Create household" }).click();
    await expect(page).toHaveURL(/\/filament\/new/);
    await addSpool(page, "Toolbar PLA", 1000);
    await gotoStudio(page, "/studio?mode=prepare");
    for (const width of [1600, 1470, 1366, 1280, 1180, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(page.getByTestId("machine-button")).toBeVisible();
      for (const id of ["machine-name", "machine-button", "config-control"]) {
        expect(await page.getByTestId(id).evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${width}: ${id} not cut off`).toBe(true);
      }
      const cap = (await page.getByTestId("config-control").boundingBox())!;
      const slice = (await page.getByTestId("slice-plate").boundingBox())!;
      expect(cap.x + cap.width, `${width}: capsule before the actions`).toBeLessThanOrEqual(slice.x);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await expect(page.getByRole("link", { name: "Back to Spoolroom" })).toBeVisible();
    await page.getByTestId("machine-button").click();
    await expect(page.getByTestId("slice-spool")).toHaveValue(/.+/);
    await expect(page.getByTestId("machine-popover")).toContainText("1000.0 g available");
    await expect(page.getByTestId("guest-filament")).toHaveCount(0);
  });

  test("light and dark themes use the tokens (panel surface and accent follow the theme)", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("settings-toggle").click();
    const read = () => page.evaluate(() => {
      const p = document.querySelector('[data-testid="print-settings"]')!;
      const root = getComputedStyle(document.documentElement);
      const probe = document.createElement("div");
      probe.style.background = root.getPropertyValue("--surface");
      document.body.append(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { bg: getComputedStyle(p).backgroundColor, surface };
    });
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      const c = await read();
      expect(c.bg, theme).toBe(c.surface);
    }
  });
});

test.describe("print settings reach the engine", () => {
  test.skip(!ENGINE, "slicing engine not fetched (npm run engine:fetch)");
  test.setTimeout(900_000);

  async function sliceAndDownload(page: Page) {
    await page.getByTestId("slice-plate").click();
    await expect(page.getByTestId("slice-result")).toBeVisible({ timeout: 300_000 });
    await expect(page.getByTestId("studio")).toHaveAttribute("data-phase", "ready", { timeout: 90_000 });
    // The result strip takes the capsule's place.
    await expect(page.getByTestId("result-strip")).toBeVisible();
    const shown = await page.evaluate(() => (window as unknown as W).__spoolroomStudio!.preview());
    await page.getByTestId("download-gcode").click();
    await expect(page.getByTestId("export-confirm")).toBeDisabled(); // the experimental acknowledgement is still required
    await page.getByTestId("export-ack").check();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
    const bytes = readFileSync((await dl.path())!);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(shown!.sha256);
    return bytes.toString("utf8");
  }
  const cfg = (g: string, k: string) => new RegExp(`^; ${k} = (.*)$`, "m").exec(g)?.[1];

  test("SV06: layer height, infill density and pattern, walls, supports, brim and material set in the new controls are in the G-code; a later change blocks the old download", async ({ page }) => {
    await openSlice(page);
    await page.getByTestId("summary-quality").click();
    await page.getByTestId("set-layerHeight").getByRole("button", { name: "Decrease layer height" }).click(); // 0.18
    await setNum(page, "set-infillDensity", "25");
    await page.getByTestId("set-infillPattern").selectOption("gyroid");
    await page.getByTestId("set-wallLoops").getByRole("button", { name: "Increase walls" }).click(); // 4
    await page.getByTestId("set-supportEnabled").click();
    await page.getByTestId("set-supportType").getByRole("radio", { name: "Tree" }).click();
    await page.getByTestId("set-adhesion").getByRole("radio", { name: "Brim" }).click();
    await page.getByTestId("set-brimWidth").getByRole("button", { name: "Increase brim width" }).click(); // 5.5
    await page.keyboard.press("Escape");
    await page.getByTestId("machine-button").click();
    await page.getByTestId("machine-material-PETG").click();
    await page.keyboard.press("Escape");
    const g = await sliceAndDownload(page);
    expect(cfg(g, "layer_height")).toBe("0.18");
    expect(cfg(g, "sparse_infill_density")).toBe("25%");
    expect(cfg(g, "sparse_infill_pattern")).toBe("gyroid");
    expect(cfg(g, "wall_loops")).toBe("4");
    expect(cfg(g, "enable_support")).toBe("1");
    expect(cfg(g, "support_type")).toBe("tree(auto)");
    expect(cfg(g, "brim_type")).toBe("outer_only");
    expect(cfg(g, "brim_width")).toBe("5.5");
    expect(cfg(g, "nozzle_temperature")).toBe("255");
    expect(g).toMatch(/^M420 S1/m); // the SV06's own start G-code
    // Toolpaths are drawn from the real G-code (support present).
    await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "preview");
    // Back in Prepare a change makes the slice outdated; its download is blocked until sliced again.
    await page.getByRole("tab", { name: "Prepare" }).click();
    await page.getByTestId("summary-strength").click();
    await expect(page.getByTestId("studio")).toHaveAttribute("data-mode", "prepare");
    await setNum(page, "set-infillDensity", "30");
    await expect(page.getByTestId("slice-outdated")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(page.getByTestId("download-blocked")).toBeVisible();
    await expect(page.getByTestId("download-gcode")).toBeDisabled();
  });

  for (const p of [
    { id: "creality-k1-0.6-nozzle", search: "Creality K1", flavor: "klipper", area: "0x0,220x0,220x220,0x220" },
    { id: "prusa-mk4-0.4-nozzle", search: "Prusa MK4", flavor: "marlin2", area: null },
  ]) {
    test(`${p.id}: chosen in the machine popover, its own quality preset and changes in the G-code`, async ({ page }) => {
      await openSlice(page);
      await page.getByTestId("machine-button").click();
      await page.getByTestId("browse-printers").click();
      await page.getByTestId("printer-selector").getByTestId("printer-search").fill(p.search);
      await page.locator(`[data-printer="${p.id}"]`).click();
      await expect(page.getByTestId("slicing-printer")).toContainText(p.search, { timeout: 60_000 });
      await page.getByTestId("summary-quality").click();
      // The finest preset of this printer (a segmented control up to five, a list above that):
      // the summary and the G-code follow it.
      let lh: string;
      if (await page.getByTestId("quality-select").count()) {
        const opts = await page.getByTestId("quality-select").locator("option").allInnerTexts();
        await page.getByTestId("quality-select").selectOption({ index: opts.length - 1 });
        lh = /([\d.]+) mm$/.exec(opts.at(-1)!)![1];
      } else {
        const radios = page.getByTestId("quality-seg").getByRole("radio");
        const n = await radios.count();
        await radios.nth(n - 1).click();
        lh = (await radios.nth(n - 1).innerText()).split("\n").pop()!.trim();
      }
      await expect(page.getByTestId("summary-quality")).toContainText(lh);
      await setNum(page, "set-infillDensity", "22");
      await page.keyboard.press("Escape");
      const g = await sliceAndDownload(page);
      expect(Number(cfg(g, "layer_height"))).toBeCloseTo(Number(lh), 3);
      expect(cfg(g, "sparse_infill_density")).toBe("22%");
      expect(cfg(g, "gcode_flavor")).toBe(p.flavor);
      if (p.area) expect(cfg(g, "printable_area")).toBe(p.area);
      expect(g).not.toMatch(/Sovol SV06/);
    });
  }
});

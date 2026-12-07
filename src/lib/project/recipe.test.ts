import { describe, expect, it } from "vitest";
import { ORCA_SETTINGS_SUPPORT } from "@/lib/slicing/engines/orcawasm/mapping";
import { defaultSettings, SV06_SLICING } from "@/lib/slicing/settings/presets";
import { cleanSettings, makeRecipe, parseRecipe, planRecipe, recipeFromFragment, recipeToFragment, RecipeError } from "./recipe";

const recipe = () => makeRecipe({
  name: "Strong PETG brackets", notes: "Five walls.", printer: { name: "Sovol SV06", nozzleMm: 0.4 }, material: "PETG", quality: "standard",
  settings: { wallLoops: 5, infillDensity: 35, infillPattern: "gyroid", density: 9 } as never, app: "2.5.0", engine: { id: "orcawasm", version: "2.4.2" },
});

describe("recipes", () => {
  it("keep only known, well-typed settings — never physical spool values or unknown keys", () => {
    expect(cleanSettings({ wallLoops: 5, infillPattern: "nope", density: 9, filamentDiameter: 2.85, start_gcode: "M502", __proto__: { x: 1 } })).toEqual({ wallLoops: 5 });
    expect(recipe().settings).toEqual({ wallLoops: 5, infillDensity: 35, infillPattern: "gyroid" });
  });

  it("show what changes on the selected printer and validate it there", () => {
    const plan = planRecipe(recipe(), defaultSettings(), SV06_SLICING, ORCA_SETTINGS_SUPPORT, "2.4.2");
    expect(plan.changes.map((c) => c.id).sort()).toEqual(["infillDensity", "infillPattern", "materialType", "wallLoops"].sort());
    expect(plan.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(plan.notes).toEqual([]);
    const other = { ...recipe(), printer: { name: "Other", nozzleMm: 0.6 } };
    expect(planRecipe(other, defaultSettings(), SV06_SLICING, ORCA_SETTINGS_SUPPORT, "2.4.2").notes.join(" ")).toMatch(/0.6 mm nozzle/);
    const bad = { ...recipe(), settings: { infillDensity: 500 } };
    expect(planRecipe(parseRecipe(bad), defaultSettings(), SV06_SLICING, ORCA_SETTINGS_SUPPORT, "2.4.2").issues.some((i) => i.severity === "error")).toBe(true);
  });

  it("round-trip through a link fragment; damaged links and other files are refused", () => {
    const frag = recipeToFragment(recipe());
    expect(frag.length).toBeLessThan(1000);
    expect(recipeFromFragment(`#${frag}`)).toMatchObject({ name: "Strong PETG brackets", settings: { wallLoops: 5 } });
    expect(recipeFromFragment("#nothing")).toBeNull();
    expect(() => recipeFromFragment("#recipe=AAAA")).toThrow(RecipeError);
    expect(() => parseRecipe({ format: "spoolroom-project" })).toThrow(/isn't a Spoolroom recipe/);
    expect(() => parseRecipe({ ...recipe(), schema: 9 })).toThrow(/newer/);
  });
});

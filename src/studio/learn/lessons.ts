/**
 * Spoolroom Learn lessons. Only functionality Studio actually has; every step completes from the
 * practice workspace's real state or events. Texts are short: the doing is the lesson.
 */
import { has, type Lesson, type LessonPath, type StepEnv } from "./lesson-types";
import { PRACTICE, type PracticeModel } from "./practice-models";
import type { PrepareStore } from "../prepare/store";

const add = (model: PracticeModel, name: string) => (s: PrepareStore) => s.addGenerated(name, PRACTICE[model](), model);
const first = (e: StepEnv) => e.probe.snap.meshes[0];
const changed = <T,>(e: StepEnv, f: (p: StepEnv["probe"]) => T) => JSON.stringify(f(e.probe)) !== JSON.stringify(f(e.start));
const near = (a: number, b: number, tol = 0.6) => Math.abs(a - b) <= tol;
const rot = (e: StepEnv) => first(e)?.transform.rotationDeg ?? [0, 0, 0];
const mod360 = (a: number) => ((a % 360) + 360) % 360;

export const LESSONS: Lesson[] = [
  // ---- the Studio tour (first-time onboarding) -----------------------------------------------
  {
    id: "studio-tour", path: "beginner", title: "Studio tour", minutes: 4, tone: "onboarding",
    objective: "Find your way around Studio: the plate, models, printer, settings, slicing, Preview and safe export.",
    steps: [
      { title: "The build plate", text: "This is your printer's build plate. Add the practice cube: choose Shapes → Cube (or import a file of your own).", target: "prepare-tools", done: (e) => has.model(e.probe), pose: "greeting" },
      { title: "Select and turn it", text: "Click the cube to select it, then use Rotate (R) to turn it by any amount.", target: "prepare-tools", done: (e) => rot(e).some((a) => Math.abs(a) > 1), pose: "pointing" },
      { title: "Printer and material", text: "Open the printer button at the top and pick another material — PETG, for example.", target: "machine-button", done: (e) => e.probe.settings.materialType !== e.start.settings.materialType, pose: "filament" },
      { title: "Print settings", text: "Change Infill to any other value. Walls, infill and layer height decide strength, time and filament.", done: (e) => e.probe.settings.infillDensity !== e.start.settings.infillDensity, pose: "explaining" },
      { title: "Slice", text: "Press Slice plate. The engine runs on this device; nothing is uploaded.", target: "slice-plate", done: (e) => has.slice(e.probe), pose: "presenting" },
      { title: "Preview", text: "Drag the layer slider on the right down to look inside the print.", target: "layer-rail", done: (e) => e.probe.mode === "preview" && e.probe.layerCount > 1 && e.probe.layerTop < e.probe.layerCount - 1, pose: "pointing" },
      { title: "Checks and export", text: "Open Download G-code. Spoolroom checks every file before it's saved and tells you what it found — read the confirmation, then save or close it.", target: "download-gcode", done: (e) => has.event(e, "export-confirmed"), skippable: true, pose: "warning" },
    ],
    recap: ["Models go on the plate; select them to move, turn and scale.", "The printer and material set safe defaults; a few settings change most prints.", "Slice, check Preview, then export: Spoolroom checks every file first."],
    further: "Beginner path: walls, infill and layer height.",
    needs: "slicing",
  },

  // ---- Beginner ----------------------------------------------------------------------------------
  {
    id: "fdm-basics", path: "beginner", title: "Understanding FDM printing", minutes: 3, explain: "layerHeight", setup: add("tower", "Practice tower"),
    objective: "See how a printer builds a part: one thin layer of melted plastic at a time.",
    steps: [
      { title: "Slice the tower", pose: "presenting", text: "Slice the practice tower to get its layers.", target: "slice-plate", done: (e) => has.slice(e.probe) },
      { title: "Walk through the layers", pose: "pointing", text: "In Preview, drag the layer slider down to the middle of the tower.", target: "layer-rail", done: (e) => e.probe.mode === "preview" && e.probe.layerTop > 0 && e.probe.layerTop < e.probe.layerCount * 0.7 },
      { title: "See what each line is", text: "Switch the colour to Features: walls, infill and top surfaces each get a colour.", done: (e) => e.probe.colorMode === "feature", challenge: true },
    ],
    recap: ["FDM printers draw each layer with a line of melted filament.", "Walls outline the part, infill fills it, top and bottom layers close it."],
    needs: "slicing",
  },
  {
    id: "first-model", path: "beginner", title: "Your first model", minutes: 2,
    objective: "Put a model on the plate and get to know the Prepare tools.",
    steps: [
      { title: "Add a shape", text: "Add a cylinder: Shapes → Cylinder (or import your own STL, 3MF or OBJ).", target: "prepare-tools", done: (e) => e.probe.snap.meshes.length > e.start.snap.meshes.length },
      { title: "Select it", text: "Click it to select it. The panel on the right shows its size and options.", done: (e) => has.selected(e.probe) },
      { title: "Duplicate it", text: "Make a copy with Ctrl/⌘ D, or Duplicate in its panel.", done: (e) => e.probe.snap.meshes.length >= 2, challenge: true },
    ],
    recap: ["Import files or add shapes; each object can be selected, copied and removed.", "Everything happens on this device."],
  },
  {
    id: "transform", path: "beginner", title: "Moving, rotating and scaling", minutes: 3, setup: add("bar", "Practice bar"),
    objective: "Place, turn and size a model precisely.",
    steps: [
      { title: "Lay it down", text: "Select the bar and rotate it 90° around X so it lies flat (Rotate tool or the Transform fields).", done: (e) => near(mod360(rot(e)[0]), 90, 2) || near(mod360(rot(e)[0]), 270, 2) || near(mod360(rot(e)[1]), 90, 2) || near(mod360(rot(e)[1]), 270, 2) },
      { title: "Back on the plate", text: "Use Drop to plate (D) so it rests on the plate.", done: (e) => { const m = first(e); const b = m && e.probe.snap.bounds.get(m.id); return !!b && near(b.min[2], 0, 0.05) && changed(e, (p) => p.snap.meshes[0]?.transform.position); } },
      { title: "Scale it", text: "Scale it to 150% (Scale tool or the Transform fields, uniform).", done: (e) => near(first(e)?.transform.scale[0] ?? 1, 1.5, 0.02), challenge: true },
    ],
    recap: ["Lay long parts flat: they print faster and stronger.", "Drop to plate after turning, so nothing floats."],
  },
  {
    id: "printer-material", path: "beginner", title: "Printer and material", minutes: 2,
    objective: "Choose the printer, nozzle and material: they set safe temperatures and speeds.",
    steps: [
      { title: "Open the printer", pose: "filament", text: "Open the printer button at the top of Prepare.", target: "machine-button", done: (e) => e.probe.settings.materialType !== e.start.settings.materialType || e.probe.printerId !== e.start.printerId },
      { title: "Pick PETG", pose: "filament", text: "Choose PETG as the material: temperatures change with it.", done: (e) => e.probe.settings.materialType === "PETG", challenge: true },
    ],
    recap: ["Each material has its own temperatures and cooling.", "Printers from the catalog are experimental until physically validated."],
  },
  {
    id: "walls-infill-layers", path: "beginner", title: "Walls, infill and layer height", minutes: 4, explain: "infillDensity", setup: add("cube", "Practice cube"),
    objective: "Use the three settings that change most prints.",
    steps: [
      { title: "One more wall", pose: "explaining", text: "Raise Walls by one (3 → 4): more walls make a stronger shell.", done: (e) => e.probe.settings.wallLoops > e.start.settings.wallLoops },
      { title: "20% infill", text: "Set Infill to 20%: enough for most parts.", done: (e) => e.probe.settings.infillDensity === 20 },
      { title: "Finer layers", text: "Set Layer height to 0.12 mm (or the printer's finest): smoother sides, longer print.", done: (e) => e.probe.settings.layerHeight < e.start.settings.layerHeight, challenge: true },
    ],
    recap: ["Walls give strength, infill gives support, layer height trades detail for time.", "Lab compares settings on the real engine when you want numbers."],
  },
  {
    id: "supports-adhesion", path: "beginner", title: "Supports and adhesion", minutes: 4, explain: "supports", setup: add("overhang", "Practice cone"),
    objective: "Hold up overhangs and keep the first layer stuck.",
    steps: [
      { title: "Turn supports on", pose: "warning", text: "This cone gets wider as it grows. Turn Supports on.", done: (e) => e.probe.settings.supportEnabled },
      { title: "Add a brim", text: "Its tip touches the plate with very little area: set Bed adhesion to Brim.", done: (e) => e.probe.settings.adhesion === "brim" },
      { title: "See them", text: "Slice and look at the supports in Preview.", target: "slice-plate", done: (e) => has.slice(e.probe), challenge: true },
    ],
    recap: ["Overhangs steeper than about 45° need support.", "A brim widens the first layer so small footprints stay put."],
    needs: "slicing",
  },
  {
    id: "first-slice", path: "beginner", title: "Your first slice", minutes: 2, setup: add("cube", "Practice cube"),
    objective: "Turn a model into G-code the printer can run.",
    steps: [
      { title: "Slice", pose: "presenting", text: "Press Slice plate.", target: "slice-plate", done: (e) => has.slice(e.probe) },
      { title: "Read the summary", text: "Time, filament and checks appear in the result. Change Infill and slice again to see the difference.", done: (e) => has.slice(e.probe) && e.probe.settings.infillDensity !== e.start.settings.infillDensity, challenge: true },
    ],
    recap: ["Slicing runs on this device.", "Any change makes the slice out of date: slice again before downloading."],
    needs: "slicing",
  },
  {
    id: "reading-preview", path: "beginner", title: "Reading Preview", minutes: 3, setup: add("tower", "Practice tower"),
    objective: "Inspect the toolpaths before printing.",
    steps: [
      { title: "Slice", text: "Slice the tower.", target: "slice-plate", done: (e) => has.slice(e.probe) },
      { title: "Colour by speed", text: "Colour the toolpaths by Speed: slow outer walls look different from fast infill.", done: (e) => e.probe.colorMode === "speed" },
      { title: "One layer", text: "Inspect a single layer below the top with the layer slider.", target: "layer-rail", done: (e) => e.probe.layerTop < e.probe.layerCount - 1 && e.probe.layerTop > 0, challenge: true },
    ],
    recap: ["Preview shows exactly what the printer will do.", "Colour modes answer different questions: features, speed, flow, height."],
    needs: "slicing",
  },
  {
    id: "export-safely", path: "beginner", title: "Exporting G-code safely", minutes: 2, setup: add("cube", "Practice cube"),
    objective: "Know what Spoolroom checks before a file reaches your printer.",
    steps: [
      { title: "Slice", text: "Slice the cube.", target: "slice-plate", done: (e) => has.slice(e.probe) },
      { title: "Download", pose: "warning", text: "Open Download G-code, read what was checked and confirm. Experimental printers ask you to acknowledge that first.", target: "download-gcode", done: (e) => has.event(e, "export-confirmed") },
    ],
    recap: ["Spoolroom refuses files that fail a safety check.", "Supervise first prints on experimental profiles."],
    needs: "slicing",
  },

  // ---- Intermediate --------------------------------------------------------------------------------
  {
    id: "auto-orient", path: "intermediate", title: "Automatic orientation", minutes: 2, setup: add("bar", "Practice bar"), tone: "technical",
    objective: "Let Studio suggest the flattest, best-supported way to print.",
    steps: [
      { title: "Select", text: "Select the bar.", done: (e) => has.selected(e.probe) },
      { title: "Auto orient", text: "Use Auto orient (O) and apply a suggestion.", target: "prepare-tools", done: (e) => changed(e, (p) => p.snap.meshes[0]?.transform.rotationDeg) },
    ],
    recap: ["Orientation changes support, strength and time more than most settings."],
  },
  {
    id: "arrange", path: "intermediate", title: "Multiple objects and arrangement", minutes: 2, setup: add("cube", "Practice cube"),
    objective: "Fit several parts on one plate.",
    steps: [
      { title: "Copies", text: "Duplicate the cube until there are four.", done: (e) => e.probe.snap.meshes.length >= 4 },
      { title: "Arrange", text: "Use Arrange (A) to space them out.", target: "prepare-tools", done: (e) => e.probe.snap.meshes.length >= 4 && changed(e, (p) => p.snap.meshes.map((m) => m.transform.position)) && !e.probe.snap.issues.some((i) => i.code === "bbox_overlap"), challenge: true },
    ],
    recap: ["Arrange keeps parts apart, with room for skirts and brims."],
  },
  {
    id: "plates", path: "intermediate", title: "Multiple plates", minutes: 2, setup: add("cube", "Practice cube"),
    objective: "Split a project over several plates.",
    steps: [
      { title: "Add a plate", text: "Add a second plate from the plates bar.", done: (e) => e.probe.snap.state.plates.length >= 2 },
      { title: "Move an object", text: "Move the cube to the other plate (its menu → Move to plate).", done: (e) => e.probe.snap.allMeshes.some((m) => m.plateId && m.plateId !== e.probe.snap.state.plates[0].id), challenge: true },
    ],
    recap: ["Each plate slices to its own G-code; Slice every plate does them all."],
  },
  {
    id: "cut-split", path: "intermediate", title: "Cutting and splitting", minutes: 3, setup: add("tower", "Practice tower"), tone: "technical",
    objective: "Cut a model into printable pieces.",
    steps: [
      { title: "Start a cut", text: "Select the tower and choose Cut (C).", target: "prepare-tools", done: (e) => has.event(e, "tool-used") || e.probe.tool === "cut" },
      { title: "Apply it", text: "Place the plane between two blocks and apply the cut.", done: (e) => e.probe.snap.meshes.length >= 2, challenge: true },
    ],
    recap: ["Cut faces are capped, so each piece is solid.", "Undo brings the original back."],
  },
  {
    id: "mesh-repair", path: "intermediate", title: "Mesh health and repair", minutes: 2, setup: add("broken", "Broken cube"), tone: "technical",
    objective: "Find and fix holes in a mesh before slicing.",
    steps: [
      { title: "Check it", pose: "warning", text: "Select the cube: its panel reports an open edge.", done: (e) => has.selected(e.probe) },
      { title: "Repair", text: "Use Repair model in its panel and apply it.", done: (e) => changed(e, (p) => p.snap.meshes[0]?.assetId), challenge: true },
    ],
    recap: ["Repairs are local and undoable; painting on repaired triangles is cleared."],
  },
  {
    id: "tree-supports", path: "advanced", title: "Tree supports", minutes: 3, explain: "treeSupports", setup: add("overhang", "Practice cone"), tone: "technical",
    objective: "Use branching supports that touch the model less.",
    steps: [
      { title: "Tree", text: "Turn Supports on and choose Tree.", done: (e) => e.probe.settings.supportEnabled && e.probe.settings.supportType === "tree" },
      { title: "Slice", text: "Slice and compare how they meet the model.", target: "slice-plate", done: (e) => has.slice(e.probe), challenge: true },
      { title: "Normal vs tree on the real engine", pose: "thinking", text: "Set up a Lab experiment with Normal and Tree supports and run it: compare time and filament.", labPreset: "supports", done: (e) => e.probe.labParam === "supports" && e.probe.labRows >= 2, skippable: true },
    ],
    recap: ["Tree supports usually use less material and leave fewer marks; normal supports are sturdier on flat overhangs."],
    needs: "slicing",
  },
  {
    id: "support-painting", path: "advanced", title: "Support blockers and painting", minutes: 3, setup: add("overhang", "Practice cone"), tone: "technical",
    objective: "Decide exactly where supports go.",
    steps: [
      { title: "Paint", text: "Select the cone and choose Paint supports; paint Block on part of its underside.", target: "paint-support", done: (e) => !!e.probe.snap.meshes[0]?.paint?.support?.some((v) => v === 2) },
      { title: "Or a blocker", text: "Add a Support blocker volume from Add to object….", target: "add-volume", done: (e) => e.probe.snap.volumes.some((v) => v.role === "support-blocker"), skippable: true },
    ],
    recap: ["Enforce where the engine would skip, block where it would scar a surface."],
  },
  {
    id: "seam", path: "intermediate", title: "Seam placement", minutes: 2, explain: "seam", setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Hide where each wall loop starts and ends.",
    steps: [
      { title: "Seam at the back", text: "Set Seam position to Back.", done: (e) => e.probe.settings.seamPosition === "back" },
      { title: "Paint it", text: "Or paint Prefer seam on one edge with Paint seams.", target: "paint-seam", done: (e) => !!e.probe.snap.meshes[0]?.paint?.seam?.some((v) => v === 1), skippable: true },
    ],
    recap: ["Seams are unavoidable; you choose where they go."],
  },
  {
    id: "variable-layers", path: "advanced", title: "Variable layer height", minutes: 3, explain: "variableLayerHeight", setup: add("overhang", "Practice cone"), tone: "technical",
    objective: "Use fine layers only where the shape needs them.",
    steps: [
      { title: "Layer heights", text: "Select the cone and open Layer heights in its panel; apply Adaptive.", done: (e) => !!e.probe.snap.meshes[0]?.layerProfile?.length },
    ],
    recap: ["Fine layers on curves, thick ones on straight walls: detail where it shows, speed elsewhere."],
  },
  {
    id: "calibration", path: "intermediate", title: "Calibration", minutes: 3, tone: "technical",
    objective: "Print a test to find the right temperature for your filament.",
    steps: [
      { title: "Create a test", pose: "filament", text: "Open Guided calibration (in the command palette, Ctrl/⌘ K) and create a temperature tower.", done: (e) => e.probe.snap.state.plates.some((p) => !!p.calibration) },
    ],
    recap: ["Print the tower, pick the best-looking band, and record it: Spoolroom applies the value."],
    needs: "slicing",
  },
  {
    id: "preflight", path: "advanced", title: "Preflight and troubleshooting", minutes: 2, setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Use the checks that run before slicing.",
    steps: [
      { title: "Make a problem", pose: "warning", text: "Scale the cube to 1000% — it won't fit on the plate any more.", done: (e) => e.probe.snap.issues.some((i) => i.severity === "error") },
      { title: "Fix it", pose: "thinking", text: "Undo, or scale it back down until Preflight is clear.", done: (e) => !e.probe.snap.issues.some((i) => i.severity === "error") && has.model(e.probe), challenge: true },
    ],
    recap: ["Preflight explains each problem and points at the object."],
  },

  // ---- Advanced ------------------------------------------------------------------------------------
  {
    id: "modifiers", path: "advanced", title: "Modifier meshes", minutes: 3, setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Change settings inside part of a model only.",
    steps: [
      { title: "Add a modifier", text: "Select the cube → Add to object… → Modifier (box).", target: "add-volume", done: (e) => e.probe.snap.volumes.some((v) => v.role === "modifier") },
      { title: "Denser inside", text: "Select the modifier and raise its Infill.", done: (e) => e.probe.snap.volumes.some((v) => v.role === "modifier" && v.overrides && Object.keys(v.overrides).length > 0), challenge: true },
    ],
    recap: ["Modifiers change settings, not shape — e.g. dense infill around a screw hole."],
  },
  {
    id: "negative-volumes", path: "advanced", title: "Negative volumes", minutes: 2, setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Subtract a shape from a model at slicing time.",
    steps: [
      { title: "Add one", text: "Add to object… → Negative volume (cylinder).", target: "add-volume", done: (e) => e.probe.snap.volumes.some((v) => v.role === "negative-volume") },
    ],
    recap: ["Negative volumes cut holes without editing the mesh."],
  },
  {
    id: "per-object", path: "advanced", title: "Per-object settings", minutes: 2, setup: (s) => { add("cube", "Cube A")(s); add("cube", "Cube B")(s); }, tone: "technical",
    objective: "Give one object its own settings.",
    steps: [
      { title: "Change one", text: "Select Cube A and change a setting under Settings for this object.", done: (e) => e.probe.snap.meshes.some((m) => m.overrides && Object.keys(m.overrides).length > 0) },
    ],
    recap: ["Object settings override the plate's for that object only."],
  },
  {
    id: "height-ranges", path: "advanced", title: "Height-range overrides", minutes: 3, setup: add("tower", "Practice tower"), tone: "technical",
    objective: "Use different settings for part of a model's height.",
    steps: [
      { title: "Add a range", text: "Select the tower → Settings by height → add a range for its top block.", done: (e) => !!e.probe.snap.meshes[0]?.ranges?.length },
    ],
    recap: ["Ranges are measured from the object's bottom and never overlap."],
  },
  {
    id: "multi-material", path: "advanced", title: "Multi-material printing", minutes: 5, setup: (s) => { add("cube", "Cube A")(s); add("cube", "Cube B")(s); }, tone: "technical",
    objective: "Print two materials on a printer with two tool heads.",
    steps: [
      { title: "A dual-head printer", pose: "filament", text: "Choose a printer qualified for several materials, e.g. Volumic EXO42 IDRE.", target: "machine-button", done: (e) => !!e.probe.printerId && e.probe.printerId !== e.start.printerId },
      { title: "Two materials", pose: "filament", text: "In Materials, choose Use several materials.", done: (e) => e.probe.snap.state.plates.some((p) => (p.materials?.slots.length ?? 0) >= 2) },
      { title: "Assign one", text: "Select Cube B and set it to material 2.", done: (e) => e.probe.snap.meshes.some((m) => (m.slot ?? 1) === 2), challenge: true },
      { title: "Purge experiment", pose: "thinking", text: "Set up a Lab experiment on prime tower width and run it: Lab shows how much filament goes to purging.", labPreset: "towerWidth", done: (e) => e.probe.labParam === "towerWidth" && e.probe.labRows >= 2, skippable: true },
    ],
    recap: ["Each material prints from its own tool; Preview's By material shows which.", "Only qualified printers offer this."],
    needs: "slicing",
  },
  {
    id: "lab", path: "advanced", title: "Spoolroom Lab", minutes: 4, setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Compare settings with real slices, not guesses.",
    steps: [
      { title: "Infill 10 / 20 / 40 %", pose: "thinking", text: "Set up the experiment, choose 10, 20 and 40 %, then Run. Lab slices each one on the real engine.", labPreset: "infillDensity", done: (e) => e.probe.labParam === "infillDensity" && e.probe.labRows >= 2 },
      { title: "Wall count", pose: "thinking", text: "Compare 2 to 5 walls: walls usually cost more time per gram than infill.", labPreset: "wallLoops", done: (e) => e.probe.labParam === "wallLoops" && e.probe.labRows >= 2, skippable: true },
      { title: "Uniform vs finer layers", pose: "thinking", text: "Compare layer heights: time grows quickly as layers get thinner.", labPreset: "layerHeight", done: (e) => e.probe.labParam === "layerHeight" && e.probe.labRows >= 2, skippable: true },
    ],
    recap: ["Lab measures time and filament from real G-code; faster or lighter isn't stronger.", "Nothing from an experiment is applied until you choose Apply in Lab."],
    needs: "slicing",
  },
  {
    id: "compare", path: "advanced", title: "Slice comparison", minutes: 3, setup: add("cube", "Practice cube"), tone: "technical",
    objective: "Compare a slice with a baseline.",
    steps: [
      { title: "Baseline", text: "Slice, then Keep as baseline in the result panel.", done: (e) => e.probe.hasBaseline },
      { title: "Change and compare", pose: "thinking", text: "Change Walls, slice again and read the comparison.", done: (e) => e.probe.hasBaseline && has.slice(e.probe) && e.probe.settings.wallLoops !== e.start.settings.wallLoops, challenge: true },
    ],
    recap: ["Comparisons list every setting that changed and what it cost."],
    needs: "slicing",
  },

  // ---- v2.11 geometry tools --------------------------------------------------------------------
  {
    id: "cut-to-fit", path: "intermediate", title: "Cutting a model that's too big", minutes: 3, setup: add("beam", "Practice beam"), tone: "technical",
    objective: "Split a model that doesn't fit the printer into parts that do.",
    steps: [
      { title: "Cut it", text: "This beam is longer than the plate. Select it, choose Cut (C) and cut it across the middle: Across X, then Cut.", target: "cut-start", pose: "pointing", done: (e) => e.probe.snap.meshes.filter((m) => m.provenance?.op === "cut" || m.provenance?.op === "connectors").length >= 2 },
      { title: "Fit them on", text: "Make both parts fit: Arrange, or move one to another plate. Preflight stops warning when they're inside.", target: "arrange", challenge: true, done: (e) => e.probe.snap.meshes.length >= 2 && !e.probe.snap.issues.some((x) => x.code === "outside_xy" || x.code === "too_tall") },
    ],
    recap: ["Cut where the parts are easy to join and print flat.", "Each part gets a closed cut face, so it slices as a solid."],
    further: "Adding matching alignment pins",
  },
  {
    id: "alignment-pins", path: "intermediate", title: "Adding matching alignment pins", minutes: 3, setup: add("block", "Practice block"), tone: "technical",
    objective: "Cut a model with pins on one part and matching sockets in the other, so the parts line up when glued.",
    steps: [
      { title: "Start a cut", text: "Select the block and choose Cut (C). Keep both parts.", target: "cut-start", pose: "pointing", done: (e) => e.probe.tool === "cut" || e.probe.snap.meshes.some((m) => m.provenance?.op === "connectors") },
      { title: "Place the pins", text: "Under Connectors, keep Round pin, Count 2, and choose Place automatically. The check says when they fit.", target: "connector-auto", done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.op === "connectors") || e.events.some((x) => x.type === "tool-used" && x.tool === "connectors"), skippable: true },
      { title: "Cut with connectors", text: "Choose Cut with connectors. The lower part gets the pins, the upper the sockets with clearance.", target: "cut-apply", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.op === "connectors" && m.provenance.connectors?.some((c) => c.kind === "round-pin" || c.kind === "square-pin" || c.kind === "dowel")) },
    ],
    recap: ["Clearance is the gap per side: 0.2 mm suits many printers; print a test first.", "Spoolroom checks every connector has 1.2 mm of material round it."],
    further: "Creating an interlocking joint",
  },
  {
    id: "interlocking-joint", path: "intermediate", title: "Creating an interlocking joint", minutes: 3, setup: add("block", "Practice block"), tone: "technical",
    objective: "Join two parts with a slide-in dovetail instead of glue alone.",
    steps: [
      { title: "A dovetail", text: "Select the block, choose Cut (C), and under Connectors pick Dovetail (slide-in). Add one at the centre (Add).", target: "cut-start", pose: "pointing", done: (e) => e.probe.tool === "cut" || e.probe.snap.meshes.some((m) => m.provenance?.op === "connectors") },
      { title: "Cut", text: "Cut with connectors: the key stays on the lower part; the upper part gets a matching slot it slides onto.", target: "cut-apply", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.connectors?.some((c) => c.kind === "dovetail" || c.kind === "key")) },
    ],
    recap: ["A dovetail locks against pulling apart; it slides in along one direction (turn it with °).", "Fit depends on your printer: adjust the clearance after a test."],
  },
  {
    id: "boolean-union", path: "intermediate", title: "Combining models with Boolean union", minutes: 2, tone: "technical",
    setup: (s) => { add("block", "Block")(s); add("peg", "Peg")(s); const [a, b] = s.getSnapshot().meshes; if (a && b) { const ba = s.boundsOf(a); s.setTransforms(new Map([[b.id, { ...b.transform, position: [ba.max[0], (ba.min[1] + ba.max[1]) / 2, b.transform.position[2]] }]])); } },
    objective: "Merge overlapping objects into one solid mesh.",
    steps: [
      { title: "Select both", text: "Click the block, then Shift-click the peg (or Select all).", pose: "pointing", done: (e) => e.probe.snap.selected.filter((m) => !m.role).length >= 2 || e.probe.snap.meshes.some((m) => m.provenance?.op === "boolean") },
      { title: "Union", text: "Choose Combine… in the panel, keep Union, check the preview and Apply.", target: "boolean-start", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.op === "boolean" && m.provenance.detail === "Union") },
    ],
    recap: ["A union is one mesh: no inner walls where the parts overlapped.", "Undo brings the separate objects back."],
  },
  {
    id: "boolean-hole", path: "intermediate", title: "Making a hole with Boolean difference", minutes: 2, tone: "technical",
    setup: (s) => { add("slab", "Plate")(s); add("peg", "Hole shape")(s); const [a, b] = s.getSnapshot().meshes; if (a && b) { const ba = s.boundsOf(a); s.setTransforms(new Map([[b.id, { ...b.transform, position: [(ba.min[0] + ba.max[0]) / 2, (ba.min[1] + ba.max[1]) / 2, b.transform.position[2]] }]])); } },
    objective: "Remove one shape from another to make a real hole in the mesh.",
    steps: [
      { title: "Select both", text: "Select the plate and the cylinder through it.", pose: "pointing", done: (e) => e.probe.snap.selected.filter((m) => !m.role).length >= 2 || e.probe.snap.meshes.some((m) => m.provenance?.op === "boolean") },
      { title: "Difference", text: "Combine… → Difference, with Cut from: Plate. Apply.", target: "boolean-start", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.op === "boolean" && m.provenance.detail === "Difference") },
    ],
    recap: ["Difference changes the mesh itself; a negative volume only affects slicing and leaves the mesh as it is.", "If the shapes don't overlap, nothing is changed and Spoolroom says why."],
  },
  {
    id: "emboss-name", path: "intermediate", title: "Embossing a name", minutes: 2, setup: add("tag", "Name tag"), tone: "default",
    objective: "Raise text out of a model's surface.",
    steps: [
      { title: "Emboss a name", text: "Select the tag, choose Text and type a name. Keep Emboss, Height 1.2 mm, and press Emboss: the preview shows where it goes.", target: "text-start", pose: "pointing", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.text?.mode === "emboss") },
    ],
    recap: ["Text is real geometry: it prints like the rest of the model.", "Spoolroom warns when strokes are thinner than your line width."],
    further: "Engraving text",
  },
  {
    id: "engrave-text", path: "intermediate", title: "Engraving text", minutes: 2, setup: add("tag", "Name tag"), tone: "default",
    objective: "Cut text into a surface.",
    steps: [
      { title: "Engrave", text: "Select the tag, choose Text, switch to Engrave and type something short. Depth 0.8 mm is about four 0.2 mm layers.", target: "text-start", pose: "pointing", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.text?.mode === "engrave") },
    ],
    recap: ["Engrave at least two layers deep, or it barely shows.", "Pick a flat spot puts text on another face."],
  },
  {
    id: "simplify-mesh", path: "intermediate", title: "Simplifying a complex mesh", minutes: 2, setup: add("dome", "Detailed dome"), tone: "technical",
    objective: "Reduce the triangle count without changing the shape noticeably.",
    steps: [
      { title: "Simplify", text: "Select the dome and choose Simplify. Watch the triangle count and volume change as you move the deviation, pick one that keeps the volume within 1%, and Apply.", target: "simplify-start", pose: "thinking", challenge: true, done: (e) => e.probe.snap.meshes.some((m) => m.provenance?.op === "simplify") },
    ],
    recap: ["Fewer triangles make Studio and slicing faster; the deviation is the most any point moves.", "Small details can disappear: Spoolroom warns when the size or volume changes."],
  },
];

export const LESSON_PATHS: { id: LessonPath; title: string; summary: string }[] = [
  { id: "beginner", title: "The First Layer", summary: "From an empty plate to a checked G-code file: everything a first print needs." },
  { id: "intermediate", title: "The Maker's Workshop", summary: "Orient, arrange, cut, join, combine, engrave and repair: shaping models for printing." },
  { id: "advanced", title: "The Print Laboratory", summary: "Supports, modifiers, per-object settings, multi-material, Preflight and real slicing experiments." },
];

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id) ?? null;

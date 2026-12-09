# Changelog

All notable changes to Spoolroom. Versions follow [Semantic Versioning](https://semver.org/).

## 2.12.0 — The award collection

- **One definitive collection.** The approved award designs replace the earlier industrial
  collectibles. Each achievement now has exactly one look: no series, design variants, finish
  or material controls.
  - Awards you have already earned keep their identity and real date, and nothing unlocks
    twice.
  - The earlier collections are archived privately, outside the app.
- **Fifteen new awards**, modelled in the approved collection's style with its own builder,
  materials and studio lighting (real 3D geometry with PBR finishes, not icons or recolours):
  - Lesson awards: Print Inspector, Perfect Alignment, Project Architect, The Connection,
    Shape Shifter, Make It Yours, The Finishing Touch, Precision Maker, Layer by Layer,
    Surface Artist, The Experimenter and Material Mindful.
  - Path mastery: Beginner Mastery and Advanced Mastery, joining The Maker's Workshop.
  - Spoolroom Master, for finishing the whole curriculum.
  - Each maps to real lessons. Lessons you finished earlier count, with their real dates, and
    don't replay unlocks.
- **Black, Apple Fitness-style award surfaces.** The collection, inspector, unlock and share
  cards are pure black whatever the site's theme.
  - **The collection** (`/learn/awards`): recently earned, then fundamentals, model
    preparation, technical skills, advanced printing and path mastery. Large awards, minimal
    labels. Unearned awards show their muted titanium finish with progress.
  - **The inspector:** the award as a real 3D object that opens at its three-quarter angle and
    turns by dragging, swiping or the arrow keys. Underneath: the title, a short description,
    the date earned or the lessons still needed, and Share.
  - **The unlock:** the award arrives with a turn and a light sweep across the metal, then its
    title and a short message, with Share and Continue learning. Several awards play in one
    sequence. Reduced motion shows it still.
- **Sharing in one step:** tap Share, optionally type a name, then share it or download it.
  - The card is one fixed 1080 × 1080 design: black, the award's three-quarter render, its
    title, what you did to earn it, the date, and a quiet Spoolroom mark.
  - It is made on your device, and only earned awards can be shared.
  - The card designer is gone.
- **In Learn:** lesson postcards show the award a lesson earns or counts toward, and the Learn
  page has a black awards band with the next award, the lessons still needed, recently earned
  awards and path mastery.
- Performance is unchanged: the collection uses still thumbnails, while 3D and the models load
  only to inspect an award or play its unlock.

## 2.11.2 — Learn awards

- **Six collectible awards** for Spoolroom Learn: First Layer, Into the Infill, Support Specialist,
  Cut Above, Colour Master and Workshop Mastery. Each is a machined Series 03 collectible
  with three designs to choose from (monolithic, exposed mechanism, industrial hardware).
  - **Earned by doing:** each award maps to real lessons, and only finishing them counts.
    Opening or reading a lesson earns nothing. Workshop Mastery needs every lesson in The
    Maker's Workshop; once earned, it stays when lessons are added later.
  - **Real dates:** progress now records when a lesson was first finished, and an award carries
    the date of the lesson that completed it. Lessons finished before this update earn their
    awards on the first visit, with their recorded dates and no replayed unlocks.
  - Each award unlocks once. Choosing another design never changes whether or when it was
    earned. Resetting lesson progress also clears awards.
- **The award cabinet** (`/learn/awards`): totals, recently earned, lesson awards and path
  mastery. Awards not yet earned show how to earn them, with links to the lessons. Nothing is
  locked.
- **Inspector:** the award's model in studio lighting. Turn it by dragging, touch or the arrow
  keys. Views: three-quarter, front, side, rear and macro, plus mechanical separation,
  earned and prototype finishes, and the reveal replayed. Nothing spins by itself. Without
  WebGL, the static product views stand in.
- **Unlock reveal** when a lesson completes an award:
  - The guide congratulates you, then the unfinished award assembles in its own way (layers
    stack, a lattice seats, supports lift, cut faces align, material paths join, the workshop
    assembly completes), the finish comes in, and it settles.
  - Then: Share, View award or Continue learning.
  - Skippable; several awards play in turn.
  - Reduced motion shows the finished award still. No sound.
  - Waits for open dialogs and running slices.
- **Share cards:** square (1080 × 1080), story (1080 × 1920) and link-preview (1200 × 630). The
  six Series 03 themes plus three Series 01 themes; angle, studio or live 3D art, the date
  and an optional display name (not saved). Download as PNG, copy the image, or share through
  the system share sheet (with a download fallback). Drawn on your device; nothing is uploaded.
  A card for an award not yet earned is always marked as a design preview.
- **On the Learn page:** the next award in the hero, an awards section with progress towards
  the next award, the lessons still needed for it, and what you earned recently. In Studio,
  the lesson recap names the award a lesson just earned.
- **Performance:** three.js and the award models load only when an award is inspected,
  revealed or put on a card. One renderer at a time, released when closed. Awards add nothing
  to Studio's start-up. Thumbnails, views and models stay available offline once seen.
- **Lesson fixes:**
  - A step that compares with how it started (for example "finer layers") now takes its
    starting point when the step begins. Previously, a single change could never complete it.
  - "Walls, infill and layer height" now asks for one more wall than the default, so the step
    is done by a real change.
  - Print settings and other Studio panels opened during a lesson now show above the practice
    workspace instead of behind it.
- **Licensing:** the award artwork stays separate from the open-source code and out of the
  public repository. Without it, awards work with a drawn emblem.

## 2.11.1 — Learn Experience & Mascot v2

- **A new Learn page** (`/learn`): a character-led workshop world instead of a list.
  - **Hero:** the guide breathes on a build plate, greets you (with real talking frames), and
    offers a tip when tapped. "Start your adventure" becomes "Continue learning" when this
    browser has an unfinished lesson.
  - **Where to start:** the recommended first lesson, a featured challenge ("Can you make this
    model use less filament?") and recently explored lessons.
  - **Three worlds:** The First Layer, The Maker's Workshop and The Print Laboratory. Every
    existing lesson sits on a trail with its own cover, a curious title, duration, difficulty,
    status and device needs; a postcard says what you'll learn and do before you start.
  - **Badges:** workshop badges for what you actually finished, kept locally (not
    certifications), and a celebration when you come back from a completed lesson with the
    next one suggested.
  - **Nothing locked**, no streaks, no account. The page loads neither Studio nor the slicing
    engine, and works offline once visited.
- **Mascot v2:** the approved character package replaces the cropped v1 art.
  - Three outfits; poses, expressions and the Maker's educational poses.
  - The real animation atlases: idle breathing, intermittent blinking, and bounded talking. A
    player that understands the multi-row atlases and per-frame timing, pauses offscreen and in
    hidden tabs, and holds still under reduced motion or the animation preference.
  - All art shares one registration, so changing poses doesn't move the character.
  - Lessons still ask for states (thinking, explaining, celebrating…); the manifest picks the art.
  - Waving, walking and other sequences are planned by the package and not yet delivered: they
    are not shown.
- **Lessons in Studio:** the guide talks as each step appears, then settles into the step's
  pose. A progress bar and the lesson's goal show on the first step. The recap suggests the
  next lesson and starts it in place; the practice workspace stays isolated when switching.
- **Licensing:** the duck artwork stays separate from the open-source code and out of the
  public repository; Learn works without it.

## 2.11.0 — Geometry tools

- **Cut with connectors:** the Cut tool can add round or square alignment pins with matching
  sockets, separate dowels (a socket on each side), or slide-in dovetail and rectangular key
  joints, on horizontal or angled cuts.
  - You set diameter or width, length, clearance, position and rotation.
  - *Place automatically* fits them inside the cut surface.
  - Before cutting, Spoolroom checks every connector on the real geometry: material round it,
    overlaps, a slot cutting a part in two.
  - The viewport shows where they go.
  - Both parts are watertight; pins and sockets line up exactly.
- **Combine (booleans):** union, difference and intersection of selected objects. You choose the
  primary object and see a preview with volume, triangles and parts before applying. Objects
  that don't overlap are refused with the reason, and the originals stay until you apply. This
  changes the mesh itself, unlike negative volumes.
- **Text:**
  - Standalone text objects, or text embossed or engraved on an object's top or on a flat spot
    you pick.
  - Three bundled fonts (Inter, Roboto Slab, JetBrains Mono); size, height or depth, spacing,
    alignment, rotation.
  - Warnings for strokes thinner than the line width and heights or depths under two layers.
  - The text definition is saved with the object.
- **Simplify** (triangle reduction within a set deviation, with before/after counts, volume
  change and a preview) and **Remove small parts** (debris below a share of the largest part).
- **Measure** adds an approximate wall thickness at a picked point; distances between points
  stay exact.
- **Under the hood:** one solid-geometry kernel, Manifold (Apache-2.0, WebAssembly, 205 KB
  compressed). It is loaded only when a tool first runs and kept for offline use; everything
  runs on this device. The slicing engine is unchanged.
- **Projects (schema 5)** keep each derived object's provenance, connector configuration and
  text definition; older projects open unchanged. Painting, height ranges and layer profiles
  don't survive a change of triangles; the tools say so before applying, and Undo restores them.
- **Learn:** eight new lessons:
  - Cutting a model that's too big
  - Matching alignment pins
  - An interlocking joint
  - Union
  - A hole by difference
  - Embossing a name
  - Engraving
  - Simplifying a mesh
  First-use hints point to them.
- **Not in this release** (see `docs/GEOMETRY_TOOLS.md`): hollowing, text on curved surfaces,
  snap-fits, smoothing, hole-diameter measurement.

## 2.10.0 — Experience & Spoolroom Learn

- **Guidance modes:** first run asks how much help you want — **Guided** (tour, walkthroughs,
  reactions), **Assisted** (the default: occasional first-use and troubleshooting suggestions) or
  **Independent** (nothing unsolicited; lessons stay one click away). Switch any time from
  preferences or the command palette; progress is kept. Guidance never limits slicing and never
  replaces safety warnings or the download confirmation.
- **Spoolroom Learn:** 27 lessons in beginner, intermediate and advanced paths (plus a Studio tour),
  listed at `/learn` and run inside Studio. Every lesson runs in a separate **practice workspace**
  with its own model: your plates, projects, printer profiles, recipes and settings are not touched,
  and nothing a lesson does is saved. Steps complete from what you actually do, not from Next
  buttons; lessons can be paused, resumed after a reload at the step reached, replayed or reset.
  Progress stays in this browser.
- **Contextual hints:** the first use of Cut, support or seam painting, Lab, calibration,
  comparison or Auto orient, a first multi-material slice, and Preflight findings (overhangs, thin
  walls, mesh problems, small footprints) can suggest the matching lesson. One at a time, once per
  session, with **Not now** and **Don't show again**.
- **Guided Lab experiments** in lessons: infill 10/20/40 %, wall count, layer height, normal vs
  tree supports, prime tower width — set up in one click, sliced on the real engine only when run.
- **Setting explanations:** a **?** beside 13 settings opens an interactive illustration (labelled
  as one, not your toolpaths) with **Compare on the real engine** in Lab.
- **Print intent:** Settings → **Goal…** maps decorative, functional, rapid prototype, fine detail,
  flexible and material economy to fixed, listed setting changes with their reasons, what stays,
  trade-offs and limits. Applied only on confirmation, one Undo, exportable as a recipe. No
  strength or success guarantee; no AI.
- **Command palette:** Cmd/Ctrl+K searches every Studio command, setting explanation and lesson,
  shows shortcuts, and lists unavailable commands with the reason.
- **The guide (Mascot v1):** the approved duck, extracted from its artwork sheets into 21
  transparent sprites — six full-body guide poses, the neutral turnaround, six expressions, three
  outfits and five UI stickers — served as WebP (about 400 KB in all) through a versioned
  manifest. Lessons ask for a state (greeting, explaining, warning, celebrating…) and the
  manifest picks the art, with fallbacks where an outfit has no art for it yet. Full-size for
  welcome, tour and lessons; stickers for hints, tips and progress. Loaded only when the guide
  appears (never in Independent mode), cached for offline use. The guide places itself where it
  covers no control and moves when panels open. Motion is a short entrance, a brief float and a
  celebration bounce, off with reduced motion or the animation preference.

## 2.9.1 — Offline fix

- **Fixed:** on the hosted site, slicing stalled ("The slicing engine stopped downloading") once
  the 2.9.0 service worker took over a page: build files are served from
  `/_next/static/immutable/…` there, which the worker-bootstrap rule didn't match, so the engine
  worker started as another worker. The rule now matches any build path. Visitors with the 2.9.0
  service worker get this one on their next visit; 2.9.0 was rolled back in the meantime.

## 2.9.0 — Platform expansion

- **Install and offline:** the public tools install as an app (web app manifest) and keep working
  offline once opened online: a service worker keeps the public pages, the build's files and the
  printer profiles used. **Make slicing available offline** (Studio → Slicing) keeps the 28 MB
  engine in the browser, so models can be prepared, sliced, previewed and downloaded without a
  connection. Only Spoolroom's own public files are stored; API, sign-in and household pages are
  never cached. (Found and fixed during testing: workers share one bootstrap file, so a cached
  copy would have started every worker as the first one — the slicing engine included.)
- **Tablets slice:** iPads and Android tablets get slicing with the same checks as a desktop,
  labelled untested; phones still don't. Touch: finger-sized controls (≥ 36 px on a coarse
  pointer), tap to select, the setting reset icon always visible.
- **Browser compatibility:** code-level audit for Firefox and Safari (feature detection,
  WebAssembly requirements, newest JavaScript used); support matrix in `docs/PLATFORM.md`.
- **Roadmap:** v2.11 and v2.12 combined into Experience & Spoolroom Learn; order now v2.9 →
  Experience & Learn → v2.13 → v2.8 → v2.10 → v2.14.

## 2.7.2 — Automatic multi-material printing

- **Several materials on qualified printers with separate tool heads:** 16 catalog variants
  (Volumic EXO42 / EXO65 / SH65 IDRE, MyToolChanger ×3, Snapmaker U1 ×4, WonderMaker ZR Ultra /
  Ultra S ×6), qualified by real-engine slices of two objects on two materials and a painted
  part. Prepare → **Materials** sets each tool's material (colour, type, temperature, name);
  objects and parts choose theirs in their own panel, and **Paint materials** puts faces on
  another material. Every change is one undo step.
- **Prime tower and purge:** tower on/off, width, automatic or fixed placement (refused if it would
  leave the bed); prime volume per tool change on tool-head printers; flush multiplier and purging
  into infill / support on single-nozzle changers (measured: they don't act on tool heads, so they
  are offered only where they do).
- **Purge-waste optimisation, measured:** Preview → **By material**; Budget → **By material**
  (model, support, purge, cost per material, purge share, tool changes, from the G-code);
  Comparison adds purge, tool changes and each material; **Lab** compares purge settings on the
  real engine and applies one to the plate.
- **Safety:** every tool command must name a tool the printer has, each tool must heat before it
  extrudes and to its own material's temperature, and the validator now also rejects values no
  real move has (e.g. overflowed extrusion). Physical tool heads and single-nozzle changers stay
  separate classes; no automatic changer qualifies (all use vendor macros, which aren't
  whitelisted). Multi-tool printers that aren't qualified print with their first tool.
- **Fixed before release:** the second material's preset-only values (flow ratio, volumetric
  speed, retraction) reached the engine as 0, giving overflowed extrusion values; per-material
  values now come from the resolved presets, and the multi-tool qualification was rerun.
- **Projects (schema 4)** keep plate materials, purge settings, object / part materials and
  material painting; recipes may carry materials. Older projects open unchanged.
- **Catalog 1.8.0-1:** 612 experimental variants (611 catalog documents + the reviewed SV06, which
  uses its built-in profile; this reconciles the earlier 596 / 595), 16 new multi-tool variants,
  and the corrected v2.7.1 counts: 195 `M600` and 16 `PAUSE` manual-change printers.

## 2.7.1 — Colour changes by height

- **Filament changes at chosen heights** on printers whose own profile pauses for a manual swap
  (`M600`, or Klipper `PAUSE`): add, recolour, name, move or remove them on Preview's layer rail;
  each is one undo step. The printer's own command is used — never tool commands — and only for
  printers whose profile says so (`docs/MULTI_MATERIAL.md`). Printers with vendor changer macros
  Spoolroom can't check get nothing (fails closed).
- **Checked in the G-code:** exactly one pause at each planned layer, nowhere else, and no tool
  command; verified on the real engine for the SV06 and four catalog printers.
- **Preview → Filament** colours each layer with its filament; **Budget → By colour** shows grams
  and cost per colour measured from the G-code, and the number of manual swaps; the download
  confirmation names each pause. Nothing is deducted from spools.
- **Projects (schema 3)** keep each plate's colour changes; older projects open unchanged. Lab and
  the slice fingerprint include them.
- **Catalog 1.7.1-1** records each printer's filament-change support (no qualification change).
- Automatic filament changers and multi-extruder printers aren't offered yet: none is qualified.

## 2.7.0 — Engine expansion

The slicing engine is Spoolroom's build `+spoolroom.2`: the same OrcaSlicer 2.4.2 with a second
bridge patch (engine model contract 2, `docs/ENGINE_CONTRACT.md`). Ordinary prints slice as before.
Multi-material and colour changes in Studio come in 2.7.1; this release ships the engine they use.

- **Prime tower placement from the real tower:** after slicing, the engine measures the tower's
  actual first layer (brim, stabilisation cone, rotation) and places it clear of the objects'
  real first layer (supports and brims included), excluded bed areas and the skirt, inside the
  printable area — or checks a position you chose. A tower that can't fit is refused with its
  size and the reason; Spoolroom's G-code bounds checks still apply to every move. (Before, the
  bridge sized the tower from another tower type's estimate and could print it off small beds.)
- **Material slots in the engine:** per object and per part, material painting, filament changes
  at chosen heights (the printer's own change command, no tool commands on single-extruder
  printers), and per-material temperature, flow and retraction.
- **Centre-origin beds:** the engine now places objects within the printable area's real
  bounds, so printers whose coordinates start below 0 are no longer excluded for that reason.
  None of the 23 candidates qualifies yet: each fails Spoolroom's safety checks on its own start
  G-code (no homing, no wait for the nozzle to heat, or a vendor-specific heating command).
- **Rollback:** the v2.6 engine (`+spoolroom.1`) stays published; redeploying v2.6.2 serves it.

## 2.6.2 — Stabilization

Five end-to-end checks that also failed on v2.5 were investigated one by one; three were real
defects, two were out-of-date or racy tests.

- **Fixed: Insights kept a geometry worker alive** after its panel was closed, and kept each
  removed model's geometry in it until the page closed. The worker now holds only the models on
  the plates, and stops when Insights is closed or the last model goes. Over repeated imports,
  clears, project reopens and plate switches, models, GPU memory and workers stay flat.
- **Fixed: "Arrange" didn't say why an object was left off the plate.** An object larger than
  the printable area now says so, with its size and the plate's.
- **Unsupported files:** the notice names the formats Studio opens (STL, OBJ, 3MF, G-code).
- **Tests:** the BOM-prefixed STL check waited for the wrong moment (the file imports correctly);
  the unsupported-format check expected an older wording. Both now wait for the import to finish.
- **Engine runtime note:** the Emscripten thread-proxying fix shipped in 2.6.0 is a backport of
  an upstream fix (emscripten-core/emscripten#26582), applied because the engine's Emscripten
  release predates it. The crash it addresses was not reproduced on Spoolroom's previous engine.

## 2.6.1 — Source references

- **Open source page:** the engine's corresponding source is listed in full — the source archive
  (OrcaWasm, OrcaSlicer, dependencies, Emscripten, unchanged), Spoolroom's patches with the built
  engine, and the build script, all at this version's tag — with both artifact checksums. The
  OrcaWasm link points at its pinned release tag. No change to the engine or to slicing.

## 2.6.0 — Advanced engine integration

The slicing engine is now Spoolroom's own build of OrcaWasm 2.4.2-patch29: the same OrcaSlicer
2.4.2 with one patch to the engine's bridge that exposes what OrcaSlicer already does
(`docs/ENGINE_CONTRACT.md`). Ordinary models slice exactly as before.

- **Objects with parts:** add parts, negative volumes (holes and cavities the engine cuts out),
  modifiers (settings that change only inside them) and support enforcers/blockers — boxes,
  cylinders, spheres, or another object you attach. Each is selected, moved, turned, scaled
  and undone like any object, copied with its object, and listed under it.
- **Settings for one object, part or modifier:** each change shows the plate's value, is marked,
  and can be reset. Only settings the engine applies at that scope are offered; precedence is
  plate < object < height range < part/modifier.
- **Settings by height:** ranges with their own infill, walls, shells, speeds or layer height.
- **Variable layer height, by hand:** a profile editor (drag to change, Automatic, Smooth, Reset)
  kept within the printer's limits; the engine refuses, rather than silently replaces, a profile
  it can't use.
- **Support and seam painting:** paint enforce/block or prefer/avoid on the model in the
  viewport; the brush stays on the connected surface facing you. Each stroke is one undo step.
  Preview can show where seams landed.
- **Projects** (schema 2) keep all of it; v2.5 projects open unchanged. Lab experiments freeze
  the plate's objects with their settings and painting; baseline comparison flags changes to them.
- **Engine:** built from the published corresponding source by `scripts/slicer/build-engine.sh`
  (patch in `engine/orcawasm/`, binaries in `engine/dist/`); requalified on every catalog
  printer. Without the patch the build matches OrcaWasm's release except two OCCT routines used
  only for STEP import. The previous engine remains the rollback target (v2.5.x).
- **Fixed in the engine runtime:** a rare crash during long slicing sessions (a race in
  Emscripten's thread proxying, fixed upstream after the version the engine uses; backported).
- **Fixed:** for some catalog printers the settings panel showed a different value from the one
  the engine used (bridge and ironing speeds written as percentages, support bottom interface
  layers, tree supports with the brim turned off). G-code was unaffected unless you changed
  those settings.

## 2.5.0 — Local projects and portable workspaces

- **Projects:** save a whole Studio workspace as a `.spoolroom` file — plates, models (geometry
  stored once, never base64), transforms, names, locks, support volumes, printer, material and
  process, custom settings, variable layer height, calibration plates and budget; optionally its
  slices and baseline. New, Open, Save (Ctrl/Cmd+S), Save as (Ctrl/Cmd+Shift+S), Rename,
  Duplicate, Export and Close from a compact name control in Studio's header, with an unsaved
  marker. Uses the browser's file picker where available, download and import otherwise. Packing
  runs in a worker. Schema and limits: `docs/PROJECT_FORMAT.md`.
- **Library and autosave:** saved projects are also kept in this browser (name, date, plates,
  objects, size; open, rename, delete). Opt-in autosave stores only what changed, in one
  transaction, and offers recovery after a refresh or crash; turning it off removes its data.
  No account, nothing uploaded.
- **Slices on reopening:** a stored slice is current again only when plate, settings, printer,
  material and engine all match, and its checks run again before download; otherwise slice again.
  Baselines and Lab results are never downloadable; opening a project records nothing.
- **Recipes:** share settings only, as a `.spoolrecipe` file or a link (carried in the URL
  fragment, never sent to a server); on import every change is checked against your printer and
  listed before you confirm.
- **Imports are untrusted:** schema versions, paths, sizes, decompression, geometry, settings and
  G-code are validated. OrcaSlicer 3MF projects still open as geometry only (not claimed as
  interop).

## 2.4.0 — Inspect, compare and optimize

- **Preflight:** one list per plate of what may go wrong, from Prepare's geometry and placement
  checks and, after slicing, the G-code checks. Each item is classed — must fix, geometry
  defect, risk, can't tell, note — explained in plain words with a suggested fix. **Show** selects
  the object, frames the region and highlights it (open edges, self-intersections, thin walls,
  overhangs); in Preview it jumps to the layer and marks the point. Nothing is scored, and
  passing checks isn't a promise that a print succeeds.
- **Budget:** Preview's material breakdown now covers walls, infill, top and bottom surfaces,
  supports and interfaces, brim/skirt/raft, purge and unlabelled extrusion in grams, shares and
  cost. Price, stock, reserve and a material budget are kept in this browser (a household spool's
  stock is used as is); remaining filament, shortfall, budget use and every plate's total.
  Estimates only: nothing is deducted or recorded.
- **Comparison baseline:** keep a slice as an immutable baseline, change settings, slice again:
  time, filament, cost, layers and supports side by side with absolute and percentage changes,
  the settings that changed, and caveats when geometry, plate, printer, material or engine
  differ. Switch the viewport between baseline and current at the same height and camera; the
  baseline is never downloadable. New Preview colour mode: layer height.
- **Spoolroom Lab:** vary one setting (infill density or pattern, walls, layer height,
  supports, support density, print speed) over a range or list; each candidate is a frozen
  settings snapshot, validated and sliced in turn by the real engine. Compare time, filament,
  supports, layers, cost and check status; a time-vs-filament scatter marks the candidates no
  other beats on both. Cancel, retry failures, inspect a candidate (sliced again, never
  downloadable) and apply one after confirming — the plate and the current slice are untouched.
- **G-code inspector:** imported files from OrcaSlicer, Bambu Studio, PrusaSlicer, SuperSlicer,
  Cura and others are described with each value labelled as in the file, read from the moves,
  an estimate, or not in the file; generic structure checks always, printer checks when you pick
  the printer. Imported files stay inspection-only.
- Engine unchanged.

## 2.3.0 — Guided calibration

- **Calibration tests** (empty Studio, the shape menu or the plate menu → “Add calibration
  test…”): temperature tower (blocks with pillars and a bridge), flow-rate staircase, and
  maximum volumetric speed (single-wall vase). Choose the range; the test gets a plate of its own.
- **Verified per-height changes:** the slice request carries structured steps (height, command,
  value; only M104, M221, M220), never G-code text. They are validated against the printer's
  limits (temperature, speed) before slicing, added to the printer's own layer-change template,
  and a new G-code check confirms each change happens once, at its height.
- **Reading and recording:** the plate shows how to read the print; choose the best block and
  apply it (nozzle temperature, flow ratio or maximum volumetric speed). The value is saved with
  your settings in this browser, and recent results are listed in the calibration dialog.
- A calibration plate prints with the test's own settings (e.g. uniform layers, vase mode for
  max flow) without changing yours; tilting the model or adding other objects is refused.
- Engine unchanged. Pressure advance and retraction tests remain deferred (firmware-specific
  commands or per-layer engine settings).

## 2.2.0 — Extended settings and variable layer height

- **Automatic variable layer height** (Custom › Quality): thinner layers on curved and shallow
  surfaces, thicker on steep ones, within the printer profile's layer limits, with a detail
  vs speed slider. Off by default.
- **About 50 more engine settings** in Custom, in the existing categories with search, changed
  markers and reset: wall generator, seam gap and scarf seam, ironing, bridge flow and angle,
  contour, hole and elephant-foot compensation, slicing resolution; top, bottom and internal
  solid patterns, infill direction, wall order, combined infill, five more infill patterns
  (adaptive cubic, lightning, 3D honeycomb, concentric, tri-hexagon); bridge, gap fill, small
  perimeter and internal solid speeds, per-feature accelerations (limited to the printer's
  maximum); brim type (incl. mouse ears) and gap, skirt height, raft gap and expansion; layer
  cooling slow-down; deretraction speed, Z-hop type, wipe, retraction on layer change; spiral
  vase and fuzzy skin. Recommended mode is unchanged.
- **New G-code check:** warns when a printed layer starts more than 1 mm above the previous
  printed layer with nothing below it (seen with open or self-intersecting meshes, with fixed and
  variable layers alike; supports fill such gaps and clear the warning).
- Variable layer height with organic tree supports is refused before slicing (the engine rejects
  the combination), with the fix named: uniform layers or another tree style.
- Verified on the engine: every new key is echoed in the G-code with the value chosen; variable
  layers give varying layer heights within the limits; ironing, fuzzy skin, spiral vase and
  brim ears change the toolpaths; the reviewed SV06 output is unchanged at the defaults. Engine
  unchanged. Arc fitting, sequential printing and pressure advance remain deferred.

## 2.1.0 — Advanced supports

- **Support enforcer and blocker volumes:** add a box or cylinder to an object from the
  inspector; move, turn and scale it like any object. Volumes are drawn translucent (green
  enforcer, red blocker), follow their object, are listed under it, and are never printed or
  exported. They reach the engine as modifier volumes in the object's own frame.
- **Where supports go:** "Wherever needed" or "Only in enforcer volumes".
- **More support controls** (Custom settings, shown only for the chosen support type): normal
  support shape (grid, snug) and expansion; tree style (organic, slim, strong, hybrid), branch
  angle, spacing, diameter, diameter growth and tree brim; interface pattern and spacing, bottom
  interface layers and bottom Z distance. Recommended mode is unchanged.
- **Preview:** "Supports only" isolates supports; the material breakdown splits support and
  support interface (from the toolpath).
- Verified on the engine: an enforcer over one arm of a test model produces supports only there
  (about half), a blocker removes them there, a volume never changes the printed object, and
  each new setting is echoed by the engine and changes the support toolpaths. Engine unchanged.

## 2.0.0 — Model editing and multiple plates

- **Cut** (tool palette, C): place and turn a cutting plane in the viewport (or pick a direction
  and position), preview one side, keep both parts or one, and lay parts on their cut faces. Cut
  surfaces are closed, so every part is a printable solid; an open model's cut is reported before
  it's applied. One undo step.
- **Split into objects** for models with separate pieces, keeping them exactly in place.
- **Mirror** across X, Y or Z, and **primitive shapes** (cube, cylinder, sphere, cone).
- **Arrange by real footprints:** round and concave parts nest closer; optional rotation;
  configurable gap; locked objects stay put; excluded bed regions respected; "Arrange onto more
  plates" moves what doesn't fit onto new plates. Nothing is placed off the printable area.
- **Multiple plates:** add, rename, duplicate, delete, switch, move objects between plates.
  Each plate keeps its own slice and G-code; editing one never outdates another. "Slice all
  plates" and "Download all plates" (a .zip of each validated G-code, unchanged, after the
  experimental confirmation).
- Phase 0 engine audit: docs/V2_CAPABILITY_MATRIX.md (what the engine supports today and what
  needs a bridge change). The engine is unchanged.

## 1.9.0 — Printer directory and discoverability

- **Printer compatibility directory** (/printers): every catalog model by manufacturer, with
  instant search; static pages per manufacturer and model with nozzles, build volume, firmware,
  materials and status — or why a model can't slice yet. "Slice for the …" opens Studio with
  that printer selected.
- **Search and sharing:** canonical URLs, sitemap, robots rules (private pages are noindex),
  Open Graph/Twitter metadata with a generated social card, and structured data.
- **Landing page:** updated for model preparation and custom printers, popular printers linking
  into the directory, and a short FAQ.
- Studio, the engine, catalog, G-code checks and accounts are unchanged.

## 1.8.0 — Model preparation

- **Overhangs view** (View menu): surfaces leaning past an adjustable threshold are tinted, live
  as objects rotate. Labelled as an estimate; the slicer's real supports appear in Preview.
- **Auto orient** (tool palette, O): compares candidate orientations by overhang area and
  estimated support volume, bed contact, height, stability and fit; Balanced, Fewer supports,
  More bed contact or Lower height. Preview, then Apply (one Undo step) or Cancel. Never rescales;
  presented as a geometric recommendation.
- **Print readiness** in the object inspector: holes, non-manifold and inconsistent edges,
  self-intersections, duplicate and degenerate faces, separate pieces, zero volume, plus
  estimated risks — overhangs, small bed contact, tipping, walls thinner than the nozzle — each
  marked Geometry or Estimate and linked to a fix (Auto orient, Repair, Overhangs, Support or
  Adhesion settings). Technical counts sit under Details.
- **Repair model:** welds near-coincident vertices (≤ 0.01 mm), removes degenerate and duplicate
  faces, makes normals consistent and fills simple holes, after showing what will change. Undo
  restores the original; what can't be repaired reliably is said so.
- All analysis runs in background workers on this device, with progress and cancel. The engine,
  printer catalog, G-code checks and export acknowledgement are unchanged.

## 1.7.0 — Custom printers and OrcaSlicer imports

- **Your printers** in the printer selector: create a custom printer from a similar catalog
  printer, edit it (size, origin, nozzle, filament, firmware, temperature and motion limits,
  retraction, start/end G-code), duplicate, export or delete it. Stored in this browser only.
- **OrcaSlicer import:** machine, process and filament presets (user presets included) and
  `.orca_printer` / `.orca_filament` / `.zip` bundles. Inheritance resolves against the pinned
  OrcaSlicer 2.4.2 presets; post-processing scripts and network upload settings are removed; a
  report lists what was imported, missing, left out and why, and whether it can slice.
- **Same safety rules:** custom and imported profiles pass the catalog's machine and template
  checks before slicing, and the same G-code checks on every slice. They are always
  experimental; ones that fail stay listed with the reason and can't be chosen.
- **Portable export** (`.spoolroom-printer.json`): the printer, print and material settings only.
- The catalog (589 configurations) and the engine are unchanged; the catalog adds a preset name
  index for resolving imports.

## 1.6.0 — Extended printer compatibility

The catalog grows from 519 to **589** printer + nozzle configurations (219 → 240 models, 38 → 41
manufacturers, all experimental); no previously offered printer was lost. The engine is unchanged.
- **One printable-area model** (`printableArea()`) for the plate, placement, arrange, bounds
  checks, the engine and the G-code checks: beds whose printable area is offset (Creality CR-10
  V3, CR-6 Max / SE, LH Stinger, OpenEYE Peacock V2) are supported. Travel may reach the axis
  origin the firmware homes to; printed lines stay inside the printable area.
- **Excluded areas** written as several rings in one list are read as separate areas, or as a
  frame around the printable area; one-string point lists (Qidi) are read correctly.
- **Machine temperatures:** temperatures a manufacturer's own start G-code sets (Snapmaker's
  ≥ 250 °C purge) count as within the machine's limits, under the 300 °C / 120 °C ceilings.
- **Skirt and brim stay on the bed:** a model too close to the edge for its skirt, brim or raft is
  reported before slicing (with a conservative margin), not only after.
- **Only nozzle-compatible print profiles** are offered (layer and first layer ≤ 80 % of the
  nozzle); printers with none say so.
- Deferred, with reasons in docs/PRINTER_COMPATIBILITY.md: centre-origin beds (the engine bridge
  only places objects at positive coordinates), multiple extruders, Bambu Lab job packaging,
  RepRapFirmware, and start G-code relying on undocumented commands.

## 1.5.0 — Unified Studio

One editor instead of two tools, and a landing page. The engine, printer catalog, generated
G-code, safety checks, rendering behaviour, accounting, authentication and database are unchanged.
- **Routes:** `/` is the new landing page; `/slice` is Studio; `/analyze` redirects to Studio
  (its household deep links still reach `/register`); `/dashboard` and `/open-source` as before.
- **One importer.** Choose or drop files without picking a tool: each file is recognised by its
  extension and confirmed by its first bytes. Models (STL, OBJ, 3MF) go onto the plate in Prepare;
  G-code opens in Preview. Mixed selections are handled together, and anything not opened is said.
- **One workflow navigation.** *Prepare* and *Preview* sit in the main bar (where Analyze G-code
  and Slice STL were); the plate's object count shows on Prepare.
- **Opened G-code is not a slice.** Preview shows the file's own statistics (time, filament with
  its density basis, layers, slicer) — no safety approval, comparison, slice-again or download.
  The prepared plate is kept, and *Plate slice* returns to the G-code sliced from it.
- **Landing page:** an introduction to the workflow, the printer catalog (read from the pinned
  index, marked experimental), local processing and open source. It loads none of Studio.

## 1.4.3 — Detailed rendering by default

The engine, generated G-code, printer profiles, safety checks, accounting and permissions are unchanged.
- **Detailed is the default** in the analyzer, the slicer's Preview and the household Studio; Fast
  stays available in the View menu.
- **No hard Detailed limit.** The device's segment count is now a recommendation: above it,
  *High-detail rendering* asks first (recommended and actual segments, how far above, and the
  geometry memory already loaded). *Render in detail* applies to that file — every layer and
  feature, a sampled preview reloaded in full, no automatic switch back to lines; *Cancel* keeps
  lines. A new file or slice asks again.
- **GPU failures are reported, not hidden.** A refused geometry upload (WebGL OUT_OF_MEMORY) shows
  what happened, keeps the model, slice and G-code, and offers Fast rendering with a lighter
  preview. Diagnostics lists WebGL errors after uploads.
- Verified with a 2.05-million-segment tree-supported slice: the G-code is complete (supports end
  at Z 118.24 mm, the model at 158.44 mm) and every layer renders in detail.

## 1.4.2 — Workspace refinement

A UI release from the design audit. The engine, printer catalog (all 519 variants), settings,
G-code generation, safety checks, export acknowledgement, accounting and permissions are unchanged.
- **One workspace:** switching Analyze G-code ⇄ Slice STL keeps the plate, printer, settings,
  generated G-code, Preview and the opened file. The hidden tool is detached and renders nothing.
  The Slice STL tab shows the object count. Nothing is stored; a reload clears both.
- **Result strip** replaces the capsule after slicing: time, filament, layers, the real check
  status, and printer · material · quality. Download G-code is the primary action; once the
  plate or settings change it is disabled and Slice again takes its place.
- **Vertical layer rail** with two thumbs (all, up to, one layer, range), a readout with Z and
  calibrated elapsed time, keyboard stepping (Shift moves both) and exact From/To entry. A compact
  playback bar sits under the model. Phones keep the previous controls.
- **Readiness:** the main reason Slice is unavailable is shown next to it and is clickable; the
  disabled button is neutral.
- **Inspector:** objects (with Export STL), a Transform block that follows Move / Rotate /
  Scale, collapsed details. Plate size, levelling and validation prints are now in the printer
  popover. In Preview: checks, current layer, material by feature, warnings; build, hash and
  performance under Details. Back to Prepare is replaced by the Prepare · Preview stages.
- **Tools:** one object palette (Lay flat replaces Place on face); camera presets, orthographic
  and a View menu (grid, volume, travel, bounds, quality or appearance) beside the orientation
  cube. Orbit, pan and zoom stay on the pointer.
- **Printer selector** grouped by model with nozzle chips and the plate size shown once;
  filters behind one control with a count; recents first; unsupported variants are never
  selectable and keep their reasons.
- Generated slices open in Features with an on-canvas legend; guest filament is neutral. The
  homepage offers Open G-code and Slice a 3D model, and the drop zone routes by file type.
- Sentence-case captions and more readable secondary text.

## 1.4.1 — Refined Studio

**The approved slicer-controls design in the real workspace (docs/SLICER_CONTROLS.md).** A UI
release: the engine, printer catalog, compatibility rules, setting mappings, G-code generation,
safety checks, export acknowledgement, accounting and permissions are unchanged.
- **Configuration capsule** in the Studio toolbar: printer · nozzle · material, then quality,
  infill, supports and adhesion, all read from the live settings. Each item opens its section
  and focuses its control; a badge counts changes from the preset. In Preview it shows the
  settings the G-code was sliced with, marked Sliced.
- **Machine popover:** recent printers and Browse all printers (the existing catalog
  selector, all 519 experimental variants), the model's other nozzles, and the materials its
  profile offers. Households pick their saved printer and spool here.
- **Print settings panel** floating under the capsule (≈ 420 px Recommended, ≈ 720 px
  Custom): it never resizes the canvas, stays inside the window, scrolls inside itself and
  closes on Escape or a click outside; the last view is remembered in this browser.
  - Recommended: quality preset (the printer's own presets) and layer height; infill density
    (slider and exact value), pattern, walls with their thickness, top/bottom layers with their
    thickness; supports and bed adhesion with only their own options shown when switched on.
  - Custom: all 56 engine settings in eight categories with search; inactive ones dimmed with
    the reason.
- **Modified marks** on the field, the section, the summary item and the count; each resets
  with mouse or keyboard. Quality presets, materials, nozzles, printers and Reset all say what
  they replaced, with **Undo**. Changing printer or process keeps your other changes.
- **Derived values follow the engine** (OrcaSlicer's line spacing and minimum shell thickness).
- **Simpler inspector:** objects, transform, plate and display, plus printer and slicing status.
- Responsive toolbar from 1024 px (labels give way first); the inspector starts collapsed below
  1280 px. Phones and tablets keep the existing sheet and restrictions.

## 1.4.0 — Universal public slicer

**Slice for a broad range of consumer FDM printers, still locally and without an account.**
- **Printer registry.** It is generated from OrcaSlicer v2.4.2's own printer profiles
  (docs/PRINTER_REGISTRY.md):
  - the import is pinned, deterministic and audited: checksums, provenance, resolved
    inheritance, the desktop app's compatibility rules, and detection of cycles, missing parents
    and malformed data;
  - every offered printer, material and print profile passed real test slices with the deployed
    engine, plus Spoolroom's safety checks;
  - 519 printer + nozzle combinations (219 models from 38 manufacturers) passed, out of 1001
    in the upstream profiles; results per printer, and the reason for every unsupported one, are
    in docs/PRINTER_COMPATIBILITY.md;
  - every catalog printer is **experimental**, and none is marked physically validated;
  - the SV06 keeps its reviewed profile and status.
- **Printer selector in Slice STL.**
  - Search, manufacturers on the left and printers on the right; one list on phones.
  - Popular and recent printers.
  - Filters for nozzle, build volume, firmware and compatibility. Unsupported printers can be
    shown, with the reason.
  - No new navigation item.
- **Per-printer slicing.**
  - The machine, process and filament presets are applied unchanged, plus only the settings you
    change.
  - Print profiles and materials (PLA, PETG, ABS, ASA, TPU, PA, PC) come from the printer's own
    presets. The density from the filament preset is used for estimates.
  - Where a preset value has no exact Spoolroom equivalent, the settings panel says so.
  - Changing the printer, profile or material makes the G-code outdated.
- **Dynamic build plate.** Its size comes from the chosen printer. Excluded bed areas are drawn
  and block slicing. Models are never rescaled.
- **Printer-aware G-code checks.**
  - Commands are checked against the firmware family (Marlin, Klipper) and the printer's own
    templates. Unknown commands block export.
  - Firmware start macros are reported.
  - Moves in excluded areas, or outside the bed, block export.
- **Only the slicer loads the catalog.** The homepage and the analyzer never load the catalog
  or the engine. `/slice` fetches the index only when the selector opens. Every catalog file is
  content-addressed and checked against its SHA-256.
- **Stored on this device only:** the chosen printer, recent printers, and process and material
  choices (`spoolroom.printer.v1`). Nothing is sent to Supabase, and no guest accounts exist.
- **Unchanged:**
  - the household app;
  - the slicing engine (same OrcaWasm build, so no new corresponding-source archive);
  - no database migration.
- **Not in this release:** custom printers, importing your own OrcaSlicer JSON, multi-material,
  Bambu Lab printers, and beds with a centre origin (docs/PRINTER_REGISTRY.md).

## 1.3.0 — Public Studio

**Analyze G-code and Slice STL, for anyone, without an account.**
- **`/` and `/analyze` (Analyze G-code):**
  - streaming parse and 3D toolpaths;
  - layers, playback, feature, speed and extrusion colouring, travel, Detailed mode;
  - time, filament, size and the slicer's metadata.
- **`/slice` (Slice STL):**
  - import models, then move, rotate, scale, duplicate and arrange them;
  - the SV06 slicing profile and print settings;
  - local OrcaWasm slicing with progress and cancellation;
  - Preview, and the experimental G-code download with its confirmation and hard safety blocks.
- **Everything runs in the browser.** Nothing is uploaded, no account or database record is
  created, and the tools don't contact Supabase at all. They keep working if it's unreachable.
- **One Studio, two contexts:**
  - guests get the same workers, parsers, renderer, engine, settings, safety checks and
    downloads as households;
  - only household mode has spools, registration and accounting (`src/studio/capabilities.ts`);
  - guests pick printers from a static, versioned catalog built from the existing profile
    definitions, with no database access.
- **A minimal top navigation:** the wordmark, the two tools, open source, and Sign in (or My
  Spoolroom). It's dark by default.
- **Routes:**
  - the household overview moved to `/dashboard`;
  - the analyse-and-register flow moved to `/register`, and old `/analyze?repeat=` and
    `/analyze?from=studio` links redirect there;
  - signing in lands on `/dashboard`;
  - every household route still requires sign-in, and no database permission changed.
- The public tools are cross-origin isolated and covered by the v1.2.2 cache repair. Phones
  analyze and prepare but never download the engine.
- Bandwidth and limits: docs/PUBLIC_STUDIO.md.

## 1.2.3

**G-code download from Studio (experimental for unvalidated printers).**
- After a successful slice, Preview has a **Download G-code** button. The file holds exactly
  the generated bytes Preview shows, with every slicer command and its metadata. It's named
  after the model or plate (`Bracket.gcode`, `Bracket and 2 more.gcode`) and is saved on your
  device: nothing is uploaded or stored.
- **Confirmation for unvalidated profiles** (SV06 + PLA is still unvalidated). Before the
  download, a confirmation shows:
  - printer profile and material;
  - nozzle and bed temperatures;
  - estimated time and filament;
  - layer count and model size;
  - the validation status, and every warning.

  You must acknowledge that the file isn't physically validated and that you'll review and
  supervise the print. The acknowledgement isn't a certification. Physically validated
  profiles skip the confirmation.
- **Hard blocks** still apply to every download: unsafe or firmware-changing commands,
  temperatures above the printer's limits, moves outside the machine, no homing or heating
  before extruding, out-of-date slices. New in this release, invalid numbers in coordinates or
  temperatures and corrupted or truncated output are blocked too. A blocked download lists
  what failed and what to change.
- Downloading never reserves filament, creates a job, or changes a spool or the ledger.
  Registering a print stays a separate action.
- The validation prints (first-layer patch, 20 mm cube) and their inspection sheets are
  unchanged.

## 1.2.2

**Fix: Studio couldn't import models or preview G-code in browsers that had used Studio before
1.2.0.**
- **Cause:** Studio runs its file processing in background workers that all start from one
  small bootstrap script. That script is identical in every build, so its URL never changes,
  and it is cached for a year. Version 1.1.0 served it without the cross-origin isolation
  header. Since 1.2.0, Studio is cross-origin isolated, and the browser refuses to start a
  worker from that old cached copy. Every model import and G-code preview then failed with a
  misleading "couldn't be read" message. Fresh browsers, including every automated test, were
  never affected.
- **Repair:** the first time Studio loads in a browser, Spoolroom clears this site's HTTP cache
  once (`Clear-Site-Data: "cache"`). Sign-in, settings and your files are untouched. A
  "Repair and reload Studio" action does the same on demand. No security header was relaxed.
- **Clearer errors:** file errors now name their category: unsupported format, invalid or
  truncated file, too large, the file processor couldn't start, parsing failed, not enough
  memory, or an unexpected error. A copyable diagnostic report holds the app version, browser
  capabilities, file type and size, processing stage and a sanitised technical detail, and
  never the file, its name or account data.
- **STL detection:** binary or ASCII is now decided by file structure. ASCII files with a byte
  order mark or in upper case are read correctly. Text that isn't an STL is refused instead of
  being read as garbage geometry.
- **Tests:**
  - an upgrade test that keeps one browser profile across versions;
  - a real-file corpus: Blender and OpenSCAD exports, binary and ASCII, including a model that
    needs repair;
  - real PrusaSlicer 2.7.2 and OrcaSlicer 2.4.2 G-code;
  - import and preview tests that assert geometry, layers and metadata.

## 1.2.1

**Local slicing activated (experimental, desktop Chromium).**
- The slicing engine (OrcaSlicer 2.4.2 via OrcaWasm `wasm-v2.4.2-patch29-multithreaded`) is
  served with the app. It's verified by SHA-256 in the browser and downloaded only when you
  slice.
- Its complete corresponding source is published as the release
  `engine-orcawasm-2.4.2-patch29-source`, and the licence texts of every component are served
  at `/licenses/engine/`.
- No new features. Physical validation is still pending: printer-ready download stays locked
  except for the two reviewed validation prints.
- Desktop Safari and Firefox are untested and may slice if they pass the runtime checks.
  Phones and tablets can't slice.

## 1.2.0

Model preparation and the print-settings workspace, with local slicing built in but switched
off in deployments until the engine's corresponding source is published: a build without the
engine shows "Local slicing is coming soon." and serves no engine files. Engine activation is
planned for 1.2.1.

**Model preparation (Studio → Prepare)**
- STL (binary/ASCII), OBJ and 3MF (geometry) import in a Web Worker, with hard size,
  triangle and archive limits, SHA-256 and mesh analysis (holes, flipped and non-manifold
  edges, components, volume).
- Move, rotate and scale numerically or with a gizmo; place on face, drop to plate,
  duplicate with shared geometry, arrange, measure; undo/redo; STL export.
- Plate checks: outside the volume, too tall, floating, bounding-box overlaps.

**Local slicing (experimental)**
- OrcaSlicer 2.4.2 compiled to WebAssembly (OrcaWasm `wasm-v2.4.2-patch29-multithreaded`):
  - pinned by SHA-256 and verified in the browser;
  - downloaded only when you slice;
  - runs in a Web Worker on a cross-origin-isolated page.
- An engine-neutral settings schema with Basic/Advanced views and PLA/PLA+/PETG/TPU/ABS/ASA
  and Fine/Standard/Draft presets. Settings are validated against the printer and the engine.
- Generated G-code is checked (homing, heating, bounds, forbidden firmware commands, layers,
  temperatures) and opens in Studio's preview. Slices can be compared.
- Registering a sliced print stores its settings (never the model or G-code), and History
  can restore them in Studio.
- **Physical-validation gate:**
  - printer-ready download stays locked until supervised test prints pass;
  - two reviewed validation prints (first-layer patch, 20 mm cube) can be downloaded after
    reading an inspection sheet.
- **Browser gating:**
  - desktop Chromium is supported;
  - other desktop browsers may slice if they pass the runtime checks, and are told it's
    untested;
  - phones and tablets can't slice and never contact the engine.

**Open source**
- Licensed AGPL-3.0-or-later.
- `/open-source` shows the version, the source link, the engine build and its corresponding
  source.
- The engine's complete corresponding source is a release of this repository. GMP and MPFR
  are signature-verified.
- The licence texts of every engine component are served at `/licenses/engine/`.
- A release check ties engine distribution to the published source.

**Database**
- `20261204000100_slice_config`: `submit_print` accepts optional, validated print settings
  for Spoolroom-generated G-code. No table or data changes.

## 1.1.0

- **Studio:** an interactive 3D G-code viewer.
  - Colour by material, feature, speed, layer or extrusion.
  - Layer ranges, Fast/Detailed rendering, picking, playback, bounds warnings.
  - Progressive loading with cancellation.
- Printer profiles with bed origin and validated build volume
  (`20261203000100_printer_profiles`).

## 1.0.0

- Households, invitations and roles; a double-entry filament ledger with equal, gram and
  percentage allocations.
- Membership-aware redistribution, transfers, requests, reservations, reconciliation by
  weighing, and purchase splitting.
- Local G-code analysis (Cura, PrusaSlicer, SuperSlicer, OrcaSlicer, Bambu Studio,
  Simplify3D, generic Marlin/Klipper). Only metadata and a SHA-256 are stored.
- Print queue and history, with source links and repeat printing.

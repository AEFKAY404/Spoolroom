# v2.x capability matrix and roadmap

Phase 0 audit of the pinned engine (OrcaWasm `wasm-v2.4.2-patch29-multithreaded`, one-slicer-api
0.7.0, OrcaSlicer v2.4.2) against the v2.x roadmap. Evidence: the engine's bridge source
(`bridge/slicer.cpp` in the corresponding-source archive), its capability document, and slices
on the real engine (Node, `tests/engine`), checking the generated G-code — not only that a key is
accepted.

## How Spoolroom drives the engine today

- `oneslicer_init` → `applyProfile("orca.profile-json" | "orca.native-json")` fragments: machine,
  process and filament presets, then Spoolroom's corrections and changed settings
  (`src/lib/slicing/engines/orcawasm/host.ts`, `mapping.ts`).
- `setObjects(blob, manifest)`: binary STL meshes, objects, instances (row-major matrices), one
  plate, `modifierVolumes: []`. One fresh session per slice.
- `slice({plateSelection: "all"})` → G-code asset + statistics; Spoolroom then parses, validates
  (`gcode-validate.ts`) and previews it.

**Key facts found:**

- `orca.native-json` accepts **every native OrcaSlicer config key**
  (`set_deserialize_strict`), so the whole print config is reachable. Unknown keys are
  silently skipped, so each new key must be proven by its echo in the G-code config block and by
  a change in the toolpaths.
- The manifest supports **several plates** and **support-enforcer / support-blocker volumes**.
- The bridge has session options for **adaptive layer height** (`adaptive_layer_height`,
  `adaptive_layer_height_quality`), which compute Orca's automatic profile.
- The bridge **rejects** face attributes (painting) and cannot represent negative volumes,
  parameter modifiers, per-object settings, height ranges or a manual layer-height profile.
  A native Orca `.3mf` loads, but is converted to the neutral manifest, which keeps only
  support enforcers and blockers; anything else fails explicitly.

## Experiments (tee overhang model unless noted; real engine, G-code inspected)

| Experiment | Result |
|---|---|
| Support blocker volume over the object | Support toolpaths 76 → 0; filament 1 900 → 1 089 mm. **Works.** |
| Enforcer volume, supports off | No support. Enforcers need supports on; manual-only mode to be verified with a partial enforcer (v2.1). |
| `adaptive_layer_height=1`, quality 0.2 (Suzanne) | Variable Z steps (0.03–0.17 mm). **Works** (automatic profile only). |
| `layer_change_gcode = {if layer_num == 20}M104 S205{endif}` | Exactly one `M104 S205` at layer 20. **Works**: an engine-supported way to change parameters by height (calibration). |
| `ironing_type=top`, `enable_arc_fitting=1`, `fuzzy_skin=external` | Ironing toolpaths appear; 148 G2/G3 arcs; config echoed. **Work.** |
| `spiral_mode=1` (cylinder) | One continuous outer wall. **Works.** |
| `brim_type=brim_ears`, `wall_generator=arachne` | Brim present; echoed. **Work.** |
| `print_sequence=by object` (two cubes) | Objects printed one after another. **Works**, but needs toolhead-clearance validation before exposure. |
| `faceAttributes` (seam) on a mesh | Rejected: "OrcaSlicer does not implement project face attributes". **Needs a bridge change.** |
| Two plates in one manifest | Two G-code assets, one per plate. **Works.** |

## Capability matrix

Categories: **A** in Spoolroom · **B** in the engine, not exposed · **C** in upstream Orca,
needs our WASM integration (bridge) · **D** needs engine changes beyond the bridge ·
**E** frontend geometry · **F** infeasible, unsafe or disproportionate now.

| Capability | Cat. | Interface / keys | Engine rebuild | Safety | Verify by |
|---|---|---|---|---|---|
| Cut with capped faces, keep sides | E | Plane clip + loop triangulation (three `ShapeUtils`) | No | Validate closed result | Unit: volumes add up, closed caps |
| Split into objects | E | Connected components (existing union-find) | No | — | Unit + E2E |
| Split into parts of one object | E→C | Parts as separate objects sliced together today; true multi-part objects need bridge | No (approx.) | — | — |
| Mirror X/Y/Z | E | Negative scale already handled in export (winding flip) | No | Winding | Unit |
| Primitives (cube, cylinder, sphere…) | E | Generated meshes | No | — | Unit |
| Mesh simplification | E | Quadric edge collapse | No | Never silently; explicit action | Unit: error bound |
| Arrange by footprint, rotation, exclusions, locks | E | 2D hull/raster packing | No | Never outside printable area | Unit |
| Multiple plates | E + B | One slice per plate (or engine multi-plate) | No | Per-plate validation | E2E |
| Negative volumes | **A** (v2.6) | role `negative-volume` → `NEGATIVE_VOLUME`; subtracted by the engine | Yes | — | Hole in toolpaths |
| Multiple parts per object | **A** (v2.6) | role `part` → `MODEL_PART` | Yes | — | One object, both parts |
| Boolean mesh editing (union / subtraction in Prepare) | E (lib) | Needs robust CSG (e.g. manifold-3d) | No | Validate result | Deferred: dependency review |
| Embossed / engraved text | E | Font outlines + extrusion (+ boolean for engrave) | No | Font licence | Deferred with booleans |
| Support enforcer / blocker volumes | **A** (v2.1) | `modifierVolumes`, matrix = inverse(object) × volume | No | Not printed (tested) | `tests/engine/supports.test.ts` |
| Tree / normal support parameters | **A** (v2.1) | `support_type`, `support_style`, `tree_support_branch_*`, `support_base_pattern`, `support_interface_*`, `support_top_z_distance`, `support_bottom_z_distance`, `support_object_xy_distance`, `support_expansion`, `tree_support_brim_width`… | No | Ranges | Echo + support length change |
| Support painting | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): `faceAttributes` `support` → `supported_facets` | Yes (bridge patch) | Per-triangle; cleared by cut/split/repair | `model-contract-check.ts` (enforce, block) |
| Support preview isolation | A/E | Existing feature mask in Preview | No | — | — |
| Adaptive layer height (automatic) | **A** (v2.2) | `adaptive_layer_height`, `_quality` | No | Min/max layer from process | Variable Z in G-code |
| Manual layer-height profile | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): `layerHeightProfile` → `layer_height_profile` | Yes | Printer min/max; refused, not replaced, when invalid | Z steps in G-code |
| Modifier meshes (regional settings) | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): role `modifier` + region `config` | Yes | Region keys only | Infill inside vs outside |
| Per-object settings | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): object `config` | Yes | Object + region keys | Walls per object in one G-code |
| Height-range modifiers | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): `layerRanges` → `layer_config_ranges` | Yes | No overlaps; region keys + layer height | Infill by height |
| Seam painting | **A** (v2.6) | Engine model contract 1 (docs/ENGINE_CONTRACT.md): `faceAttributes` `seam` → `seam_facets` | Yes | Preference, not a guarantee | Seam angle per layer; Preview seams |
| Extended quality/strength/speed/adhesion/cooling/travel settings | **A** (v2.2) | Native keys (e.g. `wall_generator`, `seam_gap`, `seam_slope_type`, `ironing_*`, `bridge_flow`, `xy_contour_compensation`, `elefant_foot_compensation`, `resolution`, `sparse_infill_pattern`, `infill_direction`, `wall_sequence`, `top_surface_pattern`, `*_speed`, `*_acceleration`, `brim_type`, `brim_object_gap`, `raft_layers`, `fan_*`, `slow_down_*`, `wipe`, `retract_*`, `z_hop_types`, `reduce_crossing_wall`…) | No | Machine limits; firmware-aware (pressure advance) | Echo + toolpath effect per group |
| Arc fitting | **B** | `enable_arc_fitting` | No | Validator must bound arc extents, not only endpoints | Bounds test with arcs |
| Spiral vase, fuzzy skin | **A** (v2.2) | `spiral_mode`, `fuzzy_skin*` | No | — | Toolpaths |
| Sequential printing | **B** | `print_sequence=by object`, `extruder_clearance_*` | No | **Needs clearance/collision validation** | Deferred until validated |
| Calibration models | **A** (v2.3) | Generated meshes | No | Existing checks | Unit |
| Per-height parameter changes (temperature tower, etc.) | **A** (v2.3) | `layer_change_gcode` conditionals (`{if layer_z >= …}`) | No | Commands within reviewed set; temperatures within limits | Verified: M104 at the right layer |
| Pressure advance / max flow calibration | B | Firmware-specific commands (`M900`, `SET_PRESSURE_ADVANCE`) | No | Firmware-aware allow-list | Later |
| Extra Preview colour modes | **A** (v2.4: layer height) | G-code modal state (temperature, fan, width, layer time) | No | Label derived vs recorded | Unit on parser |
| Slice comparison | **A** (v2.4) | Keep result + settings snapshot | No | Baseline never exportable as current | E2E |
| Local projects, autosave, recipes | **A** (v2.5) | Versioned `.spoolroom` format, IndexedDB library and autosave | No | Untrusted import; slices current only on matching fingerprint and engine | Unit + E2E |
| Orca 3MF project round-trip | C/F | Engine exports projects; settings/annotations beyond manifest not preserved; 3MF opens as geometry only (docs/PROJECT_FORMAT.md) | — | — | Not claimed |
| Multi-material / multi-extruder | **C/D** | `extruderId` per object exists; tool changes, wipe tower, flush volumes, per-extruder validation | Likely | Tool-change validation | Final milestone |
| Bambu job packaging, RRF/Repetier, centre-origin beds | C/D | Bridge placement limit (objects must be at ≥ 0); firmware dialects | Yes | Firmware-aware | Final milestone |

## Roadmap (reordered from the audit, with market-research additions)

Engine-free work first; every change that needs the bridge is grouped into **one** engine
milestone instead of several rebuilds. Spoolroom Connect (printer connectivity) and AI features
stay on hold.

1. **v2.0 Model manipulation and plates** (E) — released.
2. **v2.1 Supports** (B) — released.
3. **v2.2 Extended settings** (B) — the audited native keys in Custom; automatic variable layer
   height; ironing, fuzzy skin, spiral vase.
4. **v2.3 Guided calibration** (E + B) — released: guided calibration workflows (generated test models,
   verified per-height changes through layer-change templates, step-by-step reading of the
   result) and manual result recording into local profiles.
5. **v2.4 Preview, preflight and comparison** (A/E) — released: visual preflight inspection with clickable
   geometry warnings (jump to the problem in the viewport); material budgeting with support
   waste and cost breakdowns; slice comparison; **Spoolroom Lab** — automated slicing
   experiments that vary settings and compare the results; universal cross-slicer G-code
   inspection (Preview and checks for G-code from other slicers, labelled by confidence).
6. **v2.5 Projects and recipes** (E) — released: local projects, library, autosave and
   recovery, shareable recipes (`docs/PROJECT_FORMAT.md`). Still to schedule: deterministic
   Print Intent presets (a stated goal — e.g. strong, fast, visual — mapped to fixed, documented
   setting changes, never inferred); shareable print recipes (settings + intent as a versioned,
   validated file); interactive visual explanations of slicing settings in Custom.
7. **v2.6 Engine milestone** (C) — released: one bridge extension and rebuild for face attributes (support
   and seam painting), parameter modifiers and negative volumes, per-object settings, height
   ranges and manual layer-height profiles — with a new corresponding-source archive and
   requalification.
8. **v2.7 Multi-material and machine expansion** (C/D) — v2.7.0 engine expansion and v2.7.1
   colour changes by height and v2.7.2 automatic multi-material printing released (qualified multi-extruder printers and filament changers, material palette and assignment,
   material painting, prime tower and purge, purge-waste optimisation in Lab).
Execution order from v2.9 (revised December 2026). Version identifiers are planning references
and are kept for now; actual releases may be renumbered sequentially when they ship. No previously
agreed functionality is dropped: it is regrouped below.

9. **v2.9 Platform expansion** (E) — in progress: offline use (installable app, cached engine and
   profiles), broader browser compatibility, touch-friendly tablet workflows.
10. **v2.11 + v2.12 Experience & Spoolroom Learn** (E) — one major milestone combining the former
    v2.11 Experience refinement and v2.12 Spoolroom Learn; see
    [Experience & Spoolroom Learn](#v211--v212--experience--spoolroom-learn-planned):
    - interactive visual explanations of slicing settings;
    - deterministic **Print Intent** presets (a stated goal mapped to fixed, documented setting
      changes, never inferred) and shareable intent + settings recipes;
    - a command palette and keyboard shortcuts;
    - UI and UX refinement;
    - mascot-guided onboarding, animated mascot sprites and contextual guidance;
    - curated interactive lessons with beginner, intermediate and advanced learning paths;
    - isolated practice workspaces and hands-on challenges using actual Studio tools;
    - learning progress kept locally;
    - contextual troubleshooting and educational content.
11. **v2.13 Advanced geometry tools** (E): cut connectors, alignment pins, dovetails and joints;
    boolean operations; embossed and engraved text; advanced mesh manipulation — on a reviewed
    CSG library (licence, size, lazy loading).
12. **v2.8 Printer compatibility expansion** (D) — deferred until after advanced geometry tools:
    Bambu-specific print-job packaging (only with a validator for its machine commands),
    RepRapFirmware and Repetier, circular and irregular build plates, additional extrusion tools
    (four- and five-tool printers), and the remaining printer qualification
    (`docs/V2_7_AUDIT.md`).
13. **v2.10 Interoperability** (E): STEP/STP import (only if the CAD kernel's licence, WASM size
    and accuracy are all acceptable), advanced 3MF project interoperability with other slicers,
    additional G-code formats.
14. **v2.14 Performance, benchmarks and physical qualification** (A/D) — the final consolidation
    milestone: performance work against published benchmarks; supervised physical prints to move
    printers from experimental to physically validated.

All work keeps the existing principles: local-first processing, account-free public tools,
open-source obligations (corresponding source, licences), free infrastructure only, and every
existing safety check and hard block.

Spoolroom Connect (printer connectivity) and AI features stay on hold throughout.

### v2.11 + v2.12 — Experience & Spoolroom Learn (planned)

One milestone: the experience refinements (formerly v2.11) and optional, non-intrusive education
built on Studio's real tools (formerly v2.12). Roadmap only: no implementation yet.

**Mascot:** the duck mascot's visual direction is approved. Its character assets, outfits, sprites
and animations are being developed separately by the project owner; this project integrates the
approved assets when they are delivered and never generates a replacement or alternative mascot.

0. **Experience refinement** — interactive visual explanations of slicing settings; deterministic
   Print Intent presets and shareable intent + settings recipes; a command palette and keyboard
   shortcuts; UI and UX refinement across Studio.

1. **Mascot-guided onboarding** — the approved duck mascot (animated sprites, outfits and
   contextual guidance from the delivered assets); first-time onboarding;
   interactive product tours that progress when the user performs the real action in Studio;
   contextual guidance; replayable and skippable tours; a setting that turns mascot guidance off
   entirely; progress kept locally, without an account.
2. **Spoolroom Learn / Academy** — a curated library of interactive 3D-printing lessons with
   beginner, intermediate and advanced paths; lessons that teach Spoolroom's own tools; built-in
   practice models; isolated practice workspaces that never modify the user's projects;
   interactive settings explanations; hands-on challenges; real slicing experiments; completion
   by performing the action; learning progress saved locally.
3. **Proposed curriculum** — first print and Studio navigation; importing and preparing models;
   walls, infill and layer height; supports and adhesion; orientation and arrangement; cutting,
   splitting and multiple plates; mesh analysis and repair; support and seam painting; modifier
   meshes and negative volumes; per-object settings and variable layer height; printer and
   material calibration; multi-material printing; Preflight and troubleshooting; Spoolroom Lab,
   Budget and slice comparison; G-code inspection; local projects and recipes.
4. **Contextual education** — optional first-use guidance for advanced tools; context-sensitive
   links to the relevant lesson; visual explanations of slicing parameters; troubleshooting
   lessons linked from Preflight warnings; guided experiments that show real printing
   trade-offs on the real engine.
5. **Architecture** — deterministic scripted interactions (no AI); lessons built on actual Studio
   capabilities; versioned, maintainable lesson content; appropriately licensed practice models;
   lesson assets and mascot animations lazy-loaded; reduced-motion respected; education optional
   and non-intrusive; local-only processing and account-free public access preserved; no paid
   infrastructure.

Booleans, negative volumes and text need a robust CSG library; they follow once one is reviewed
(licence, size, lazy loading), and negative volumes need the engine milestone or a baked boolean.

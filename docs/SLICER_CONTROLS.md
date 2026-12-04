# Print settings controls (v1.4.1)

The approved slicer-controls design (prototype at `/lab/slicer-controls`, development builds
only; screenshots in `docs/design/slicer-controls/`) integrated into the real Studio. It is a UI
change: the engine, the printer catalog, compatibility rules, setting mappings, G-code
generation, safety checks, the experimental export acknowledgement, accounting and permissions
are unchanged. The same components serve the public `/slice` workspace and the household Studio;
the capability boundary (src/studio/capabilities.ts) decides what each one shows.

## Components

| File | What it is |
|---|---|
| `src/studio/slicing/controls.tsx` | `Seg`, `Switch`, `NumField`, `Stepper`, `ModMark`, `Select`, `Reveal`, `RangeSlider` and the four summary glyphs, adapted from the prototype |
| `src/studio/slicing/settings-ctl.ts` | The controller interface: one object built from the live settings that every view reads and changes |
| `src/studio/slicing/settings-panel.tsx` | `ConfigControl` (toolbar capsule), `MachinePopover`, `SettingsPanel` (floating) and `SettingsBody` (Recommended / Custom; also used in the phone sheet) |
| `src/studio/slicing/use-slicing.tsx` | Builds the controller from the real state: presets + per-field changes, quality presets or the catalog printer's processes, materials, nozzles, Undo |
| `src/lib/slicing/settings/derived.ts` | Wall thickness and top/bottom shell layers as OrcaSlicer computes them; the field groups behind each summary item |

`FIELDS`, `SECTIONS`, `QUALITY_PRESETS`, `MATERIAL_PRESETS`, `validateSettings` and
`ORCA_SETTINGS_SUPPORT` are used as they are. Custom lists `FIELDS` filtered by
`ORCA_SETTINGS_SUPPORT.supported` (56 today: the count is computed, not hard-coded), with enum
options filtered by the engine's accepted values.

## One settings object

- Settings = the preset (SV06 quality preset + material, or the catalog printer's resolved
  process/filament presets) + the person's changes. A change equal to the preset is dropped, so
  "modified" always means "differs from the preset".
- The capsule, Recommended and Custom all read `settings` and write through `setField`; nothing
  keeps a copy. The engine request is built from the same object.
- Choices that replace values say so in a toast with **Undo**, which restores the whole
  previous state (settings and, on /slice, the printer choice):
  - quality preset: its layer heights, walls and top/bottom layers;
  - material: its temperatures, flow and cooling;
  - another nozzle: also the line widths;
  - another printer: its own presets; the current material is kept when the printer offers it;
  - Reset all.
  Everything else the person changed is carried over (before v1.4.1 a catalog printer, process
  or material change silently started from its presets again).

## Derived values (OrcaSlicer v2.4.2)

- **Walls:** outer edge to the inner edge of the innermost loop. Neighbouring lines of width w
  at layer height h are spaced `w − h·(1 − π/4)` apart (`Flow::rounded_rectangle_extrusion_spacing`);
  the first inner wall sits ½(outer + inner spacing) inside the outer one
  (`PerimeterGenerator`). Shown to 0.1 mm: SV06 Standard is ≈ 1.2 mm, not the naive 1.32 mm.
- **Top / bottom:** with a non-zero count, layers are added until the minimum shell thickness is
  reached (`PrintObject::discover_vertical_shells`); a count of 0 turns the shell off. The bottom
  on the plate includes the first layer. Shown to 0.01 mm with "raised to N layers" when the
  minimum adds layers.

## Behaviour

- The panel and the machine popover are rendered into `<body>`, fixed under the capsule: no
  toolbar, inspector or timeline can clip or cover them; they never resize the canvas; they stay
  8 px inside the window and scroll inside themselves. 72 px at the bottom stay free for the
  Undo toast.
- Escape closes the open surface (a number field uses Escape to revert its draft first; the
  Custom search uses it to clear). A press outside closes it; presses in the capsule retarget it.
  Focus returns to the control that opened it.
- Each summary item opens Recommended at its section and focuses the section's switch, its
  selected option, or its first field.
- Recommended / Custom is remembered in this browser (`spoolroom.settings-view.v1`, a
  per-device convenience); settings stay in `spoolroom.slicing.v1` as before. Nothing is sent
  anywhere.

## Responsive toolbar

The design's breakpoints were the starting point. The capsule sits in a size container, so its
labels give way to the room it actually has: the household toolbar carries a back link and an
extra mode that the public one doesn't, and fixed viewport breakpoints cut its printer name off.

| Room for the capsule | Capsule |
|---|---|
| ≥ 750 px | Summary labels (`Infill 15%`), full printer model |
| 590–749 | Icon + value (`15%`, `Off`, `Skirt`), full printer model |
| 545–589 | Short printer name (`SV06`) |
| < 545 | Short printer name, layer height without the preset's name |

Around the capsule, by window width:

| Width | Toolbar |
|---|---|
| ≥ 1560 px | Plate name shown (public slicer) |
| ≥ 1440 | Export STL labelled; household back link and the unavailable Print mode labelled |
| ≥ 1180 | Import and "Slice plate" labelled |
| 1024–1179 | Import icon only, "Slice" |
| < 1024 | The existing phone/tablet workspace: the sheet has Plate / Print settings, with the same Recommended and Custom views inline |

Measured: the public capsule shows labels from about 1310 px and the full model name down to
1100 px; the household capsule fits without truncation from 1024 px. The inspector starts
collapsed below 1280 px.

## Inspector

Prepare's inspector holds objects, transform, build plate and display, then **Printer** (the
slicing profile, levelling, Experimental status, Change) and **Slicing** (what blocks a slice,
warnings, the engine download, attribution). Validation prints for the reviewed SV06 sit there
too. Preview's inspector is unchanged.

## Deviations from the prototype

- **No pre-slice drawing of supports, skirt, brim or raft.** The prototype draws them as
  illustrations; Spoolroom has no honest pre-slice estimate, so the viewport is unchanged and
  Preview shows the engine's real toolpaths after slicing.
- **Wall thickness** uses the engine's overlapping line spacing (≈ 1.2 mm) rather than the
  prototype's sum of widths (1.32 mm).
- **Quality presets** are the printer's own: the SV06's Draft / Standard / Fine, or a catalog
  printer's upstream processes (up to 20; more than five appear as a list instead of a
  segmented control).
- **Machine popover:** the printer list holds the current and recent printers (one row per
  model) plus Browse all printers; households see their saved printers and choose the spool
  there.
- **Readiness** (what blocks a slice) moved to the inspector's Slicing section; the toolbar
  Slice button carries the first reason as its tooltip.
- **Saved settings** (named presets for the reviewed SV06) are at the end of Custom.
- Section-level "Modified · Reset" appears on every Recommended section, not only Quality.
- The Undo toast is centred in the window rather than the canvas, so it is never under the panel.
- **Responsive labels follow the capsule's own width** (container queries) instead of fixed
  window widths, so the household toolbar never cuts the printer or material off.

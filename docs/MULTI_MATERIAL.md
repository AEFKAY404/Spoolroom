# Multi-material (v2.7.1)

Code: `src/lib/slicing/multi-material.ts`, `src/lib/printers/registry/classify.ts`
(`filamentChangeOf`), engine model contract 2 (`docs/ENGINE_CONTRACT.md`).

## Printer capability modes

Each printer's own `change_filament_gcode` decides what Studio offers. Modes are never treated as
equivalent.

| Mode | What the printer's profile says | Studio offers | Catalog 1.7.1-1 |
|---|---|---|---|
| **Manual changes** | one extruder; the change template is the printer's own `M600` (Marlin, or a Klipper `M600` macro) or Klipper `PAUSE`, optionally followed by extrusion-only priming | filament (colour) changes at chosen heights | 210 `M600` + 17 `PAUSE` variants (qualified ones only are selectable) |
| **One filament** | one extruder, no change template | nothing extra | the rest of the single-extruder printers |
| **Unverified** | anything else: moves, vendor macros for automatic changers (Creality CFS, QIDI box, Elegoo, Co-Print, Blocks), template logic | nothing (fails closed) | ~50 variants |
| **Automatic changer / several extruders** | — | not offered yet: no such printer is qualified | 0 |

Spoolroom never assumes a firmware supports `M600`: only the printer's own profile can say so.

## Colour changes by height

- On the layer rail in Preview (while it shows this plate's slice): **+ Filament change here**
  adds a change before the top layer shown; each change is a marker you can recolour, name, move
  to the current layer or remove. Every edit is one undo step and marks the slice out of date.
- The engine gets one filament per colour — the plate's own material for all of them, so
  temperatures, flow and retraction don't change — with manual changes (the printer's own command,
  never `T` commands), no prime tower and no purge into the print: the printer's own
  filament-change routine purges.
- Per-object or painted multi-material isn't offered on manual-change printers (one pause per
  layer would be impractical); the engine supports it for when automatic changers qualify.

## Checks

- **Request:** the printer must be a manual-change printer; heights above the first layer, in
  order, within the build height; at most 14 changes; not on calibration plates.
- **G-code:** with a plan, the printer's pause command must appear exactly once at each planned
  layer and nowhere else, and any tool command fails (`gcode-validate.ts`, check `tool-changes`).
  Without a plan nothing changed.
- **Verified on the real engine** (`scripts/slicer/color-change-check.ts`): the reviewed SV06 and
  four qualified catalog printers (Klipper `PAUSE` ×2, Klipper `M600`, Marlin 2 `M600`): one pause
  per planned layer, no tool commands, every other safety check passes; filament per colour
  parsed from the G-code adds up to the engine's total; a plan that doesn't match the file fails.

## Preview, Budget, download

- **Filament** colour mode: each layer in the colour loaded at its height; the legend lists the
  colours and the number of manual swaps.
- **Budget → By colour:** grams (and cost with a price) per colour, measured from the G-code
  (`; MANUAL_TOOL_CHANGE` markers), plus the number of swaps. Nothing is deducted from spools;
  the household's print registration already asks for manual weights when a file changes filament.
- **Download confirmation** names each pause and its height.
- **Projects:** schema 3 stores each plate's colour changes; schema 1 and 2 projects open
  unchanged. Lab experiments keep the plate's colour changes; the slice fingerprint includes them.

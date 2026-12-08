# Multi-material (v2.7.1 colour changes, v2.7.2 automatic multi-material)

Code: `src/lib/slicing/multi-material.ts`, `src/lib/printers/registry/classify.ts`
(`filamentChangeOf`), engine model contract 2 (`docs/ENGINE_CONTRACT.md`).

## Printer capability modes

Each printer's own `change_filament_gcode` decides what Studio offers. Modes are never treated as
equivalent.

| Mode | What the printer's profile says | Studio offers | Qualified (catalog 1.8.0-1) |
|---|---|---|---|
| **Several tool heads** | two or more nozzles, each with its own heater; plain `T<n>` tool changes (IDEX/IDRE, dual heads, tool changers with an empty `change_filament_gcode` and no `toolchange_gcode`) | materials per object, per part and painted; prime tower and per-change prime volume | 16: Volumic EXO42 / EXO65 / SH65 IDRE, MyToolChanger ×3, Snapmaker U1 ×4, WonderMaker ZR Ultra / Ultra S ×6 (Flashforge Creator 5 and RatRig V-Core 4 IDEX fail homing / heat-wait checks and stay single-material) |
| **Automatic changer** | one nozzle fed by several lanes (`single_extruder_multi_material`) | the same, with flush volumes | 0: every changer in the catalog uses a vendor macro (CFS, ChromaSet, `_SP_SET_PURGE`, …), and unknown macros are never whitelisted |
| **Manual changes** | one extruder; the change template is the printer's own `M600` (Marlin, or a Klipper `M600` macro) or Klipper `PAUSE`, optionally followed by extrusion-only priming | filament (colour) changes at chosen heights | 195 `M600` (194 catalog + reviewed SV06), 16 `PAUSE` |
| **One filament** | one extruder, no change template | nothing extra | 320 |
| **Unverified** | anything else: moves, vendor macros (Creality CFS, QIDI box, Elegoo, Co-Print, Blocks), template logic, copy / mirror modes | nothing (fails closed) | 65 |

Physical tool heads and single-nozzle changers stay separate classes (`toolArchitecture` in
`classify.ts`): a changer is never treated as a multi-extruder printer or the reverse. A
multi-tool printer that isn't qualified for several materials prints with its first tool only.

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

## Automatic multi-material (v2.7.2)

- **Materials panel** (Prepare → Materials, qualified printers only): one row per loaded material
  (colour, type, nozzle temperature, name; `T0`, `T1`… on tool-head printers), up to the tool
  count. Compatibility notes are deterministic (temperature spread, material pairs that bond
  poorly); Spoolroom never promises adhesion between materials.
- **Assignment:** each object or printable part chooses its material in its own panel; painting
  (**Paint materials**, the v2.6 painting tool) puts faces on another material. Every change is
  one undo step. Unassigned objects print in material 1.
- **Engine input:** every per-filament value is sent once per material from the fully resolved
  presets (see *Finding* below), per-material temperatures with OrcaSlicer's variant index keys,
  `filament_map` (material *i* → tool *i*), prime tower on, tower placed automatically from its
  real footprint or fixed.
- **Purge settings:** tower on/off, width, placement; on tool-head printers the prime volume per
  tool change (OrcaSlicer `prime_volume`); on changers the flush multiplier and purging into infill
  or support. Measured on the real engine (EXO42 IDRE, two 20 mm cubes): flush multiplier and
  purging into infill change nothing on a tool-head printer — OrcaSlicer applies flush volumes to
  single-nozzle changers only — so Studio and Lab offer each setting only where it acts. Prime
  volume 20 mm³ instead of the profile's 45 mm³ halved the tower purge (2014 → 1019 mm).
- **Checks:** request (qualified printer, materials 1…N, slot only on objects and parts, valid
  temperatures and purge values) and G-code (every `T` names a tool the printer has; each tool
  heats before it extrudes; each tool's temperature equals its material's; every value is a
  plausible number). A tower that would leave the printable area is refused by the engine.
- **Preview → By material** colours each move by the tool printing it; **Budget → By material**
  gives model, support and purge grams and cost per material, the purge share and the tool-change
  count, measured from the G-code (purge the engine puts into infill or support counts as that
  part). **Comparison** adds purge, tool changes and each material. **Lab** compares purge
  settings on the real engine (prime volume, tower width; flush settings on changers) and applies
  one to the plate as one undo step.
- **Projects (schema 4)** keep plate materials and purge settings, object / part materials and
  material painting; schema 1–3 open unchanged. **Recipes** may carry the materials (applied only
  on a printer qualified for that many).
- **Verified on the real engine:** `scripts/slicer/multi-material-check.ts` (one object per
  material, a part, painting, purge comparison, off-bed tower, refusals, single-material slice
  unchanged) and `tests/e2e/multi-material.spec.ts`.

### Finding: zero flow for the second material (fixed before release)

Building the per-material vectors from Spoolroom's own changed settings only left preset-only
values (flow ratio, maximum volumetric speed, retraction) with one entry; on a multi-extruder
printer OrcaSlicer remaps those per filament and filled material 2 with 0. Its walls came out with
overflowed extrusion values (`E-92233720368547.75808`) and its time estimate overflowed. Two
fixes: the vectors are built from the resolved presets, and the validator now rejects any value no
real move has (a relative extrusion over 1 m, an absolute one over 10 km, a coordinate over
1 km). The multi-tool qualification was rerun after the fix.

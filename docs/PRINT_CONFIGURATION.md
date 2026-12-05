# Print configuration (Phase 2B)

How print settings are defined, presented, validated and handed to the slicing engine.
Code: `src/lib/slicing/settings/` (schema, presets, validation) and
`src/lib/slicing/engines/orcawasm/mapping.ts` (engine mapping).

## Principles

- **One engine-neutral schema.** Every setting has:
  - an id, a section and a label;
  - a one-line description;
  - an explicit unit: mm, mm/s, mm/s², °C, %, mm³/s, g/cm³, °, layers, loops or × (flow);
  - a hard range and a step, plus "integer" where it applies;
  - an optional dependency (`activeWhen`, with the reason shown when inactive).
- **Nothing unchecked reaches an engine.**
  - `validateSettings` checks types, ranges, enum values and cross-field rules first.
  - The adapter then sends only the native keys it maps, and refuses non-finite numbers.
- **Nothing is shown that the engine ignores.**
  - Each engine declares the settings and enum values it supports. The UI only offers
    those, and validation rejects anything else.
  - For OrcaWasm, `tests/engine/config-effects.test.ts` proves each mapped key is applied:
    it reads it back from the G-code's config block. It also proves that representative
    changes alter the toolpaths.
  - This is the gap that let Cura WASM silently ignore infill in Phase 2A.
- **What's shown is what's used.** The preset's upstream profile fills only settings
  Spoolroom doesn't expose. Every exposed setting is written explicitly.
- **Versioned.** `PrintSettings.version` (currently 1) is checked before use, so settings
  saved by another version are refused rather than misread.

## Sections and fields

Basic mode shows the fields marked **B**; Advanced shows everything, with search.

| Section | Fields |
|---|---|
| Printer | (read-only) profile, nozzle, bed, firmware, levelling note; spool selection |
| Filament | **Material (B)**, nozzle temperature, first-layer nozzle, bed temperature, first-layer bed, flow ratio, maximum volumetric speed, filament diameter (from spool), density (from spool) |
| Quality | **Layer height (B)**, first-layer height, default / outer wall / inner wall / infill / top surface / support line widths, seam position |
| Strength | **Walls (B)**, top layers, bottom layers, minimum top and bottom thickness, **infill density (B)**, **infill pattern (B)**, infill/wall overlap |
| Speed | outer wall, inner walls, infill, top surface, first layer, travel, supports, print acceleration (0 = firmware) |
| Supports | **Generate supports (B)**, **style: normal / tree (B)**, **only from the build plate (B)**, overhang threshold, pattern, line spacing, interface layers, top Z distance, XY distance |
| Bed adhesion | **None / skirt / brim / raft (B)**, skirt loops and distance, brim width, raft layers |
| Cooling | minimum fan, maximum fan, no fan for the first N layers, overhang and bridge fan |
| Advanced | retraction length, retraction speed, Z hop, avoid crossing walls |

**Extended settings (v2.2)** are defined in one table (`src/lib/slicing/settings/extended.ts`):
native key, section, range, SV06 default (the value the reviewed SV06 chain already resolved to,
so its G-code is unchanged), catalog fallback, and when the setting applies. They appear only in
Custom. Automatic variable layer height is a bridge session option (`adaptive_layer_height`,
`_quality`): not echoed, so its test checks the layer heights in the G-code instead; it is sent
explicitly for every printer so what the panel shows is what the engine does. Per-feature
accelerations are limited to the printer's maximum. Not exposed: arc fitting, sequential
printing, pressure advance (docs/V2_CAPABILITY_MATRIX.md).

**Infill patterns offered for OrcaWasm:** grid, lines, rectilinear, gyroid, cubic,
honeycomb, triangles, cross hatch, adaptive cubic, lightning, 3D honeycomb, concentric and
tri-hexagon.
- Each was sliced and its native name confirmed.
- OrcaSlicer calls "zig-zag" `rectilinear`.

**Support density.** It is exposed as *line spacing (mm)*, the engine's actual setting
(`support_base_pattern_spacing`), rather than as a percentage the engine doesn't have.

## Validation

**Errors block slicing:**
- **Field values:** type, range or integer violations, and unknown enum values.
- **Engine support:** an enum value the engine doesn't support.
- **Nozzle limit:** layer height or first-layer height above 80 % of the nozzle (0.32 mm for
  0.4).
- **Line width vs layer height:** any line width narrower than 1.2 × the layer height.
- **Filament:** diameter not the printer's 1.75 mm.
- **Printer limits:** nozzle above 300 °C or bed above 100 °C (SV06 manual); print
  acceleration above the profile's 1000 mm/s².
- **Cooling:** minimum fan above maximum.
- **Plate:** an object outside the plate, below it, floating, or taller than 250 mm.
- **Mesh:** a mesh that isn't the full imported one.

**Warnings are advisory:**
- **Layer height** outside the SV06 profile's recommended 0.07–0.25 mm (for example 0.28 mm).
- **Unusual line widths** for the nozzle.
- **Temperatures** outside the material's usual range (check the spool label).
- **Commanded speeds above 80 mm/s** (including the default 150 mm/s travel). The SV06 start
  G-code sets `M203 X80 Y80`, so the printer doesn't move faster. Commanded speed is not
  achieved speed.
- **Volumetric flow** above the material's maximum, for each feature: width × layer height ×
  min(speed, 80 mm/s). The warning says the engine will slow those lines, and roughly to what.
- **Open top or bottom:** no top or bottom layers and no minimum thickness.
- **Supports:** a top Z distance under half a layer.
- **Bounding boxes** that may overlap (from Prepare's plate checks).

## Printer profile: original Sovol SV06

`SV06_SLICING` in `presets.ts`:

| | Value | Source |
|---|---|---|
| Build volume | 220 × 220 × 250 mm, origin front-left | Sovol SV06 manual; OrcaSlicer `printable_area`/`printable_height` |
| Nozzle / filament | 0.4 mm / 1.75 mm | Orca profile |
| Extruder | direct drive, one extruder | manual |
| Firmware / flavour | Marlin (stock) / `marlin` | Orca `gcode_flavor`; manual |
| Temperature limits | nozzle ≤ 300 °C, bed ≤ 100 °C | manual |
| Machine limits | 80 mm/s X/Y, 1000 mm/s² extruding (normal mode) | Orca `machine_max_*`, emitted as `M201/M203/M204/M205` |
| Layer height window | 0.07–0.25 mm | Orca `min/max_layer_height` |
| Retraction | 0.5 mm @ 30 mm/s | Orca machine profile |
| Homing / levelling | `G28`, then `M420 S1` loads the saved mesh; park with `G27 P2` | Orca start/end G-code, verbatim |
| Start / end G-code | upstream, unchanged | OrcaSlicer v2.4.2 `Sovol SV06 0.4 nozzle.json` (SHA-256 pinned) |

Spoolroom doesn't write its own start or end G-code.

**Printer match.** A printer saved in Spoolroom is matched to this profile by model or name
containing "SV06".
- The SV06 Plus (300 × 300 × 340) and the ACE models are **excluded**: they are different
  machines.
- Bed size, height, origin and nozzle are compared with the profile; **any conflict blocks
  slicing**, with the mismatch spelled out.
- Printers without a reviewed profile can't be sliced for.

## Material presets

Slicing parameters come from OrcaSlicer's generic library (OrcaFilamentLibrary v2.4.2), with
the SV06 limits applied. **Diameter and density always come from the selected physical
spool**, never from a preset.

| Material | Nozzle (first / rest) | Bed (first / rest) | Fan min–max | Flow | Max flow | Notes |
|---|---|---|---|---|---|---|
| PLA | 220 / 220 | 55 / 55 | 100–100 % | 0.98 | 12 mm³/s | Generic PLA |
| PLA+ | 220 / 220 | 55 / 55 | 100–100 % | 0.98 | 12 mm³/s | No generic PLA+ upstream: Generic PLA values; **use your spool's label** |
| PETG | 255 / 255 | 80 / 80 | 20–100 % | 1.00 | 10 mm³/s | Generic PETG |
| TPU | 240 / 240 | 35 / 35 | 100–100 % | 1.00 | 3.2 mm³/s | Generic TPU (the engine slows down a lot, as intended) |
| ABS | 260 / 260 | **100** / 100 | 10–80 % | 0.926 | 12 mm³/s | Upstream first-layer bed is 105 °C, above the SV06 limit, so 100 °C here; enclosure recommended |
| ASA | 260 / 260 | **100** / 100 | 10–80 % | 0.926 | 12 mm³/s | as ABS |

- **Choosing the material.**
  - Selecting a spool picks the material from the spool's name (`materialFromName`: PLA+,
    PETG, TPU/TPE, ASA, ABS, PLA, matched conservatively).
  - If the name isn't recognised, the user chooses the material.
  - If the user has chosen a different material than the spool's, Studio says so and offers
    to switch. Changing spool never silently overwrites the user's customisations.
- **Bed surface.** The SV06 ships with a PEI spring-steel sheet. Bed temperatures are sent as
  OrcaSlicer's "Textured PEI Plate" values; only the plate-type key that is active matters.

## Quality presets (0.4 mm nozzle)

| Preset | Layer | First layer | Walls | Top / bottom |
|---|---|---|---|---|
| Fine | 0.12 mm | 0.20 mm | 3 | 7 / 6 |
| Standard | 0.20 mm | 0.24 mm | 3 | 5 / 5 |
| Draft | 0.24 mm | 0.24 mm | 2 | 4 / 4 |

Everything else (widths, speeds, supports, adhesion) comes from the upstream "0.20mm Standard
@Sovol SV06" values, with two deliberate deviations:
- **Adaptive layer height off**, so the layer height chosen is the one printed.
- **Support line spacing 2 mm.** Upstream's 0.2 mm makes near-solid supports; 2 mm is
  OrcaSlicer's common default.

Draft stays within the profile's 0.25 mm maximum. 0.28 mm is allowed, with a warning.

## Presets, resets and persistence

- **Changing a setting.** It shows a "changed" dot, a per-field reset, a per-section reset
  (Advanced) and **Restore preset defaults**.
- **Choosing a quality preset** replaces any customisation of the fields that preset sets.
- **User presets** are named snapshots of quality + customisations: save, apply, delete.
- **Where they're kept.** They are stored with the current choices in this browser's
  `localStorage` (`spoolroom.slicing.v1`, up to 20 presets).
- **What they hold.** Settings only: no geometry, no spool data, no file names.
- **Read-back is untrusted.** Unknown keys, wrong types and invalid enum values are dropped
  when presets are read back.
- **No migration.** No database table was needed. Moving presets to the household later is
  possible: the schema is versioned.

## Comparing slices

After each slice Studio keeps a summary (no G-code), up to 8 per session.
- **What a summary holds:** Spoolroom's estimate, time, layers, filament per feature group
  (supports, adhesion), the engine's figures, and the settings.
- **The comparison panel** shows the change from the previous slice:
  - filament (g and %), time, layers and support;
  - the settings that changed (for example "Infill density 15% → 30%").
- **Measured example** (20 mm cube, PLA, Standard): 15 → 30 % infill raised the estimate
  from 4.4 g to 5.3 g (+22 %) and the time from 26 to 32 min. The E2E test checks this
  flow.

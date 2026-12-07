# v2.7 capability audit: multi-material and printer expansion

Audit before implementation (December 2026). Engine: the v2.6 build
(`wasm-v2.4.2-patch29-multithreaded+spoolroom.1`, contract `spoolroom.model.v1`). Measurements
come from real slices on that engine (`scripts/slicer/mm-probe.ts`), not from the request.

## 1. Terms Studio must keep apart

| Term | Meaning | OrcaSlicer |
|---|---|---|
| **Filament slot** | A logical material (1…N) with its own type, colour, temperatures, flow, retraction, cost. What an object, part or painted face is assigned to. | one entry in every `filament_*` vector; object/volume `extruder` (1-based, 0 = default) |
| **Physical extruder** | A nozzle with its own heater (IDEX, tool changer, dual-nozzle head). | `nozzle_diameter` length, `extruder_offset`, `filament_map` (slot → extruder) |
| **Single-nozzle changer** | One nozzle, several filaments fed in turn (MMU, AMS-style, ERCF). Every change unloads, loads and purges. | `single_extruder_multi_material = 1`, ramming, `flush_volumes_matrix` |

A slot is never a physical extruder: on a changer N slots share one heater; on a dual-nozzle
printer slots are mapped to extruders.

## 2. What the shipped v2.6 engine already does (no rebuild)

Probe: two 20 mm cubes, cube A on slot 1, cube B on slot 2, PLA red 230 °C / PLA blue 240 °C.

| | Single nozzle (changer) | Two extruders |
|---|---|---|
| Tool changes in the G-code (`T0`/`T1` lines after start) | 50 | 50 |
| Prime/wipe tower extrusion | yes (`;TYPE:Prime tower`) | yes |
| Per-slot temperature in the G-code | `M104 S230` / `S240` at each change | `M104 S230 T0`, `M104 S240 T1` |
| Engine statistics: length by slot | 5,557 / 5,567 mm | 1,350 / 1,358 mm |
| — of which prime tower | 4,822 / 4,568 mm | 521 / 462 mm |
| — flush into infill/objects | 0 / 0 | 0 / 0 |
| Engine statistics: `toolChanges` | **0 (wrong)** | 50 |

Findings:

- **Per-object slot assignment works today:** the project manifest's `objects[].extruderId`
  (upstream one-slicer-api, 1-based). Studio has never sent it.
- **Filament vectors work** when every per-slot key is sent as an array of N.
- **Per-slot temperature, flow and retraction need OrcaSlicer's variant index keys**
  (`filament_self_index`, `filament_extruder_variant`, `filament_map`). Without them the engine
  silently uses slot 1's value for every slot (verified: 230/240 became 230/230). Studio must
  always send them, and a check must compare each slot's temperature in the G-code with the
  request.
- **Engine statistics can't be trusted for tool-change counts** (0 on a changer with 50 changes).
  Studio already parses the G-code; tool changes, per-slot extrusion and purge are counted from
  it and cross-checked against the engine's per-slot lengths.
- The prime tower dominates waste on a changer (~85 % of filament here, for two small cubes).
  Budget must show it as its own line.

## 3. What needs an engine rebuild (bridge patch, contract `spoolroom.model.v2`)

| Capability | Why | Change |
|---|---|---|
| **Slot per part** (a part/modifier on a different material) | The v2.6 patch refuses `extruder` at every scope (deliberately, until v2.7). | Allow `extruder` (integer 1…N) on part volumes only; refuse it on modifiers, ranges, negative volumes. |
| **Material painting** | The bridge accepts the `material-slot` semantic but the v2.6 patch refuses all but support/seam. | Paint `mmu_segmentation_facets` from a u8 per triangle (0 = object's slot, 1…N = slot), with the same triangle-count guard as support/seam painting. |
| **Support-interface material** | `support_interface_filament` / `support_filament` are plate (print) keys: possible today through the plate settings, but the v2.6 refusal list must not block them, and slot range must be checked. | Validation only (no new engine logic). |
| **Centre-origin beds** (12+4+3+2 variants) | The bridge's footprint check takes the bed as 0…max of the printable area. | Use the printable area's real bounds. Not multi-material, but the same rebuild. |

One rebuild, one requalification of all 589 configurations, one corresponding-source update.
Ordinary single-material slices must stay byte-identical except the timestamp (as in v2.6).

## 4. Printer expansion, ranked

| Group | Variants unlocked (catalog 1.6.0-1) | Feasibility | Safety risk | Verdict |
|---|---|---|---|---|
| 2-extruder printers | up to 126 | Engine already slices; needs validator for multi-tool state, per-extruder offsets/temperatures, standby temps | Medium: wrong tool offset or a cold tool extruding | **v2.7, experimental**, after the validator work |
| Single-nozzle changers on single-extruder printers (MMU-style) | no new printers; enables multi-material on existing ones | Engine already slices | Medium: ramming/unload sequences come from upstream templates | **v2.7, experimental** |
| Centre-origin beds | 21 | Bridge fix in the planned rebuild | Low (coordinates validated against the area) | **v2.7** (rebuild) |
| 4–5 tool heads | 27 | As 2-extruder | Higher (tool changers, docking) | Later |
| Bambu job packaging (`.gcode.3mf`) | 48 | Engine already writes plate G-code + MD5 + slice info | **High**: AMS (`M620`/`M621`) and calibration commands the validator rejects today; Bambu firmware behaviour undocumented | Separate milestone (v2.8); never without a validator for those commands |
| RepRapFirmware / Repetier | 33 (flavor) | Engine supports the flavors; validator needs per-firmware command tables | Medium (different temperature/fan semantics) | v2.8 |
| Circular / irregular beds | 7 | Placement, arrange and validator need polygon beds | Low | v2.8 |
| M211/M206 in templates | 7 | Would need allowing endstop/offset changes | High | Stay excluded |

## 5. Safety validation for multi-tool G-code (must exist before any multi-material download)

- Every `T<n>` refers to a configured slot/extruder; no `T` beyond N.
- No extrusion on a tool whose heater hasn't reached a target above its minimum (per tool on
  multi-extruder, the shared heater on a changer).
- Each slot's print temperature in the G-code matches the request (catches the variant-key fallback).
- Prime tower and purge moves stay inside the printable area and outside excluded areas.
- Tool changes per layer ≤ slots; count matches Studio's own count of `T` lines.
- Per-slot extrusion > 0 exactly for the slots that have assigned geometry (painting included).
- All existing single-extruder checks still apply. The single-extruder rule (`T` lines fail) stays
  for printers with one slot.

None of the current hard blocks is relaxed; new printers enter as experimental.

## 6. Project format

Schema 3: `materials[]` (slot id, name, type, colour, temperatures, flow, retraction, cost, spool
link), `entity.slot`, `volume.slot`, `paint.material` (u8 per triangle). Schema 1/2 projects open
as one slot, unchanged. Older apps refuse schema 3 with a clear message (as today).

## 7. Plan

- **v2.7.0 — Multi-material on the current engine (no rebuild):** filament slots, per-object
  assignment, single-nozzle changers and 2-extruder printers (experimental), prime tower and flush
  settings, per-slot temperatures/flow/retraction with variant keys, support/interface material,
  multi-tool validation, Preview by slot, Budget/Lab/comparison per slot (model, support, purge,
  waste %, cost, shortage, tool changes; never deducting inventory), project schema 3.
- **v2.7.1 — Engine rebuild (contract v2):** slot per part, material painting (compact palette on
  the v2.6 painting tool), centre-origin beds; full requalification.
- **v2.8 — Further printers:** Bambu job packaging, RepRapFirmware/Repetier, polygon beds, 4–5 tools.

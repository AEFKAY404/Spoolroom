# Engine model contract 1 (v2.6)

Spoolroom's slicing engine is OrcaWasm 2.4.2-patch29 (OrcaSlicer 2.4.2) with one Spoolroom patch
to its bridge (`engine/orcawasm/spoolroom_model_patch.py`). The patch exposes model features that
OrcaSlicer already implements — it adds no slicing algorithms and doesn't change the upstream
engine. Ordinary models slice exactly as before; the engine advertises the contract as the
capability `spoolroom.model.v1`, and the app refuses to send any of it to an engine that doesn't.

## Request

One one-slicer-api 0.7.0 project manifest per plate (`src/lib/slicing/engines/orcawasm/mapping.ts`),
with these optional additions. Every key is checked (unknown keys are refused, as before).

| Where | Field | OrcaSlicer |
|---|---|---|
| `objects[]` | `config` — object settings (native keys) | `ModelObject::config` |
| `objects[]` | `layerRanges[]` — `{min, max, config}`, object Z in mm, no overlaps | `ModelObject::layer_config_ranges` |
| `objects[]` | `layerHeightProfile` — z, height pairs from 0 to the object's top | `ModelObject::layer_height_profile` |
| `modifierVolumes[]` | `role`: `part`, `negative-volume`, `modifier`, `support-enforcer`, `support-blocker` | `ModelVolumeType` |
| `modifierVolumes[]` | `config` — region settings of a part or modifier | `ModelVolume::config` |
| `meshes[]` | `faceAttributes[]` — semantic `support` or `seam`, `u8`, one value per triangle: 0 none, 1 enforce/prefer, 2 block/avoid | `supported_facets`, `seam_facets` |

Volumes are placed in their object's frame (matrix = inverse(object) × volume). Painted geometry
is sent as its own mesh, with its paint.

## Scopes and precedence

Lowest first: **plate settings < object < height range (inside its interval) < part / modifier
(inside the volume)**; where modifiers overlap, the later one wins (OrcaSlicer's order).

| Scope | Accepted |
|---|---|
| Object | OrcaSlicer's object and region settings |
| Part, modifier | region settings |
| Height range | region settings and `layer_height` |

Never at any scope: extruder or filament assignment (multi-material is v2.7). Studio offers a
smaller, reviewed set (`src/lib/slicing/scopes.ts`): infill density and pattern, walls, top and
bottom layers, wall/infill/top speeds; objects also layer height, supports on/off, support
threshold and seam position. The app sends settings as the difference between the plate's
settings with and without the override, so presets and corrections stay identical; a change that
would touch a plate-wide key is refused.

## Refusals (never ignored)

- a setting outside its scope, an unparsable value, an unknown role or field;
- overlapping height ranges, a range outside 0 ≤ min < max ≤ 10 m;
- painting on anything but a printable part, values above 2, a length that isn't one per
  triangle, or a mesh whose triangle count changed on import (degenerate triangles) — paint is
  never moved onto other faces;
- a layer profile that doesn't start at 0, end at the object's top, start with the first layer
  height or stay within the printer's limits (OrcaSlicer would silently replace it; the bridge
  reports why instead). A manual profile overrides automatic variable layer height for its object.

## Studio rules

- Painting belongs to triangle indices of the object's full-resolution geometry. It stays through
  move, rotate, scale and mirror; cut, split and repair clear it (Undo restores). Height ranges
  and layer profiles stay with mirror X/Y; mirror Z flips ranges and resets the profile.
- Changing any of this marks only that plate's slice out of date. Lab freezes the plate's objects
  (with all of the above) when an experiment starts; baseline comparison flags these changes.
- Projects store all of it (schema 2, `docs/PROJECT_FORMAT.md`).

Verified on the real engine by `scripts/slicer/model-contract-check.ts` (toolpaths, not the
request): negative volumes cut holes, modifiers change infill only inside them, per-object wall
counts in one G-code, height ranges, Z steps of a manual profile, support enforce and block
painting, seam painting, multi-part objects, and each refusal.

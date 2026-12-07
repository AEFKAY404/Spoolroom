# Spoolroom projects (`.spoolroom`, schema 1)

Since v2.5 a Studio workspace can be saved, reopened and shared as a file. Everything happens in
the browser: no account, no server, no upload.

## File layout

A ZIP archive (stored, no compression):

| Entry | Content |
|---|---|
| `project.json` | The description below |
| `geometry/<n>.f32` | One mesh asset: triangles as little-endian Float32, 9 numbers each. Stored once however many objects use it; no base64 |
| `gcode/<n>.gcode` | Optional: plate slices and the comparison baseline |

`project.json` (`src/lib/project/format.ts`, type `ProjectV1`):

- `format: "spoolroom-project"`, `schema: 1`, `app`, `name`, `created`, `modified`
- `workspace`: `plates` (id, name, optional calibration plate parameters), `activePlate`,
  `objects` (id, name, asset, plate, position/rotation/scale, visibility, lock, optional
  support-enforcer/blocker role and parent)
- `assets`: name, source format and file name, SHA-256, source unit and offset, triangle count,
  geometry path
- `printer`: `default`, a `catalog` id (with process and material), a `custom` profile (added
  to this browser only after confirming), or a `household` printer by name only
- `settings`: quality preset and the person's changes (variable layer height included); cleaned
  again when applied
- `budget` (price, stock, reserve), optional `slices` and `baseline`
- `extensions: {}` — reserved for the engine milestone (support and seam painting, modifiers,
  negative volumes, per-object settings, height ranges, multi-material). Unknown content is ignored.

Never included: sign-in tokens, account or household identifiers, household records, credentials.

## Versions and migrations

`migrate()` brings older schemas up to the current one (schema 1 is the first). A project from a
newer Spoolroom is refused with a message to update, never half-read.

## Opening untrusted files

Limits: 600 entries, 512 MB per entry, 1.5 GB total, compression ratio ≤ 250, 12 M triangles,
1000 objects, 100 plates, 300 MB of G-code. Paths must match `geometry|gcode/<name>.f32|gcode`;
every field is type- and range-checked; geometry must be finite, within ±1 km and exactly
`triangles × 36` bytes. Settings go through the same validation as the settings panel; machine
commands and embedded G-code are never run or trusted. Nothing is fetched and no script runs.
Packing and unpacking run in a worker.

## Slices on reopening

A stored slice becomes current again only if its fingerprint (plate geometry and placement,
settings, printer, material, calibration) and the engine id, version and build all match what
Studio would slice now; the G-code checks then run again before download is offered. Otherwise
the plate is shown as out of date and must be sliced again. The baseline and Lab results are
never downloadable. Opening a project deducts no filament and registers nothing.

## Library, autosave and recovery

**Save** also keeps a copy in this browser's project library (IndexedDB: stores Blobs, and a
multi-store transaction commits completely or not at all; OPFS was not needed). Autosave is
opt-in: a few seconds after a change it writes the small workspace description plus any geometry
not stored yet, in one transaction, then drops geometry no longer used. After a refresh or
crash, Studio offers to restore or discard it. Turning autosave off removes its data. Without
storage (private windows, blocked site data) files still save and open.

## Recipes (`.spoolrecipe` and links)

A recipe holds settings only: printer and nozzle compatibility, material and process, the
changes, a name, notes and the engine version. Links carry it in the URL fragment
(`#recipe=…`, compressed), which browsers never send to a server. On import, each change is
validated against the selected printer and listed before you confirm.

## OrcaSlicer 3MF projects

Not supported as projects. A 3MF (Orca's included) opens as **geometry only**; Orca's plates,
settings, painting and modifiers are not read, and Spoolroom does not write Orca projects. A
faithful round trip needs the engine-integration milestone and is not claimed.

# Printer registry

The public slicer (`/slice`) slices for printers from a catalog generated from OrcaSlicer's own
printer profiles. Everything happens in the browser: there's no account, no server slicing, and no
upload. This document covers how the catalog is built, what "experimental" means, the safety
model, and how to add printers. The per-printer results are in
[PRINTER_COMPATIBILITY.md](PRINTER_COMPATIBILITY.md), which is generated.

## Statuses

| Status | Meaning |
|---|---|
| **Unsupported** | Not offered. The reason is shown in the selector ("Include unsupported"). |
| **Experimental** | Every test slice the harness ran for this printer and nozzle produced G-code that passed Spoolroom's safety checks. Downloads need the experimental acknowledgement. |
| **Physically validated** | Only with recorded supervised prints (docs/PRINTER_VALIDATION.md). Nothing sets this automatically, and no catalog printer has it. |

A status belongs to one printer + nozzle (one upstream machine preset). Materials and print
profiles are offered per printer only where their own test slice passed. Counts never include
aliases or untested variants.

The original Sovol SV06 keeps its reviewed profile (`SV06_SLICING`), its quality presets and its
validation prints exactly as before. It stays experimental.

## Pipeline

All three steps are deterministic: the same inputs give byte-identical outputs.

```
OrcaSlicer v2.4.2 source archive (pinned SHA-256; the same archive as the engine's corresponding source)
  │  npm run profiles:import    scripts/profiles/import.ts
  ▼
profiles/catalog/import.json    every machine, process and filament preset, resolved; candidates + reasons
public/profiles/orca-2.4.2/f/   upstream files needed, exact bytes, named by their SHA-256
  │  npm run profiles:harness   scripts/profiles/harness.ts  (real slices with the deployed engine)
  ▼
profiles/catalog/harness-*.json results per slice (no timings, so reruns are comparable)
  │  npm run profiles:publish   scripts/profiles/publish.ts
  ▼
index + detail files            content-addressed in public/profiles/orca-2.4.2/f/
src/lib/printers/registry/pinned.ts   the index's SHA-256, compiled into the app
docs/PRINTER_COMPATIBILITY.md
```

`npm run profiles:build` runs import and publish from the committed harness results. It
recreates `public/profiles/` (gitignored, like the engine) byte for byte, so a deployment can be
built from a clean checkout plus the corresponding-source archive. `next.config.ts` refuses a
Vercel build that ships the engine without the pinned index.

### Import (`scripts/profiles/import.ts`)

- **Input:** only the pinned archive. Its SHA-256 and the hash of its profile tree must match
  `src/lib/printers/registry/upstream.ts`.
- **Each vendor index:** every listed file is loaded and hashed. Malformed JSON, missing files,
  unsafe paths, duplicate names and name mismatches are findings, and any finding fails the import.
- **Inheritance:** resolved as the desktop app resolves it. Cycles and missing parents are
  reported. Filament parents fall back to `OrcaFilamentLibrary`.
- **Compatibility:** uses the desktop rules on the *resolved* preset:
  - `compatible_printers` wins;
  - otherwise `compatible_printers_condition` decides, using the small grammar upstream uses
    (anything unparsed counts as incompatible);
  - processes come from the machine's own vendor only;
  - filaments come from the vendor and the library.
- **Material choice per printer:**
  - the order is the machine's default filament, then the vendor's generic preset, then the
    vendor's own, then explicitly listed presets;
  - the library's `Generic X @System` is used as a fallback for PLA, PETG and TPU only;
  - ABS, ASA, PA and PC need the vendor's own preset (PTFE-lined hot ends).
- **Candidate rules.** A machine is a candidate only if it has all of the following:
  - one extruder;
  - Marlin, Marlin 2 or Klipper firmware;
  - a rectangular printable area at non-negative coordinates (front-left origin, or offset
    like a CR-10 V3's 5, 5): every part of Studio reads it through `printableArea()`;
  - a build height and at least one process whose layer and first-layer heights are at most
    80 % of the nozzle (only those are offered);
  - G-code templates free of commands that change persistent printer state (M500, M502, M211,
    M206 and others; see `FORBIDDEN` in `scripts/profiles/lib/classify.ts`);
  - templates free of lines that aren't commands;
  - an excluded bed area, if any, that is a readable shape.

  Bambu Lab machines are excluded: their G-code relies on proprietary job packaging and the
  AMS. Every rejection is recorded with its reason.
- **Excluded areas:** a list holding several closed rings is split into them. Separate simple
  rings are separate excluded areas; the whole bed followed by an inner rectangle (a frame, as on
  the Kobra 3) makes that rectangle the printable area. Anything else becomes the box around it,
  never smaller than upstream's area; if that box would cover more than a quarter of the bed, the
  printer is unsupported. The engine always gets upstream's own list.
- **Temperatures:** the limit is the filament's range and the settings, plus literal temperatures
  the machine's own templates set (Snapmaker heats to 250 °C to clean the nozzle), never above
  300 °C nozzle / 120 °C bed.

### Harness (`scripts/profiles/harness.ts`)

The harness slices with the same `OrcaHost` and engine build that the browser worker runs:

- every candidate: a 20 mm cube with every material it offers, and with every compatible
  process;
- each model's representative nozzle (the one closest to 0.4 mm): first-layer patch, two
  objects, thin wall, overhang with supports, near the bed corner, a setting change, and an
  oversize object that must be refused.

Each slice is checked for:

- the validator: no failure;
- no unresolved template placeholder;
- estimates present;
- every numeric preset value the engine echoes equals the preset's, after the engine's own
  normalisation (`effectiveProcess`: obsolete keys and percentages, a negative ironing angle,
  and the minimum G-code resolution of 0.001 mm);
- every setting the panel shows equals what the engine used.

Run it in shards and resume after an interruption:

```bash
npm run profiles:harness -- --shard 1/4 --resume
```

A model whose representative fails any scenario is unsupported at every nozzle.

To rerun only some printers (after fixing the harness or the validator), give the rerun its own
tag and merge it into the shard results; each rerun slice replaces the same slice:

```bash
npm run profiles:harness -- --shard 1/4 --out fix --only '^(Prusa MK4 0.4 nozzle|Prusa MINI 0.4 nozzle)$'
npm run profiles:merge -- fix
```

## In the app

- **Loading:**
  - the homepage and the analyzer never load the catalog;
  - `/slice` loads the index (0.44 MB, 46 KB compressed) only when the printer selector opens, or when a
    remembered printer has to be resolved;
  - choosing a printer loads its detail file and its upstream preset files (about 8–11 KB
    compressed for a K1, MK4 or Q1 Pro);
  - every file is checked against its SHA-256 (`src/lib/printers/registry/client.ts`), and the
    worker loads files through the same function.
- **Settings:**
  - the panel shows the presets' own values, derived by `deriveSettings`;
  - the engine gets the unchanged upstream presets, plus only the groups of settings the person
    changed (`catalogSettings`), plus two documented corrections: extrusion mode and bed surface;
  - where a preset value has no exact Spoolroom equivalent (an automatic brim, an infill pattern
    the panel doesn't offer, an automatic line width), the panel says so, and the profile's
    value stays in effect until that setting is changed.
- **Printer, profile and material:**
  - each change makes a new slicing profile id;
  - the G-code is outdated until sliced again;
  - customisations reset, since they belonged to the previous presets.
- **Limits:**
  - nozzle: the filament preset's recommended range, at most 300 °C unless the vendor's own
    preset asks for more;
  - bed: 10 °C above the preset's own temperatures, at most 120 °C;
  - speed and acceleration: the machine preset's limits, where it states them.
- **G-code checks (`src/lib/slicing/gcode-validate.ts`):**
  - the known commands are the reviewed set, plus what the engine emits for that firmware, plus
    exactly the commands written in that machine's and filament's own templates;
  - anything else fails;
  - homing, heating and extrusion mode are checked against what the firmware family needs;
  - a firmware start macro (`PRINT_START` and similar) is reported as a warning, because Spoolroom
    can't see what it does;
  - extrusion in an excluded area fails, and so does any move outside the bed or the template's
    own literal coordinates.
- **Plate:**
  - the build plate takes its size from the printer;
  - excluded areas are drawn in red and block slicing if an object's footprint overlaps them;
  - models are never rescaled.
- **Remembered on this device only:**
  - `spoolroom.printer.v1`: selected printer, recent printers, and the process and material per
    printer;
  - `spoolroom.slicing.v1`: settings.

  None of this is ever sent anywhere.
- **Household:** the household app is unchanged. It still slices only for printers that match the
  reviewed SV06 profile, and no household printer record is modified.

## Adding printers

1. **Newer OrcaSlicer profiles.** These need the matching engine build: the profiles and the
   engine come from one revision. Update `REGISTRY_UPSTREAM` and the archive. Then run
   `profiles:import`, the harness and `profiles:publish`, bump `CATALOG_VERSION`
   (`scripts/profiles/harness.ts`), and review the diff of `PRINTER_COMPATIBILITY.md`.
2. **A printer rejected for a template command.** If the command is harmless and expected, add it
   to the validator's per-firmware engine list, or remove it from `FORBIDDEN`, with a written
   reason in the same change. Never widen these lists to make a printer pass without reviewing
   what the command does on that firmware.
3. **Physical validation.** Follow docs/PRINTER_VALIDATION.md. Physical validation is recorded
   by hand and never derived from the harness.

## Custom and imported printers (v1.7)

- **Where:** "Your printers" at the top of the printer selector: New custom printer, Import
  profile, and per printer Edit, Duplicate, Export and Delete.
- **A profile** (`src/lib/printers/user/profile.ts`) holds resolved OrcaSlicer configs: one
  machine, one print profile, and one filament per material Spoolroom slices. A new custom
  printer always starts from a catalog printer's presets ("Start from a similar printer"), so it
  never inherits the SV06's templates by accident; the editor changes size, origin, nozzle,
  filament, firmware, limits, retraction and start/end G-code.
- **Import** (`src/lib/printers/user/orca-import.ts`):
  - accepts preset JSON (machine, process, filament, user presets included), `.orca_printer`,
    `.orca_filament` and `.zip` bundles, and Spoolroom exports;
  - files are parsed as data with size limits; nothing in them is run or fetched;
  - `inherits` resolves against the import's own presets, then the pinned OrcaSlicer 2.4.2
    presets (the preset name index, `index.presets`), preferring the same vendor;
  - post-processing scripts and network-upload settings are removed; unreadable values,
    materials Spoolroom doesn't slice, incompatible and duplicate presets are listed in the
    report, never silently dropped;
  - a missing print profile or material comes from the catalog printer it's built on, and the
    report says so.
- **Checks** (`checkProfile`, before a profile may slice): the catalog's machine rules
  (`machineFacts`: one extruder, Marlin or Klipper, a rectangular printable area at non-negative
  coordinates, excluded areas), 20–2000 mm sides, 10–2000 mm height, 0.1–1.5 mm nozzle; templates
  without commands that change saved printer settings or non-command lines; layers ≤ 80 % of the
  nozzle; filament temperatures within 300 °C / 120 °C and the user's own lower limits. Every
  slice then goes through the same request contract and G-code checks as catalog printers, with
  the profile's own templates as the known commands.
- **Status:** always experimental, never marked physically validated. A profile that fails its
  checks stays listed with the reason and can't be chosen until it's fixed.
- **Slicing:** the engine gets the profile's configs inline (`CatalogSlicing.inline`) in place of
  pinned chains. Each edit increases the profile's revision, which is part of the slicing
  profile id, so earlier G-code becomes outdated.
- **Storage:** `spoolroom.profiles.v1` in this browser (at most 40). Nothing is sent anywhere.
  An export (`kind: "spoolroom-printer-profile"`, schema 1) holds the profile only: no models,
  G-code, household or account data. Importing one re-checks it like any other file.

## Not in this release

- **Not supported by the engine and export path:** multi-material, multiple extruders, AMS or
  other automatic material systems, Bambu job packaging, network printing, and beds with a
  centre or negative origin — the engine bridge accepts objects only between 0 and the printable
  area's maximum (OrcaWasm `bridge/slicer.cpp`, `validate_project_model_footprints`); supporting
  them needs an engine change.

## Licensing and provenance

The profile files are OrcaSlicer's (AGPL-3.0), taken unmodified from the same source archive
that is published as the engine's corresponding source (docs/CORRESPONDING_SOURCE.md). Each
file is served under the SHA-256 of its exact upstream bytes. The import report records each
file's upstream path.

No manufacturer images, logos or model assets are included. The selector shows text only.

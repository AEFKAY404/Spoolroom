# Spoolroom

**A local-first 3D printing workspace for households that share a printer.**

Spoolroom does three jobs:
- **It tracks filament,** spool by spool and gram by gram, in an auditable double-entry
  ledger, so everyone knows whose filament is whose.
- **It prepares and slices models in your browser** with OrcaSlicer compiled to WebAssembly.
- **It shows the real toolpaths in 3D** before anything is printed.

Your models and G-code never leave your device.

**Two tools are free for anyone, without an account:** Analyze G-code (`/analyze`) and
Slice STL (`/slice`). Households sign in for the shared inventory, quotas, queue and history.
See [docs/PUBLIC_STUDIO.md](docs/PUBLIC_STUDIO.md).

## Why it exists

A shared printer in a flat or a club raises small, constant questions: *whose spool is this,
how much of it is still mine, who paid for the last roll, will my print fit?*
Spreadsheets drift, and slicer estimates live on whoever's laptop sliced the file.

Spoolroom keeps one shared, exact answer:
- every spool is split into personal quotas;
- every print is reserved and settled against them;
- the analysis of each G-code file runs on the device that has it, so nobody has to upload
  their models to share a printer.

![Studio previewing G-code sliced in the browser, with the filament estimate and the remaining balance](docs/images/studio-preview.png)

| | |
|---|---|
| ![Overview: your share of each spool, the printer and the queue](docs/images/overview.png) | ![Preparing a plate with print settings](docs/images/studio-prepare.png) |
| ![Filament inventory with per-member quotas](docs/images/filament.png) | ![Sign-in](docs/images/sign-in.png) |

*Screenshots use the fictional development household from `supabase/seed.sql`.*

## Features

- **Shared filament accounting.**
  - Unlimited spools, with equal, gram-based or percentage allocations per spool.
  - **Dynamic household quotas:** when members join or leave, a spool's unused filament is
    redistributed by a policy you choose (keep gifted grams, or reset to the allocation),
    without rewriting anyone's history.
  - Quota transfers between members, and requests for more.
  - Physical weight reconciliation and purchase splitting.
  - Every gram goes through a transactional ledger with enforced invariants.
- **Local G-code analysis.** Cura, Sovol Cura, PrusaSlicer, SuperSlicer, OrcaSlicer, Bambu Studio and
  Simplify3D files are read in a Web Worker on your device. Spoolroom stores only the
  print's metadata and a SHA-256 of the file.
- **Print queue and history:**
  - reserve filament for a planned print;
  - record completed prints, failures and cancellations;
  - repeat earlier prints.
- **Studio, the 3D G-code viewer:**
  - colour by material, feature, speed, layer or extrusion;
  - step through layers, play the print back, inspect any line;
  - large files are drawn simplified and say so.
- **Prepare** (model preparation):
  - import **STL** (binary/ASCII), **OBJ** and **3MF** (geometry only);
  - move, rotate and scale precisely, place a face on the plate, duplicate, arrange, measure;
  - mesh checks, undo/redo, and STL export.
- **Slicing in the browser:**
  - **OrcaSlicer 2.4.2 via OrcaWasm**, with OrcaSlicer's own printer profiles: the public
    slicer offers 519 printer + nozzle combinations (219 models from 38 manufacturers) that
    passed real test slices ([docs/PRINTER_COMPATIBILITY.md](docs/PRINTER_COMPATIBILITY.md));
  - a toolbar summary of the settings that matter, a short Recommended panel and every
    engine setting in Custom ([docs/SLICER_CONTROLS.md](docs/SLICER_CONTROLS.md)), with each
    printer's own quality and material presets and Undo when a preset replaces your changes;
  - supports, brim, skirt and raft;
  - preview the generated toolpaths, compare slices, download the G-code, and register the
    print against your spool when you choose to.
- **Mobile-first UI**, with light and dark themes.

## Privacy: local first

| Stays on your device | Stored by Spoolroom (your Supabase) |
|---|---|
| STL / OBJ / 3MF files, mesh geometry, prepared models | household, members, spools, balances, ledger |
| slicing, the slicing engine's memory, generated G-code | print names, descriptions, source links, notes |
| toolpaths and 3D previews | analysis metadata (filament length, time, slicer settings comments) and a file hash |
| | print settings used for Spoolroom-generated G-code (settings only) |

- **Nothing is uploaded.** Models, G-code and slicing output are never sent anywhere, and
  never written to IndexedDB, Cache Storage or localStorage. The E2E suite checks every
  request and browser storage for model and G-code content.
- **One thing is stored locally:** your print-settings preferences and presets, in
  `localStorage` (settings only).

**What the guarantees don't cover:**
- **Whoever operates a deployment can read its database:** household names, member names and
  email addresses, balances, print names and notes, and the analysis metadata above.
  Self-host if that operator shouldn't be someone else.
- **Data isn't end-to-end encrypted.** It's protected by Supabase row-level security
  (members see only their own households) and by HTTPS in transit.
- **The file hash identifies a file:** someone who has the same G-code could confirm it was
  registered, though not reconstruct it.
- **The slicing engine runs third-party code in your browser.** It's pinned and verified by
  SHA-256 and sandboxed in a Web Worker, but it isn't Spoolroom's code.

## Supported printers and formats

| | |
|---|---|
| Slicing | **Slice STL (`/slice`, no account):** printers from OrcaSlicer v2.4.2's profiles that passed Spoolroom's test slices and safety checks, all **experimental**: for example Creality K1/K1 Max/K1C and Ender-3 family, Prusa MK3S/MK4/MK4S/MINI/CORE One, Elegoo Neptune 3 Pro and 4 series, Qidi Q1 Pro/X-Plus 3/X-Max 3 and Sovol SV06/SV07 Plus/SV08 ([docs/PRINTER_COMPATIBILITY.md](docs/PRINTER_COMPATIBILITY.md) lists every printer and why others aren't offered; [docs/PRINTER_REGISTRY.md](docs/PRINTER_REGISTRY.md) explains how). Not supported: Bambu Lab printers, multi-material, beds with a centre origin. **Household Studio:** the original Sovol SV06's reviewed profile. |
| Model import | STL (binary, ASCII), OBJ, 3MF (geometry only: colours, materials and slicer settings in 3MF are ignored) |
| G-code analysis | Cura, Sovol Cura, PrusaSlicer, SuperSlicer, OrcaSlicer, Bambu Studio, Simplify3D, and generic Marlin/Klipper G-code (by extrusion) |
| Browsers | **Slicing:** supported in desktop Chromium (Chrome, Edge), which has automated verification. Desktop Safari and Firefox are **unverified**: they may slice if they pass the runtime checks, and are told it's untested. Tablets may slice (untested, labelled so); phones don't. The public tools install as an app and work offline, slicing included once it's made available offline ([docs/PLATFORM.md](docs/PLATFORM.md)). **Everything else** (accounting, G-code viewing, model preparation) is tested in Chromium desktop and Pixel 7 emulation ([docs/VIEWER_COMPATIBILITY.md](docs/VIEWER_COMPATIBILITY.md)). |

## How slicing works

1. **The engine loads only when you slice.** On the first slice the browser downloads the
   pinned OrcaWasm build (29 MB, about 8 MB compressed, cached afterwards) from Spoolroom's
   own origin and checks it against pinned SHA-256 hashes before running it.
2. **It runs in a Web Worker.** Studio is served cross-origin isolated (COOP/COEP) for the
   engine's threads.
3. **Settings are engine-neutral.** They are validated against the printer, the material
   and the engine's declared capabilities, then mapped to native OrcaSlicer settings. Tests
   prove every mapped setting is applied.
4. **The output is checked, then previewed.** The G-code goes through Spoolroom's own
   validator and analyzer, then opens in Studio's viewer.
5. **Nothing touches the ledger until you register the print.**

Details: [docs/SLICER_ARCHITECTURE.md](docs/SLICER_ARCHITECTURE.md) ·
[docs/PRINT_CONFIGURATION.md](docs/PRINT_CONFIGURATION.md).

> **Experimental:** Spoolroom-generated G-code hasn't yet passed physical validation on any
> printer, including the SV06 ([docs/PRINTER_VALIDATION.md](docs/PRINTER_VALIDATION.md)). You can slice, preview,
> compare and register.
>
> Downloading G-code is **experimental**. You confirm the print's facts and acknowledge it's
> unvalidated before each download. Files that fail the automatic safety checks can't be
> downloaded.
>
> Studio also offers two reviewed **validation prints** (a first-layer patch and a 20 mm
> cube), each with an inspection sheet.

## Getting started (local development)

Requirements: Node 22+, Docker (for the local Supabase stack). No secret keys are needed.

```bash
git clone https://github.com/AEFKAY404/Spoolroom spoolroom
```

```bash
cd spoolroom && npm install
```

```bash
npx supabase start
```

```bash
npx supabase db reset
```

`db reset` applies `supabase/migrations/` and loads the **development-only** seed
(`supabase/seed.sql`). The seed is a fictional household, "Flat 4B" (Ada, Ben, Cleo and
Dev), with sample spools and prints. Sign in as `ada@spoolroom.test`, password
`spoolroom-dev`.

Copy the API URL and publishable key from `npx supabase status` into `.env.local` (see
[.env.example](.env.example)), then:

```bash
npm run dev
```

**Slicing locally.** The engine isn't committed. Fetch the pinned build and profiles once:

```bash
npm run engine:fetch
```

## Self-hosting

Run your own independent Spoolroom on free tiers:

1. **Database.** Create a Supabase project, apply the migrations
   (`npx supabase link --project-ref <your-ref>` then `npx supabase db push`), and configure
   Auth as described in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).
   **Never load `supabase/seed.sql` into a real database.**
2. **App.** Deploy to Vercel (or any Node host) with the three variables below.
3. **Slicing (optional).** Enable the slicing engine in `release/engine-release.json` only
   after publishing its corresponding source for your deployment (AGPL-3.0;
   [docs/CORRESPONDING_SOURCE.md](docs/CORRESPONDING_SOURCE.md)). The build's release check
   enforces this.

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Your Supabase project URL (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | Supabase publishable key. Public: data is protected by RLS and the database functions. |
| `NEXT_PUBLIC_SITE_URL` | yes | Your site URL (invitation links, auth redirects) |
| `NEXT_PUBLIC_SOURCE_REPOSITORY` | if you modify Spoolroom | Your fork, shown on `/open-source` (AGPL §13) |
| `NEXT_PUBLIC_ENGINE_SOURCE_RELEASE` | if you serve the engine | Where your users get the engine's corresponding source |

Full guide: [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Unit tests: G-code parser, slicer adapters, mesh import, settings schema, apportionment (incl. property tests) |
| `npm run test:db` | PostgreSQL integration tests: accounting, membership, concurrency, idempotency, RLS/security, SQL↔TS parity, invariants. Uses `scripts/test-db.sh` (PostgreSQL 15+) or `SPOOLROOM_TEST_DATABASE_URL`. |
| `npm run test:engine` | Real slicing-engine tests: every mapped setting applied, setting effects, multi-object placement, cancellation (needs `npm run engine:fetch`) |
| `npm run test:e2e` | Playwright against the local Supabase stack and dev server (desktop and mobile) |
| `npm run typecheck` / `npm run lint` | Strict TypeScript, ESLint |
| `npm run release:check` | Is the slicing engine ready to distribute? (licence, notices, corresponding-source pins, release switch) |
| `npm run validation:package` | Builds the SV06 physical-validation package (G-code + review sheets) |
| `node --import tsx scripts/bench/slice.ts` · `scripts/bench/mesh.ts` · `scripts/bench/parse.ts` | Slicing, model-import and G-code benchmarks |

## Documentation

- **Design:**
  - [ARCHITECTURE.md](ARCHITECTURE.md): accounting model, invariants, schema, security
  - [docs/VIEWER_ARCHITECTURE.md](docs/VIEWER_ARCHITECTURE.md),
    [docs/PREPARE_ARCHITECTURE.md](docs/PREPARE_ARCHITECTURE.md),
    [docs/SLICER_ARCHITECTURE.md](docs/SLICER_ARCHITECTURE.md),
    [docs/PRINT_CONFIGURATION.md](docs/PRINT_CONFIGURATION.md)
- **Running it:**
  - [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)
  - [docs/BACKUP_AND_RECOVERY.md](docs/BACKUP_AND_RECOVERY.md)
- **Quality:**
  - [docs/GCODE_VALIDATION.md](docs/GCODE_VALIDATION.md)
  - [docs/PRINTER_VALIDATION.md](docs/PRINTER_VALIDATION.md)
  - benchmarks: [viewer](docs/VIEWER_BENCHMARKS.md), [prepare](docs/PREPARE_BENCHMARKS.md),
    [slicing](docs/SLICER_BENCHMARKS.md)
  - [docs/VIEWER_COMPATIBILITY.md](docs/VIEWER_COMPATIBILITY.md)
- **Licensing:**
  - [LICENSE](LICENSE)
  - [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
  - [docs/CORRESPONDING_SOURCE.md](docs/CORRESPONDING_SOURCE.md)
  - [docs/SLICER_LICENSING.md](docs/SLICER_LICENSING.md)
  - [docs/SLICER_ENGINE_EVALUATION.md](docs/SLICER_ENGINE_EVALUATION.md)
- **Project:**
  - [CHANGELOG.md](CHANGELOG.md)
  - [ROADMAP.md](ROADMAP.md)
  - [CONTRIBUTING.md](CONTRIBUTING.md)
  - [SECURITY.md](SECURITY.md)
  - [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

## Known limitations

- **Slicing:**
  - it hasn't been physically validated, so G-code downloads are experimental and need an
    explicit acknowledgement; automatic checks block unsafe output but can't prove a file is
    safe for your printer;
  - every printer is experimental: none has been test-printed, and the household Studio still
    slices only for the original SV06;
  - it's verified only in desktop Chromium.
- **Phones and tablets** can't slice. They can prepare models, view G-code and register prints.
- **3MF** is read as geometry only.
- **Plate checks** use bounding boxes for overlaps.
- **There is no mesh repair**, and **arranging** is shelf packing.
- **No printer connectivity:** printers are tracked manually. OctoPrint/Moonraker support is
  planned.
- **Presets** are kept per browser.

See [ROADMAP.md](ROADMAP.md).

## Licence and attribution

Spoolroom is free software under the **GNU Affero General Public License v3.0 or later**
([LICENSE](LICENSE)). If you run a modified Spoolroom for others, you must offer them its
source. Every deployment shows its source and licences at `/open-source`.

Slicing is powered by **[OrcaSlicer](https://github.com/SoftFever/OrcaSlicer)**:
- by SoftFever and contributors, built on PrusaSlicer, Slic3r and Bambu Studio;
- compiled to WebAssembly by **[OrcaWasm](https://github.com/Hiosdra/OrcaWasm)**;
- both AGPL-3.0;
- printer and filament profiles come from OrcaSlicer's library.

Fonts: Geist (SIL OFL 1.1). Icons: Lucide (ISC). Full inventory:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Copyright © 2026 the Spoolroom contributors.

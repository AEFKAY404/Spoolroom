# Roadmap

Spoolroom's goal is one shared, exact, local-first workflow for a printer used by several
people:

> import a model → prepare → slice → estimate filament → reserve quota → print → monitor →
> settle consumption automatically.

Releases are listed in [CHANGELOG.md](CHANGELOG.md).

## Done

### Shared filament workspace (v1.0)

- [x] Households, invitations, roles and ownership; Supabase Auth; row-level security and
      least-privilege grants throughout.
- [x] Spools with a double-entry, append-only filament ledger:
  - equal, gram and percentage allocations;
  - membership-aware redistribution, with a transfer-preserving policy and admin review when
    it's infeasible;
  - exclusions, transfers, requests, reservations;
  - physical weighing reconciliation, idempotency and locking.
- [x] G-code analysis on the user's device: a streaming parser with slicer adapters, run in a
      Web Worker with a streaming SHA-256. Only metadata is submitted, and print files are
      never stored.
- [x] Print queue and history:
  - lifecycle (start, complete, fail, cancel);
  - duplicate detection, repeat printing and source links.
- [x] Responsive, mobile-first UI with dark mode and reduced motion.

### Studio: 3D G-code viewer (v1.1)

- [x] A Three.js toolpath engine built from the same single analyzer pass:
  - arcs, relative and absolute extrusion, vase mode, variable layers;
  - progressive loading with cancel and retry.
- [x] Colour modes, feature toggles, layer ranges, Fast/Detailed rendering, picking, bounds
      warnings, playback.
- [x] Printer profiles with bed origin and build volume; diagnostics, lifecycle and leak
      tests; benchmarks.

### Model preparation and local slicing (v1.2)

- [x] Prepare:
  - STL, OBJ and 3MF import in a worker, with hard limits and mesh analysis;
  - transforms, place on face, duplicate, arrange, measure, undo/redo, STL export.
- [x] Slicing in the browser: OrcaSlicer 2.4.2 via OrcaWasm, pinned and verified, lazily
      loaded, cross-origin isolated, cancellable.
- [x] An engine-neutral print-settings schema (Basic and Advanced), material and quality
      presets, validation, and local user presets.
- [x] Generated G-code is validated and previewed. Comparison between slices, explicit
      registration, and settings stored with registered prints and restorable from history.
- [x] Physical-validation gate: printer-ready download stays locked until supervised test
      prints pass; two reviewed validation prints come with inspection sheets.
- [x] Open source:
  - AGPL-3.0-or-later;
  - complete corresponding source of the engine, signature-verified;
  - licence texts served with the engine;
  - a release check that ties engine distribution to the published source.

### Universal public slicer (v1.4)

- [x] A printer registry generated reproducibly from OrcaSlicer v2.4.2's profiles: pinned,
      checksummed, inheritance resolved, every printer tested with real slices before it is
      offered; 519 printer + nozzle combinations, all experimental.
- [x] A searchable printer selector in Slice STL, a build plate sized from the printer with
      its excluded areas, and printer-aware G-code checks.

### Refined Studio (v1.4.1)

- [x] The approved slicer-controls design in the shared Studio: configuration capsule, machine
      popover, Recommended / Custom panel over one settings object, Modified marks, Undo for
      replacing choices, engine-accurate wall and shell values, a simpler inspector
      (docs/SLICER_CONTROLS.md).

### Unified Studio (v1.5)

- [x] One editor for models and G-code with automatic file recognition, a Prepare / Preview
      workflow, and a public landing page.

## Current sequence (v2.x)

The detailed v2.x roadmap, with the capability matrix behind it, is in
[docs/V2_CAPABILITY_MATRIX.md](docs/V2_CAPABILITY_MATRIX.md#roadmap-reordered-from-the-audit-with-market-research-additions).

- **v2.7.2 — Automatic multi-material printing** (released).

Execution order from here (version identifiers are planning references; releases may be
renumbered sequentially when they ship):

Releases are numbered sequentially as they ship: Experience & Learn shipped as **2.10.0**, the
geometry tools as **2.11.0**.

1. **v2.9 — Platform expansion** (released as 2.9.x): offline use, browser compatibility, tablets.
2. **v2.11 + v2.12 — Experience & Spoolroom Learn** (released as 2.10.0): interactive visual settings
   explanations, deterministic Print Intent presets, command palette and keyboard shortcuts,
   UI and UX refinement, mascot-guided onboarding with animated sprites and contextual
   guidance, curated interactive lessons, beginner / intermediate / advanced learning paths,
   isolated practice workspaces, hands-on challenges with the real Studio tools, local learning
   progress, contextual troubleshooting and educational content. The duck mascot's visual
   direction is approved; Mascot v1 uses sprites extracted from the approved artwork sheets
   (versioned manifest, static art, presentational motion only).
   - **Mascot v2** (released in 2.11.1 with the redesigned Learn page): the approved package's
     outfits, poses, expressions and idle / blink / talk atlases. **Remaining follow-up:** the
     package's planned sequences (waving, walking, thinking, pointing, jumping, celebrating,
     laughing, head nod and shake, sleeping), integrated through the manifest when delivered.
   - **Earlier note — Mascot v2 asset upgrade**, when the detailed asset package is delivered:
     consistent master proportions, complete outfit-specific pose libraries, more expressions,
     frame-by-frame animation (blinking, talking, waving, walking, pointing, thinking,
     celebration sequences), Maker props, more educational poses, better small stickers and
     transitions, modular or rigged assets where available. Introduced as `mascot/v2` through
     the manifest, without changes to the lesson engine. No assets are generated in the meantime.
3. **v2.13 — Advanced geometry tools** (released as 2.11.0): cut connectors (pins, sockets,
   dowels), slide-in dovetail and key joints, booleans, embossed / engraved / standalone text,
   simplification, small-part removal, wall-thickness estimates; see
   [docs/GEOMETRY_TOOLS.md](docs/GEOMETRY_TOOLS.md).
   - **Deferred from it:** hollowing, curved-surface text, snap-fits, smoothing, intersection
     analysis, improved hole repair, hole-diameter and surface-to-surface measurement.
4. **v2.8 — Printer compatibility expansion:** Bambu-specific job packaging, RepRapFirmware,
   Repetier, circular build plates, additional extrusion tools, remaining printer qualification.
5. **v2.10 — Interoperability:** STEP/STP import, advanced 3MF project interoperability,
   additional G-code formats.
6. **v2.14 — Performance, benchmarks and physical qualification** (final consolidation).

Local-first processing, account-free public tools, open-source obligations, free infrastructure
and every safety requirement apply throughout.

Spoolroom Connect and all AI features remain on hold.

## Earlier plan (v1.x, delivered)

- **v1.6 — Extended printer compatibility** (in progress): offset printable areas, excluded
  areas written as several rings, machine-template temperatures within the absolute ceilings,
  skirt and brim kept on the bed, only nozzle-compatible processes offered.
  Deferred, with reasons in [docs/PRINTER_COMPATIBILITY.md](docs/PRINTER_COMPATIBILITY.md):
  centre-origin beds (the engine bridge places objects only at positive coordinates — an
  engine change), multiple extruders, Bambu Lab job packaging, RepRapFirmware, and machines
  whose start G-code relies on undocumented commands.
- **v1.7 — Custom printers and OrcaSlicer preset import:** a Custom printer in the selector,
  importing machine / filament / process JSON with inheritance resolved against the pinned
  catalog, local versioned storage, a portable Spoolroom profile format.
- **v1.8 — Model preparation:** overhang display, geometric auto-orientation (with preview and
  Undo), mesh health analysis and conservative repairs, printability notes — deterministic
  algorithms in local workers.
- **v1.9 — Discoverability:** SEO foundation, a public printer directory generated from the
  catalog (/printers), deep links into Studio with a validated printer, landing-page refinements,
  feedback through GitHub Issues.

AI features are deferred until these are mature.

## Also next

- **Physical validation** of the Sovol SV06 + PLA profile (first-layer patch, 20 mm cube),
  then further materials one at a time ([docs/PRINTER_VALIDATION.md](docs/PRINTER_VALIDATION.md)).
- **Real-browser runs:** desktop Safari and Firefox slicing, and a hardware-GPU and
  physical-phone pass for Studio ([docs/VIEWER_COMPATIBILITY.md](docs/VIEWER_COMPATIBILITY.md)).
- **More slicer exports in the validation corpus:** Ultimaker Cura, Sovol Cura,
  OrcaSlicer desktop.
- **Printer catalog follow-ups:** physical validation of popular catalog printers; the
  catalog in the household Studio; custom printers and importing your own OrcaSlicer presets
  once they can be checked safely ([docs/PRINTER_REGISTRY.md](docs/PRINTER_REGISTRY.md)).
- **Household-shared print presets** (the settings schema is versioned).
- Worker-built BVH picking; an optional mesh-repair provider.
- **Accessibility:** a manual screen-reader pass (VoiceOver, TalkBack).
- **Optional email notifications** for requests and invitations (needs SMTP).

## Later: connected printers

- A provider abstraction for OctoPrint, Moonraker/Klipper and a dial-out local agent
  (`printers.provider` already exists).
- Send locally held or freshly sliced G-code straight to the printer on the local network,
  with no cloud file storage. Live status, temperatures, progress and webcam;
  start/pause/cancel.
- Automatic settlement through `complete_print_job` / `fail_print_job`, using
  provider-reported usage and provider job IDs as idempotency keys.
- Maintenance tracking: nozzle hours, belts, lubrication.

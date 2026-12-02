# Real-world G-code fixtures

Everything in this directory is **real slicer output**. Never add hand-written or
generated-by-script G-code here (synthetic format tests live in
`src/lib/gcode/__fixtures__/`). Each G-code file needs a sidecar `.json` with the
same base name.

| Folder | Status |
|---|---|
| `prusaslicer/` | 11 files produced by running PrusaSlicer 2.7.2's CLI with the official Sovol SV06 profile (`provenance: real-slicer-ci`), including a CAD bracket and a Blender model from `tests/fixtures/models/realworld/`. Regenerate with `scripts/realworld/generate_prusaslicer_fixtures.sh`. |
| `orcaslicer/` | 2 files sliced by OrcaSlicer 2.4.2 — the OrcaWasm engine Spoolroom serves — with Spoolroom's SV06 Standard PLA settings (`provenance: real-slicer-ci`). Regenerate with `npx tsx scripts/realworld/generate_orcaslicer_fixtures.ts`. |
| `cura/`, `sovol-cura/` | **Waiting for your exports** — see below. |

## Quick check in the live app (no code, 2 minutes)

Anyone in the household can compare Spoolroom with their slicer in the live app — nothing is
uploaded:

1. In Sovol Cura, Ultimaker Cura or OrcaSlicer, slice a model with your SV06 profile and note
   the preview's **weight (g)**, **filament length (m)** and **time**.
2. Export the G-code, open **Analyze G-code** in your Spoolroom and choose the
   file. Pick the spool with the right density.
3. Compare the estimate (and "How the estimate is worked out") with the slicer's numbers.
   Within ±3 % is expected; send the file to the administrator if it's further off.

To make it a permanent regression test, add the export with a `.json` sidecar to
`tests/fixtures/gcode/real/<slicer>/` as described in that folder's README. Until real
Cura, Sovol Cura and OrcaSlicer exports are in the corpus, those slicers are validated only
against their documented formats — this does not block using Spoolroom, because a wrong
analysis shows a lower confidence and a manual weight can always be entered.

## Adding your own exports (about 10 minutes)

Use your Sovol SV06 profile and slice a few small, quick models (a calibration cube
is fine). Aim for this spread across slicers:

1. PLA, 0.2 mm layers, 15–20% infill — the baseline
2. PLA with **supports** on an overhanging model
3. **Brim** and, if your slicer offers it, a **raft**
4. **Multiple objects** on the plate
5. A different **layer height** (0.12 or 0.28 mm) and **infill** (40%+)
6. **PETG** and, if you print it, **TPU**

For each export:

1. Save the G-code into the matching folder, e.g. `sovol-cura/cube-pla-020.gcode`.
   Large files can be gzipped (`cube-pla-020.gcode.gz`).
2. Before closing the slicer, note what its preview panel says for **weight (g)**,
   **filament length (m)** and **print time**.
3. Create `cube-pla-020.json` next to it:

```json
{
  "provenance": "user-export",
  "slicer": "Sovol Cura",
  "slicerVersion": "2.3.1",
  "printer": "Sovol SV06",
  "material": "PLA",
  "diameterMm": 1.75,
  "densityGcm3": 1.24,
  "features": ["supports", "brim"],
  "observed": { "weightG": 12.4, "lengthM": 4.16, "durationS": 3720 },
  "notes": "Standard Quality profile, tree supports"
}
```

`densityGcm3` is the density of the **spool you'd actually print with** (the label
or the manufacturer's data sheet), not necessarily the slicer's profile value.

4. Run the checks:

```bash
npx tsx scripts/validate-gcode.ts
```

```bash
npx vitest run src/lib/gcode/realworld.test.ts
```

The first rewrites `docs/GCODE_VALIDATION.md`; the second fails if the parser
disagrees with your slicer by more than the documented tolerances. Commit the
fixtures and the updated report.

Privacy: G-code can contain usernames or file paths in comments. Skim the header
before committing.

# Real-world G-code validation report

Generated 2026-11-30 by `npx tsx scripts/validate-gcode.ts` from `tests/fixtures/gcode/real` (9 files).

Provenance key: **user-export** = exported by a household member from their own slicer; **real-slicer-ci** = produced by running the real slicer CLI (with the vendor's Sovol SV06 profile) inside the Spoolroom build container. No file in this report is hand-written or synthetic.

## Summary

| File | Provenance | Slicer | Material | Features | Slicer g | Slicer mm | g from slicer mm × density | Toolpath mm | Toolpath vs slicer mm | Toolpath g vs slicer g | Est. time | Method · confidence |
|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| cube20-pla-012-40infill.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | fine layers, 40% infill | 5.51 | 1847.1 | 5.51 | 1846.6 | -0.03% | -0.04% | 0h 54m | metadata_mass · high |
| cube20-pla-020-15infill.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | baseline, retractions, single object | 3.82 | 1280.1 | 3.82 | 1279.6 | -0.04% | -0.09% | 0h 29m | metadata_mass · high |
| cube20-pla-030-draft.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | draft layers | 3.89 | 1304.1 | 3.89 | 1303.6 | -0.04% | -0.05% | 0h 19m | metadata_mass · high |
| cylinder-petg-brim.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PETG (1.27) | brim, curved perimeters, PETG | 12.24 | 4005.6 | 12.24 | 4004.6 | -0.03% | -0.06% | 1h 08m | metadata_mass · high |
| cylinder-vase-pla.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | spiral vase, no retractions | 2.68 | 898.7 | 2.68 | 898.2 | -0.06% | -0.04% | 0h 24m | metadata_mass · high |
| multi-object-pla.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | multiple objects, travel between objects | 20.79 | 6970.9 | 20.79 | 6970.4 | -0.01% | -0.00% | 1h 42m | metadata_mass · high |
| plate-tpu.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | FLEX (1.21) | TPU, flexible filament | 7.96 | 2713.5 | 7.90 | 2713.5 | -0.00% | -0.79% | 1h 19m | metadata_mass · high |
| tee-petg-raft-supports.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PETG (1.27) | raft, supports, PETG | 5.44 | 1781.9 | 5.44 | 1780.9 | -0.06% | +0.00% | 0h 39m | metadata_mass · high |
| tee-pla-supports.gcode.gz | real-slicer-ci | PrusaSlicer 2.7.2 | PLA (1.24) | supports, overhang | 5.01 | 1678.5 | 5.01 | 1678.0 | -0.03% | -0.10% | 0h 37m | metadata_mass · high |

## Parsed metadata

| File | Layer h | Layers | Infill | Supports | Nozzle °C | Bed °C | Nozzle Ø | File density | Size (toolpath/metadata) | Retractions | Warnings | Parse ms |
|---|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---|---:|
| cube20-pla-012-40infill.gcode.gz | 0.12 | 166 | 40 | none | 210 | 60 | 0.4 | 1.24 | 19.55×19.55×20 (toolpath) | 923 | none | 68 |
| cube20-pla-020-15infill.gcode.gz | 0.2 | 100 | 15 | none | 210 | 60 | 0.4 | 1.24 | 19.55×19.55×20 (toolpath) | 349 | none | 21 |
| cube20-pla-030-draft.gcode.gz | 0.3 | 67 | 10 | none | 210 | 60 | 0.4 | 1.24 | 19.4×19.4×20 (toolpath) | 233 | none | 3 |
| cylinder-petg-brim.gcode.gz | 0.2 | 200 | 20 | none | 240 | 90 | 0.4 | 1.27 | 29.53×29.55×40 (toolpath) | 3236 | none | 74 |
| cylinder-vase-pla.gcode.gz | 0.2 | 200 | 0 | none | 210 | 60 | 0.4 | 1.24 | 29.55×29.55×40 (toolpath) | 36 | none | 13 |
| multi-object-pla.gcode.gz | 0.2 | 200 | 15 | none | 210 | 60 | 0.4 | 1.24 | 59.55×101.55×40 (toolpath) | 1879 | none | 74 |
| plate-tpu.gcode.gz | 0.2 | 15 | 20 | none | 240 | 50 | 0.4 | 1.22 | 59.55×39.55×3 (toolpath) | 0 | none | 5 |
| tee-petg-raft-supports.gcode.gz | 0.2 | 213 | 20 | enabled | 240 | 90 | 0.4 | 1.27 | 39.55×9.55×26.7 (toolpath) | 1099 | none | 10 |
| tee-pla-supports.gcode.gz | 0.2 | 208 | 15 | enabled | 210 | 60 | 0.4 | 1.24 | 39.55×9.55×26 (toolpath) | 741 | none | 10 |

## Findings

* Largest toolpath-vs-slicer filament length difference: **0.056%**.
* Slicer weight vs. slicer length × density: differences come only from rounding in the slicer's footer (it prints grams to 2 decimals and density to the profile value). When the household spool's density differs from the slicer's filament profile, Spoolroom recalculates from length (> 5% difference) and flags it.
* Toolpath (extrusion state machine) vs. slicer length: the slicer's figure includes every E move in the file, including the start-G-code purge line and the final retract. Spoolroom's toolpath total is the *net* of all E moves, so a final retraction that is never restored makes it slightly smaller (typically ≤ 1 mm).
* Estimated time is the slicer's own estimate (PrusaSlicer "normal mode"); Spoolroom doesn't simulate kinematics.
* Missing coverage: Ultimaker Cura, Sovol Cura and OrcaSlicer exports must be provided from a real desktop install — see `tests/fixtures/gcode/real/README.md`. Their adapters are covered by format tests built from the documented header/footer formats until then.

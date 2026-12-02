# Model fixtures (Prepare mode tests)

| File | Origin |
|---|---|
| `cube20-ascii.stl`, `cylinder30x40.stl`, `tee_overhang.stl`, `plate_60x40x3.stl` | ASCII STL written by `scripts/realworld/make_models.py` (exact geometry, mm) |
| `cube20-binary.stl` | Binary STL written by **PrusaSlicer 2.7.2** (`--export-stl`) from `cube20-ascii.stl` |
| `tee-overhang.obj` | OBJ written by **PrusaSlicer 2.7.2** (`--export-obj`) from `tee_overhang.stl` |
| `plate-cube-cylinder.3mf` | 3MF project written by **PrusaSlicer 2.7.2** (`--export-3mf --merge`) with the cube and the cylinder |

None of these were downloaded from model sites; they are generated so their exact
dimensions are known. OrcaSlicer/Bambu-style 3MF (`p:path` components) and malformed or
malicious packages are built inside the unit tests.

## `realworld/` — real exporter output

Written by `scripts/realworld/generate_cad_corpus.sh` with **Blender 4.0.2** (its STL exporter,
binary and ASCII; Suzanne, whose open eyes make her a "needs repair" model) and **OpenSCAD
2021.01** (a CAD bracket with holes and a fillet, binary and ASCII). `manifest.json` records
each file's exporter, format, triangle count and size, read back from the written file; the
import tests assert them exactly.

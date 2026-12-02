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

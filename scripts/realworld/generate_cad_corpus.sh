#!/usr/bin/env bash
# REAL exporter output for Studio's import tests (tests/fixtures/models/realworld/):
#   Blender 4.x (bpy STL exporter) and OpenSCAD (CAD/CSG), binary and ASCII.
# Writes manifest.json with each file's exporter, format, triangle count and exact size, read
# back from the written file (not from the tool), so tests can assert geometry precisely.
#   Requires: blender, openscad, python3
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(cd "$HERE/../.." && pwd)/tests/fixtures/models/realworld"
mkdir -p "$OUT"
blender -b --factory-startup --python "$HERE/blender_export.py" -- "$OUT" >/dev/null
openscad -o "$OUT/openscad-bracket-ascii.stl" "$HERE/bracket.scad" 2>/dev/null
openscad --export-format binstl -o "$OUT/openscad-bracket-binary.stl" "$HERE/bracket.scad" 2>/dev/null
BLENDER="$(blender --version | head -1)"
OPENSCAD="$(openscad --version 2>&1 | head -1)"
python3 - "$OUT" "$BLENDER" "$OPENSCAD" <<'PY'
import json, os, re, struct, sys
out, blender, openscad = sys.argv[1:4]
def read(path):
    b = open(path, "rb").read()
    n = struct.unpack_from("<I", b, 80)[0] if len(b) >= 84 else -1
    if 84 + 50 * n == len(b):
        v = [struct.unpack_from("<9f", b, 84 + 50 * i + 12) for i in range(n)]
        fmt = "binary"
    else:
        nums = [float(x) for x in re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", b) for x in x]
        v = [nums[i:i + 9] for i in range(0, len(nums), 9)]
        fmt = "ascii"
    xs = [t[k] for t in v for k in (0, 3, 6)]; ys = [t[k] for t in v for k in (1, 4, 7)]; zs = [t[k] for t in v for k in (2, 5, 8)]
    return fmt, len(v), [round(max(a) - min(a), 3) for a in (xs, ys, zs)], b[:5]
m = []
for f in sorted(os.listdir(out)):
    if not f.endswith(".stl"): continue
    fmt, tris, size, head = read(os.path.join(out, f))
    m.append({"file": f, "exporter": blender if f.startswith("blender") else openscad, "format": fmt,
              "headerStartsWithSolid": head == b"solid", "triangles": tris, "sizeMm": size,
              "needsRepair": f.startswith("blender-suzanne")})
json.dump({"provenance": "real-exporter-ci", "note": "Written by the tools named in `exporter` in the Spoolroom CI container (scripts/realworld/generate_cad_corpus.sh).", "models": m}, open(os.path.join(out, "manifest.json"), "w"), indent=2)
print(json.dumps(m, indent=1))
PY

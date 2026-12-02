#!/usr/bin/env bash
# Generates REAL PrusaSlicer exports (PrusaSlicer CLI + official Sovol SV06 vendor
# profile) for the validation suite. These are genuine slicer output, produced by
# running the slicer — not hand-written — but they were sliced in a CI container,
# not exported from your own desktop installation.
#   Requires: prusa-slicer (tested with 2.7.2), python3, gzip
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="$ROOT/tests/fixtures/gcode/real/prusaslicer"
WORK="$(mktemp -d)"
VENDOR="${SOVOL_INI:-/usr/share/PrusaSlicer/profiles/Sovol.ini}"
VERSION="$( (prusa-slicer --help 2>&1 || true) | awk "NR==1{print \$1}")"
python3 "$HERE/make_models.py" "$WORK/models"
mkdir -p "$OUT"

slice() { # name filament density print-profile "extra cli args" "features json" models...
  local name="$1" filament="$2" density="$3" print="$4" extra="$5" features="$6"; shift 6
  # ONLY=name regenerates a single fixture (leaves the others byte-identical).
  if [ -n "${ONLY:-}" ] && [ "$ONLY" != "$name" ]; then return; fi
  python3 "$HERE/resolve_prusa_profile.py" "$VENDOR" SV06 "$print" "$filament" "$WORK/$name.ini"
  # shellcheck disable=SC2086
  prusa-slicer --export-gcode --load "$WORK/$name.ini" $extra "$@" -o "$WORK/$name.gcode" >/dev/null
  gzip -9 -c "$WORK/$name.gcode" > "$OUT/$name.gcode.gz"
  cat > "$OUT/$name.json" <<JSON
{
  "provenance": "real-slicer-ci",
  "provenanceNote": "Exported by running $VERSION CLI with the bundled Sovol SV06 vendor profile in the Spoolroom CI container.",
  "slicer": "PrusaSlicer",
  "printer": "Sovol SV06 (0.4 mm nozzle)",
  "printProfile": "$print",
  "filamentProfile": "$filament",
  "material": "$(echo "$filament" | awk '{print $2}')",
  "diameterMm": 1.75,
  "densityGcm3": $density,
  "features": $features
}
JSON
  echo "  $name"
}

echo "Slicing with $VERSION"
M="$WORK/models"
slice cube20-pla-020-15infill "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--fill-density 15% --center 110,110" '["baseline","retractions","single object"]' "$M/cube20.stl"
slice cube20-pla-012-40infill "Generic PLA @SOVOL" 1.24 "0.15mm QUALITY @SV06" "--layer-height 0.12 --fill-density 40% --center 110,110" '["fine layers","40% infill"]' "$M/cube20.stl"
slice cube20-pla-030-draft "Generic PLA @SOVOL" 1.24 "0.30mm DRAFT @SV06" "--fill-density 10% --center 110,110" '["draft layers"]' "$M/cube20.stl"
slice tee-pla-supports "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--support-material --support-material-auto --fill-density 15% --center 110,110" '["supports","overhang"]' "$M/tee_overhang.stl"
slice tee-petg-raft-supports "Generic PETG @SOVOL" 1.27 "0.20mm QUALITY @SV06" "--support-material --support-material-auto --raft-layers 2 --fill-density 20% --center 110,110" '["raft","supports","PETG"]' "$M/tee_overhang.stl"
slice cylinder-petg-brim "Generic PETG @SOVOL" 1.27 "0.20mm QUALITY @SV06" "--brim-width 6 --fill-density 20% --center 110,110" '["brim","curved perimeters","PETG"]' "$M/cylinder30x40.stl"
slice cylinder-vase-pla "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--spiral-vase --perimeters 1 --top-solid-layers 0 --fill-density 0% --center 110,110" '["spiral vase","no retractions"]' "$M/cylinder30x40.stl"
slice multi-object-pla "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--fill-density 15% --merge" '["multiple objects","travel between objects"]' "$M/cube20.stl" "$M/cylinder30x40.stl" "$M/plate_60x40x3.stl"
slice cylinder-pla-gyroid "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--fill-density 20% --fill-pattern gyroid --center 110,110" '["gyroid infill","curved perimeters"]' "$M/cylinder30x40.stl"
# A real CAD part (OpenSCAD) and an organic Blender mesh with open edges (repair needed).
CAD="$ROOT/tests/fixtures/models/realworld"
slice cad-bracket-pla "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--fill-density 20% --center 110,110" '["CAD part","holes","fillet"]' "$CAD/openscad-bracket-binary.stl"
slice blender-suzanne-pla-supports "Generic PLA @SOVOL" 1.24 "0.20mm QUALITY @SV06" "--support-material --support-material-auto --fill-density 15% --center 110,110" '["organic mesh","open edges","supports"]' "$CAD/blender-suzanne-subsurf2-binary.stl"
slice plate-tpu "Generic FLEX @SOVOL" 1.21 "0.20mm QUALITY @SV06" "--fill-density 20% --center 110,110" '["TPU","flexible filament"]' "$M/plate_60x40x3.stl"
rm -rf "$WORK"

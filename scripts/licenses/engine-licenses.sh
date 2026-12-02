#!/usr/bin/env bash
# Extracts the licence texts of everything compiled into the OrcaWasm engine, verbatim, from the
# verified corresponding-source archives (scripts/slicer/corresponding-source.sh) into
# public/licenses/engine/. They're served with the app next to the engine (AGPL-3.0 §4–6,
# LGPL-3.0 §4, MPL-2.0 §3.2, Apache-2.0 §4, BSL-1.0, MIT/BSD/zlib/libpng/IJG notice terms).
#
#   scripts/slicer/corresponding-source.sh && scripts/licenses/engine-licenses.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC="${1:-dist/corresponding-source/orcawasm-wasm-v2.4.2-patch29}"
OUT=public/licenses/engine
[ -d "$SRC" ] || { echo "run scripts/slicer/corresponding-source.sh first" >&2; exit 1; }
rm -rf "$OUT"; mkdir -p "$OUT"

# archive | path inside the archive | file name served
FILES=(
  "orcawasm-wasm-v2.4.2-patch29-multithreaded.tar.gz|orcawasm-wasm-v2.4.2-patch29-multithreaded/LICENSE|orcawasm-LICENSE.txt"
  "orcawasm-wasm-v2.4.2-patch29-multithreaded.tar.gz|orcawasm-wasm-v2.4.2-patch29-multithreaded/NOTICE.md|orcawasm-NOTICE.md"
  "orcaslicer-v2.4.2.tar.gz|orcaslicer-v2.4.2/LICENSE.txt|orcaslicer-LICENSE.txt"
  "occt-V7_8_1.tar.gz|occt-V7_8_1/LICENSE_LGPL_21.txt|occt-LICENSE_LGPL_21.txt"
  "occt-V7_8_1.tar.gz|occt-V7_8_1/OCCT_LGPL_EXCEPTION.txt|occt-OCCT_LGPL_EXCEPTION.txt"
  "onetbb-v2021.13.2.tar.gz|onetbb-v2021.13.2/LICENSE.txt|onetbb-LICENSE.txt"
  "gmp-6.3.0.tar.xz|gmp-6.3.0/COPYING.LESSERv3|gmp-COPYING.LESSERv3.txt"
  "gmp-6.3.0.tar.xz|gmp-6.3.0/COPYINGv3|gmp-COPYINGv3.txt"
  "gmp-6.3.0.tar.xz|gmp-6.3.0/COPYINGv2|gmp-COPYINGv2.txt"
  "mpfr-4.2.1.tar.xz|mpfr-4.2.1/COPYING.LESSER|mpfr-COPYING.LESSER.txt"
  "mpfr-4.2.1.tar.xz|mpfr-4.2.1/COPYING|mpfr-COPYING.txt"
  "CGAL-5.6.2.tar.xz|CGAL-5.6.2/LICENSE|cgal-LICENSE.txt"
  "CGAL-5.6.2.tar.xz|CGAL-5.6.2/LICENSE.GPL|cgal-LICENSE.GPL.txt"
  "CGAL-5.6.2.tar.xz|CGAL-5.6.2/LICENSE.LGPL|cgal-LICENSE.LGPL.txt"
  "CGAL-5.6.2.tar.xz|CGAL-5.6.2/LICENSE.BSL|cgal-LICENSE.BSL.txt"
  "boost_1_83_0.tar.gz|boost_1_83_0/LICENSE_1_0.txt|boost-LICENSE_1_0.txt"
  "eigen-5.0.1.tar.gz|eigen-5.0.1/COPYING.MPL2|eigen-COPYING.MPL2.txt"
  "eigen-5.0.1.tar.gz|eigen-5.0.1/COPYING.README|eigen-COPYING.README.txt"
  "nlohmann-json-v3.11.3.tar.gz|nlohmann-json-v3.11.3/LICENSE.MIT|nlohmann-json-LICENSE.MIT.txt"
  "cereal-v1.3.2.tar.gz|cereal-v1.3.2/LICENSE|cereal-LICENSE.txt"
  "nlopt-v2.7.1.tar.gz|nlopt-v2.7.1/COPYING|nlopt-COPYING.txt"
  "nlopt-v2.7.1.tar.gz|nlopt-v2.7.1/COPYRIGHT|nlopt-COPYRIGHT.txt"
  "expat-2.5.0.tar.xz|expat-2.5.0/COPYING|expat-COPYING.txt"
  "zlib-v1.2.13.tar.gz|zlib-v1.2.13/LICENSE|zlib-LICENSE.txt"
  "libpng-1.6.39.tar.gz|libpng-1.6.39/LICENSE|libpng-LICENSE.txt"
  "jpegsrc.v9c.tar.gz|jpeg-9c/README|libjpeg-README.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/LICENSE|emscripten-LICENSE.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/system/lib/libc/musl/COPYRIGHT|musl-COPYRIGHT.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/system/lib/libcxx/LICENSE.TXT|libcxx-LICENSE.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/system/lib/libcxxabi/LICENSE.TXT|libcxxabi-LICENSE.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/system/lib/libunwind/LICENSE.TXT|libunwind-LICENSE.txt"
  "emscripten-3.1.74.tar.gz|emscripten-3.1.74/system/lib/compiler-rt/LICENSE.TXT|compiler-rt-LICENSE.txt"
)
for e in "${FILES[@]}"; do
  IFS='|' read -r archive path name <<<"$e"
  case "$archive" in *.xz) flag=-xJf ;; *) flag=-xzf ;; esac
  tar $flag "$SRC/$archive" -O "$path" > "$OUT/$name"
  [ -s "$OUT/$name" ] || { echo "missing $path in $archive" >&2; exit 1; }
done
# libnoise: the archive (an unmodified copy of libnoise 1.0 from SourceForge, which itself shipped
# no separate licence file) carries its licence in each source file's header. Serve that notice
# verbatim, with the canonical LGPL-2.1 text from https://ftp.gnu.org/gnu/Licenses/lgpl-2.1.txt.
tar -xzf "$SRC/libnoise-1.0.tar.gz" -O libnoise-1.0/src/noise.h | sed -n '1,21p' > "$OUT/libnoise-NOTICE.txt"
grep -q "GNU Lesser General Public License" "$OUT/libnoise-NOTICE.txt" || { echo "libnoise notice not found" >&2; exit 1; }
echo "20e50fe7aae3e56378ebf0417d9de904f55a0e61e4df315333e632a4d3555d95  scripts/licenses/lgpl-2.1.txt" | sha256sum -c --quiet
cp scripts/licenses/lgpl-2.1.txt "$OUT/libnoise-LGPL-2.1.txt"
cp scripts/licenses/ENGINE_LICENSES_README.txt "$OUT/README.txt"
(cd "$OUT" && sha256sum -- * | grep -v "  SHA256SUMS$" > SHA256SUMS)
echo "engine licence texts: $OUT ($(ls "$OUT" | wc -l) files)"

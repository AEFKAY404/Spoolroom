#!/usr/bin/env bash
# Assembles the Complete Corresponding Source (AGPL-3.0 §6) of the OrcaWasm engine build that
# Spoolroom distributes, from the exact versions OrcaWasm's release workflow used
# (.github/workflows/build-wasm.yml at tag wasm-v2.4.2-patch29-multithreaded, commit 60a09e0).
#
#   scripts/slicer/corresponding-source.sh [out-dir]        # fetch + verify (needs git, curl, gzip)
#   PIN=1 scripts/slicer/corresponding-source.sh [out-dir]  # maintainers: record tarball hashes
#
# Git sources are pinned by commit (the tag must resolve to it); tarballs by SHA-256 in
# scripts/slicer/SOURCES.lock, with official mirrors tried in order. The output directory is
# published as release assets (docs/CORRESPONDING_SOURCE.md). Nothing here is built or run.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:-dist/corresponding-source/orcawasm-wasm-v2.4.2-patch29}"
LOCK=scripts/slicer/SOURCES.lock
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

# name|repository|tag|commit
GIT_SOURCES=(
  "orcawasm|https://github.com/Hiosdra/OrcaWasm|wasm-v2.4.2-patch29-multithreaded|60a09e04f1990be39c8f6f35dffef1a2c9e224c4"
  "orcaslicer|https://github.com/SoftFever/OrcaSlicer|v2.4.2|8500fcdccaa10b5099ac20d252af3a7c560046f1"
  "nlohmann-json|https://github.com/nlohmann/json|v3.11.3|9cca280a4d0ccf0c08f47a99aa71d1b0e52f8d03"
  "cereal|https://github.com/USCiLab/cereal|v1.3.2|ebef1e929807629befafbb2918ea1a08c7194554"
  "onetbb|https://github.com/uxlfoundation/oneTBB|v2021.13.2|8603fefcc672f90561ae348dbd60f81f38e8a8e3"
  "nlopt|https://github.com/stevengj/nlopt|v2.7.1|09b3c2a6da71cabcb98d2c8facc6b83d2321ed71"
  "libnoise|https://github.com/SoftFever/Orca-deps-libnoise|1.0|f25d5331570ae109f0e645cb729ecab155612714"
  "occt|https://github.com/Open-Cascade-SAS/OCCT|V7_8_1|bd2a789f15235755ce4d1a3b07379a2e062fdc2e"
  "emscripten|https://github.com/emscripten-core/emscripten|3.1.74|1092ec30a3fb1d46b1782ff1b4db5094d3d06ae5"
  # Emscripten port (tools/ports/zlib.py fetches the GitHub archive of this tag)
  "zlib|https://github.com/madler/zlib|v1.2.13|04f42ceca40f73e2978b50e93806c2a18c1281fc"
)
# Emscripten 3.1.74 ports, verified against the SHA-512 pinned in emscripten/tools/ports/*.py.
# name|sha512|url
PORTS=(
  "libpng-1.6.39.tar.gz|19851afffbe2ffde62d918f7e9017dec778a7ce9c60c75cdc65072f086e6cdc9d9895eb7b207535a84cb5f4ead77ebc2aa9d80025f153662903023e1f7ab9bae|https://storage.googleapis.com/webassembly/emscripten-ports/libpng-1.6.39.tar.gz"
  "jpegsrc.v9c.tar.gz|b2affe9a1688bd49fc033f4682c4a242d4ee612f1affaef532f5adcb4602efc4433c4a52a4b3d69e7440ff1f6413b1b041b419bc90efd6d697999961a9a6afb7|https://storage.googleapis.com/webassembly/emscripten-ports/jpegsrc.v9c.tar.gz"
)
# name|url [mirror …]
TARBALLS=(
  "boost_1_83_0.tar.gz|https://archives.boost.org/release/1.83.0/source/boost_1_83_0.tar.gz https://sourceforge.net/projects/boost/files/boost/1.83.0/boost_1_83_0.tar.gz/download"
  "gmp-6.3.0.tar.xz|https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz https://gmplib.org/download/gmp/gmp-6.3.0.tar.xz https://mirrors.kernel.org/gnu/gmp/gmp-6.3.0.tar.xz"
  "mpfr-4.2.1.tar.xz|https://ftp.gnu.org/gnu/mpfr/mpfr-4.2.1.tar.xz https://www.mpfr.org/mpfr-4.2.1/mpfr-4.2.1.tar.xz https://mirrors.kernel.org/gnu/mpfr/mpfr-4.2.1.tar.xz"
  "CGAL-5.6.2.tar.xz|https://github.com/CGAL/cgal/releases/download/v5.6.2/CGAL-5.6.2.tar.xz"
  "eigen-5.0.1.tar.gz|https://gitlab.com/libeigen/eigen/-/archive/5.0.1/eigen-5.0.1.tar.gz"
  "expat-2.5.0.tar.xz|https://github.com/libexpat/libexpat/releases/download/R_2_5_0/expat-2.5.0.tar.xz"
)

missing=()
for entry in "${GIT_SOURCES[@]}"; do
  IFS='|' read -r name repo tag commit <<<"$entry"
  file="$name-$tag.tar.gz"
  if [ ! -s "$OUT/$file" ]; then
    echo "clone  $name $tag"
    GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 --branch "$tag" "$repo" "$WORK/$name"
    got=$(git -C "$WORK/$name" rev-parse HEAD)
    [ "$got" = "$commit" ] || { echo "MISMATCH $name: tag $tag is $got, pinned $commit" >&2; exit 1; }
    git -C "$WORK/$name" archive --format=tar --prefix="$name-$tag/" HEAD | gzip -n -9 > "$OUT/$file"
    rm -rf "$WORK/$name"
  fi
  echo "ok     $file (commit $commit)"
done

for entry in "${TARBALLS[@]}"; do
  name="${entry%%|*}"; urls="${entry#*|}"
  if [ ! -s "$OUT/$name" ]; then
    for u in $urls; do
      echo "fetch  $name ← $u"
      if curl -fsSL --retry 2 --connect-timeout 20 -o "$OUT/$name.part" "$u"; then mv "$OUT/$name.part" "$OUT/$name"; break; fi
      rm -f "$OUT/$name.part"
    done
  fi
  if [ ! -s "$OUT/$name" ]; then echo "UNAVAILABLE $name (every mirror failed from this network)" >&2; missing+=("$name"); continue; fi
  sum=$(sha256sum "$OUT/$name" | cut -d' ' -f1)
  want=$(grep -E "  $name\$" "$LOCK" 2>/dev/null | cut -d' ' -f1 || true)
  if [ "${PIN:-0}" = "1" ]; then
    grep -vE "  $name\$" "$LOCK" 2>/dev/null > "$LOCK.tmp" || true; echo "$sum  $name" >> "$LOCK.tmp"; sort -k2 "$LOCK.tmp" > "$LOCK"; rm "$LOCK.tmp"
    echo "pinned $name $sum"
  elif [ -z "$want" ]; then echo "UNPINNED $name — run with PIN=1 on a machine that can reach the official mirror" >&2; missing+=("$name")
  elif [ "$want" != "$sum" ]; then echo "MISMATCH $name (expected $want, got $sum)" >&2; exit 1
  else echo "ok     $name"; fi
done

# GNU release signatures, shipped with the archives and checked against the GNU keyring when gpg
# is available. name|signature url
SIGNATURES=(
  "gmp-6.3.0.tar.xz|https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz.sig"
  "mpfr-4.2.1.tar.xz|https://ftp.gnu.org/gnu/mpfr/mpfr-4.2.1.tar.xz.sig"
)
for entry in "${SIGNATURES[@]}"; do
  IFS='|' read -r name url <<<"$entry"
  [ -s "$OUT/$name" ] || continue
  [ -s "$OUT/$name.sig" ] || curl -fsSL --retry 2 -o "$OUT/$name.sig" "$url" || { rm -f "$OUT/$name.sig"; echo "UNAVAILABLE $name.sig" >&2; missing+=("$name.sig"); continue; }
  if command -v gpg >/dev/null; then
    [ -s "$WORK/gnu-keyring.gpg" ] || curl -fsSL --retry 2 -o "$WORK/gnu-keyring.gpg" https://ftp.gnu.org/gnu/gnu-keyring.gpg
    GNUPGHOME="$WORK/gnupg" bash -c 'mkdir -p -m 700 "$GNUPGHOME" && gpg -q --import "$1" 2>/dev/null; gpg --verify "$2" "$3" 2>&1' _ "$WORK/gnu-keyring.gpg" "$OUT/$name.sig" "$OUT/$name" \
      | grep -q "Good signature" || { echo "BAD SIGNATURE $name" >&2; exit 1; }
    echo "ok     $name.sig (good signature, GNU keyring)"
  else echo "note   $name.sig not checked (no gpg); the SHA-256 pin still applies"; fi
done

for entry in "${PORTS[@]}"; do
  IFS='|' read -r name sha512 url <<<"$entry"
  [ -s "$OUT/$name" ] || { echo "fetch  $name"; curl -fsSL --retry 2 -o "$OUT/$name" "$url" || { rm -f "$OUT/$name"; missing+=("$name"); continue; }; }
  [ "$(sha512sum "$OUT/$name" | cut -d' ' -f1)" = "$sha512" ] || { echo "MISMATCH $name (SHA-512 differs from Emscripten's pin)" >&2; exit 1; }
  echo "ok     $name (SHA-512 = Emscripten 3.1.74 pin)"
done

cp docs/CORRESPONDING_SOURCE.md "$OUT/README.md"
cp LICENSE THIRD_PARTY_NOTICES.md "$OUT/"
cp src/lib/slicing/engines/orcawasm/manifest.ts "$OUT/spoolroom-engine-manifest.ts"
# Checksums: every archive and document first, then the GNU signatures. No failure is masked.
(cd "$OUT" && sha256sum -- *.tar.* README.md LICENSE THIRD_PARTY_NOTICES.md spoolroom-engine-manifest.ts | grep -v '\.tar\.xz\.sig$' > SHA256SUMS)
for sig in "$OUT"/*.sig; do [ -e "$sig" ] && (cd "$OUT" && sha256sum -- "$(basename "$sig")" >> SHA256SUMS); done
echo "Corresponding source in $OUT ($(du -sh "$OUT" | cut -f1))"
if [ ${#missing[@]} -gt 0 ]; then echo "INCOMPLETE: ${missing[*]}" >&2; exit 2; fi

# One deterministic archive of the whole folder (the release asset), plus its checksum.
base="$(basename "$OUT")"
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner --format=gnu -C "$(dirname "$OUT")" -cf "$OUT.tar" "$base"
(cd "$(dirname "$OUT")" && sha256sum "$base.tar" > "$base.tar.sha256")
echo "Release archive: $OUT.tar"
cat "$OUT.tar.sha256"

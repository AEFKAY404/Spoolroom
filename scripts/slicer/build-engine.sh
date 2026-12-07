#!/usr/bin/env bash
# Builds Spoolroom's slicing engine (OrcaWasm 2.4.2-patch29 + Spoolroom's model-contract patches)
# from the published corresponding-source archive, offline. docs/CORRESPONDING_SOURCE.md.
#
#   scripts/slicer/build-engine.sh <unpacked corresponding-source dir> <work dir>
#
# The source dir is the unpacked orcawasm-wasm-v2.4.2-patch29.tar (its SHA256SUMS are checked).
# Every download OrcaWasm's build script makes is served from that archive (curl/git shims), so
# the build uses exactly the pinned inputs and needs no network except Emscripten's own SDK
# (emsdk 3.1.74) and Node 26 for OrcaWasm's toolchain probe. Linux x86-64; ~3 h on 4 cores, ~25 GB.
# Resumable: dependency steps leave stamps in <work>/orcawasm/deps-install.
#
# Output: <work>/orcawasm/build-wasm/…/slicer-mt.{js,wasm} (the script prints their SHA-256).
set -euo pipefail
SRC="$(cd "$1" && pwd)"; WORK="$(mkdir -p "$2" && cd "$2" && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
(cd "$SRC" && sha256sum -c --quiet SHA256SUMS)

DL="$WORK/dl"; SHIM="$WORK/shim"; mkdir -p "$DL" "$SHIM"
for f in boost_1_83_0.tar.gz gmp-6.3.0.tar.xz mpfr-4.2.1.tar.xz CGAL-5.6.2.tar.xz expat-2.5.0.tar.xz eigen-5.0.1.tar.gz occt-V7_8_1.tar.gz \
         orcaslicer-v2.4.2.tar.gz nlohmann-json-v3.11.3.tar.gz cereal-v1.3.2.tar.gz onetbb-v2021.13.2.tar.gz; do
  [ -f "$DL/$f" ] || cp "$SRC/$f" "$DL/"
done
# The build script expects these two under their upstream archive folder names.
[ -f "$DL/nlopt-2.7.1.tar.gz" ] || { t=$(mktemp -d); tar xzf "$SRC/nlopt-v2.7.1.tar.gz" -C "$t"; mv "$t/nlopt-v2.7.1" "$t/nlopt-2.7.1"; tar czf "$DL/nlopt-2.7.1.tar.gz" -C "$t" nlopt-2.7.1; rm -rf "$t"; }
[ -f "$DL/libnoise.tar.gz" ] || { t=$(mktemp -d); tar xzf "$SRC/libnoise-1.0.tar.gz" -C "$t"; mv "$t/libnoise-1.0" "$t/Orca-deps-libnoise-1.0"; tar czf "$DL/libnoise.tar.gz" -C "$t" Orca-deps-libnoise-1.0; rm -rf "$t"; }

cat > "$SHIM/curl" <<EOF
#!/usr/bin/env bash
url=""; out=""; prev=""
for a in "\$@"; do [ "\$prev" = "-o" ] && out="\$a"; case "\$a" in http*) url="\$a";; esac; prev="\$a"; done
case "\$url" in
  *boost_1_83_0.tar.gz) f=boost_1_83_0.tar.gz;; *gmp-6.3.0.tar.xz) f=gmp-6.3.0.tar.xz;; *mpfr-4.2.1.tar.xz) f=mpfr-4.2.1.tar.xz;;
  *CGAL-5.6.2.tar.xz) f=CGAL-5.6.2.tar.xz;; *eigen-5.0.1.tar.gz) f=eigen-5.0.1.tar.gz;; *expat-2.5.0.tar.xz) f=expat-2.5.0.tar.xz;;
  *nlopt/archive/v2.7.1.tar.gz) f=nlopt-2.7.1.tar.gz;; *Orca-deps-libnoise/archive/refs/tags/1.0.tar.gz) f=libnoise.tar.gz;;
  *OCCT/archive/refs/tags/V7_8_1.tar.gz) f=occt-V7_8_1.tar.gz;;
  *) exec /usr/bin/curl "\$@";;
esac
if [ -n "\$out" ]; then cp "$DL/\$f" "\$out"; else cat "$DL/\$f"; fi
EOF
cat > "$SHIM/git" <<EOF
#!/usr/bin/env bash
if [ "\$1" = "clone" ]; then
  url=""; dir=""; for a in "\$@"; do case "\$a" in http*) url="\$a";; clone|--depth|1|--branch|-q) ;; *) [ -n "\$url" ] && dir="\$a";; esac; done
  case "\$url" in
    *SoftFever/OrcaSlicer.git) f=orcaslicer-v2.4.2.tar.gz;; *nlohmann/json.git) f=nlohmann-json-v3.11.3.tar.gz;;
    *USCiLab/cereal.git) f=cereal-v1.3.2.tar.gz;; *oneTBB.git) f=onetbb-v2021.13.2.tar.gz;;
    *) exec /usr/bin/git "\$@";;
  esac
  mkdir -p "\$dir" && tar xzf "$DL/\$f" -C "\$dir" --strip-components=1 && /usr/bin/git -C "\$dir" init -q && exit 0
fi
exec /usr/bin/git "\$@"
EOF
chmod +x "$SHIM/curl" "$SHIM/git"

# Toolchains: Emscripten 3.1.74 (OrcaWasm's pin) and Node 26 (its EH probe).
[ -d "$WORK/emsdk" ] || git clone -q --depth 1 https://github.com/emscripten-core/emsdk.git "$WORK/emsdk"
(cd "$WORK/emsdk" && ./emsdk install 3.1.74 >/dev/null && ./emsdk activate 3.1.74 >/dev/null)
# Emscripten 3.1.74 + the backport of emscripten-core/emscripten#26582 (a use-after-free race in
# synchronous proxying that intermittently crashed long slicing runs): engine/emscripten/.
python3 -I "$ROOT/engine/emscripten/proxying_fix.py" "$WORK/emsdk/upstream/emscripten/system/lib/pthread/proxying.c"
rm -f "$WORK"/emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten/libc-mt*.a "$WORK"/orcawasm/build-wasm/emscripten-cache-mt/sysroot/lib/wasm32-emscripten/libc-mt*.a
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 26 ]; then
  [ -d "$WORK/node26" ] || { curl -fsSLO https://nodejs.org/dist/v26.14.0/node-v26.14.0-linux-x64.tar.xz; curl -fsSL https://nodejs.org/dist/v26.14.0/SHASUMS256.txt | grep linux-x64.tar.xz | sha256sum -c -; tar xJf node-v26.14.0-linux-x64.tar.xz; mv node-v26.14.0-linux-x64 "$WORK/node26"; rm node-v26.14.0-linux-x64.tar.xz; }
  export PATH="$WORK/node26/bin:$PATH"
fi

# OrcaWasm at its pinned tag, with Spoolroom's bridge patches: engine model contract 1
# (engine/orcawasm/spoolroom_model_patch.py) and contract 2 on top (spoolroom_model_v2_patch.py).
if [ ! -d "$WORK/orcawasm" ]; then
  mkdir -p "$WORK/orcawasm" && tar xzf "$SRC/orcawasm-wasm-v2.4.2-patch29-multithreaded.tar.gz" -C "$WORK/orcawasm" --strip-components=1
  python3 -I "$ROOT/engine/orcawasm/spoolroom_model_patch.py" "$WORK/orcawasm/bridge/slicer.cpp"
  python3 -I "$ROOT/engine/orcawasm/spoolroom_model_v2_patch.py" "$WORK/orcawasm/bridge/slicer.cpp"
fi
# Emscripten's zlib/libpng/libjpeg ports from the archive (libpng and libjpeg match Emscripten's
# SHA-512 pins; zlib is the same pinned tag, repacked), so the ports step needs no download.
for cache in "$WORK/emsdk/upstream/emscripten/cache/ports" "$WORK/orcawasm/build-wasm/emscripten-cache-mt/ports"; do
  mkdir -p "$cache/zlib" "$cache/libpng" "$cache/libjpeg"
  [ -d "$cache/zlib/zlib-1.2.13" ] || { tar xzf "$SRC/zlib-v1.2.13.tar.gz" -C "$cache/zlib"; mv "$cache/zlib/zlib-v1.2.13" "$cache/zlib/zlib-1.2.13"; }
  [ -d "$cache/libpng/libpng-1.6.39" ] || tar xzf "$SRC/libpng-1.6.39.tar.gz" -C "$cache/libpng"
  [ -d "$cache/libjpeg/jpeg-9c" ] || tar xzf "$SRC/jpegsrc.v9c.tar.gz" -C "$cache/libjpeg"
  echo "https://github.com/madler/zlib/archive/refs/tags/v1.2.13.tar.gz" > "$cache/zlib/.emscripten_url"
  echo "https://storage.googleapis.com/webassembly/emscripten-ports/libpng-1.6.39.tar.gz" > "$cache/libpng/.emscripten_url"
  echo "https://storage.googleapis.com/webassembly/emscripten-ports/jpegsrc.v9c.tar.gz" > "$cache/libjpeg/.emscripten_url"
done
# Source paths compiled into assertion strings are mapped to OrcaWasm CI's checkout path, so the
# binaries carry no local path and the unpatched build matches OrcaWasm's published binaries.
export EXTRA_CXX_FLAGS="-fwasm-exceptions -pthread -ffile-prefix-map=$WORK/orcawasm=/home/runner/work/OrcaWasm/OrcaWasm"
export PATH="$SHIM:$PATH" EMSDK="$WORK/emsdk"
(cd "$WORK/orcawasm" && bash scripts/build-local-wsl.sh)
find "$WORK/orcawasm/build-wasm" -name 'slicer-mt.js' -o -name 'slicer-mt.wasm' | xargs sha256sum

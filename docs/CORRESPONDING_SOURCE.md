# Corresponding source

Spoolroom is licensed under **AGPL-3.0-or-later**. Anyone who uses a deployed Spoolroom, or
receives its code, is entitled to the complete corresponding source of what they ran. This
covers two things:

1. **Spoolroom itself:**
   - the public repository https://github.com/AEFKAY404/Spoolroom, at the tag of the
     deployed version (`v<version>`, for example `v1.2.0`);
   - the version, the source link and the build identifier appear on the **Open source**
     page (`/open-source`, no sign-in needed) and under **Settings → Open source**.
2. **The slicing engine Spoolroom serves to browsers** (OrcaWasm, AGPL-3.0, conveyed as object
   code: `slicer-mt.js` + `slicer-mt.wasm`). Since v2.6 Spoolroom builds it itself: OrcaWasm
   `wasm-v2.4.2-patch29-multithreaded` plus **Spoolroom's patches** to its bridge
   (v2.7: build `wasm-v2.4.2-patch29-multithreaded+spoolroom.2`). Its complete corresponding source is:
   - the release **`engine-orcawasm-2.4.2-patch29-source`** of the public repository — every
     input of the build (OrcaWasm, OrcaSlicer, all dependencies, Emscripten), unchanged;
   - plus, in the public repository at the tag of the deployed version: the patches
     (`engine/orcawasm/spoolroom_model_patch.py`, `engine/orcawasm/spoolroom_model_v2_patch.py`, `engine/emscripten/proxying_fix.py`), the build script that applies them to those
     inputs (`scripts/slicer/build-engine.sh`) and the resulting binaries (`engine/dist/`);
   - it is linked from the Open source page, Settings and the slicing panel;
   - the licence texts of every component compiled into the engine are served with the app
     at `/licenses/engine/` (`scripts/licenses/engine-licenses.sh`).

   An upstream repository link alone isn't relied on: the release is a complete copy kept
   for as long as this engine build is served (AGPL §6(d)).

## The engine build

| | |
|---|---|
| Engine artifacts (v2.7) | `engine/dist/2.4.2-patch29-sr2/slicer-mt.js` and `slicer-mt.wasm`; the full SHA-256 hashes are in `src/lib/slicing/engines/orcawasm/manifest.ts`. |
| Built by | Spoolroom, `scripts/slicer/build-engine.sh`: OrcaWasm tag `wasm-v2.4.2-patch29-multithreaded` (commit `60a09e04f1990be39c8f6f35dffef1a2c9e224c4`), its own build script, Emscripten 3.1.74 |
| Engine | OrcaSlicer `v2.4.2` (commit `8500fcdccaa10b5099ac20d252af3a7c560046f1`) with OrcaWasm's patches (`patches/apply.py`) — unchanged |
| Modified by Spoolroom | **Yes, the bridge only** (`bridge/slicer.cpp`, OrcaWasm's C API layer): `engine/orcawasm/spoolroom_model_patch.py` (contract 1) exposes OrcaSlicer's existing part, negative-volume and modifier volumes, per-object settings, height ranges, layer-height profiles and support/seam painting; `engine/orcawasm/spoolroom_model_v2_patch.py` (contract 2, applied after it) adds material slots per part, material painting, filament changes by height, prime tower placement from its real footprint and printable areas that don't start at 0, 0 (docs/ENGINE_CONTRACT.md). No OrcaSlicer source changes. |
| Toolchain fix | Emscripten 3.1.74's `system/lib/pthread/proxying.c` with the backport of upstream emscripten-core/emscripten#26582 (`engine/emscripten/proxying_fix.py`): an upstream-derived fix for a use-after-free race in synchronous proxying that can intermittently crash long slicing runs. The patched file is compiled into the engine's libc. |
| Previous builds | v2.6.x: `+spoolroom.1` (contract 1 only), `engine/dist/2.4.2-patch29-sr1/` at the `v2.6.0` tag: `slicer-mt.js` `4b2ab82d…a94451`, `slicer-mt.wasm` `a610b825…aed4d02a`. v2.5 and earlier: OrcaWasm's own release binaries, unmodified: `slicer-mt.js` `2ec6dced…a2500fc`, `slicer-mt.wasm` `34614074…bed574b0` — same source archive, without the patch. |
| Profiles served with it | OrcaSlicer v2.4.2 `resources/profiles` files, listed with SHA-256 in the manifest. Their source is the OrcaSlicer archive below. |

## What the source release contains

Run `scripts/slicer/corresponding-source.sh` to produce it. The script checks every archive
against a pinned commit or hash, and fails if anything differs.

| File | Source | Pinned by |
|---|---|---|
| `orcawasm-wasm-v2.4.2-patch29-multithreaded.tar.gz` | OrcaWasm: bridge, patches, CMake, build workflow, `build-local-wsl.sh` | commit `60a09e0…` |
| `orcaslicer-v2.4.2.tar.gz` | OrcaSlicer, including `resources/profiles` | commit `8500fcd…` |
| `boost_1_83_0.tar.gz` | Boost 1.83.0 | SHA-256 (`SOURCES.lock`) |
| `gmp-6.3.0.tar.xz`, `mpfr-4.2.1.tar.xz` (+ `.sig`) | GMP, MPFR, as OrcaWasm's workflow downloads them from ftp.gnu.org | SHA-256, plus the GNU release signatures (verified below) |
| `CGAL-5.6.2.tar.xz`, `eigen-5.0.1.tar.gz`, `expat-2.5.0.tar.xz` | CGAL, Eigen, Expat | SHA-256 |
| `nlohmann-json-v3.11.3`, `cereal-v1.3.2`, `onetbb-v2021.13.2`, `nlopt-v2.7.1`, `libnoise-1.0`, `occt-V7_8_1` (`.tar.gz`) | as named | commit |
| `emscripten-3.1.74.tar.gz` | Emscripten (compiler runtime and port definitions) | commit |
| `zlib-v1.2.13.tar.gz`, `libpng-1.6.39.tar.gz`, `jpegsrc.v9c.tar.gz` | Emscripten ports linked into the engine | commit / Emscripten's own SHA-512 pins |
| `README.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `spoolroom-engine-manifest.ts`, `SHA256SUMS` | this document, the licence, notices, the pinned artifact manifest, checksums of every file | |

The folder is about 385 MB. It is published as **one archive**,
`orcawasm-wasm-v2.4.2-patch29.tar`, a deterministic `tar` of the folder, with its SHA-256 in
`orcawasm-wasm-v2.4.2-patch29.tar.sha256`. Inside the archive, `SHA256SUMS` lists every
component.

**Which commit reproduces the published archive.** The archive also embeds four of this
repository's own files: this document as `README.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` and
the engine manifest.
- The published archive (SHA-256
  `639dd827131d439848884c2db2c48119aca4cc305c3e912e98383d52ac06c327`) was built at the
  release's target commit, `f1631d551064e0707df1ca0805af91dc2167d361`.
- Rebuilding there reproduces it byte for byte.
- Rebuilding at a later commit gives a different checksum only if those four files changed
  since. The engine sources and every component archive are identical.

### How GMP and MPFR were verified

Both are the exact versions OrcaWasm's workflow builds: `GMP_VERSION=6.3.0` and
`MPFR_VERSION=4.2.1`, fetched as `.tar.xz` from ftp.gnu.org. They were downloaded from
ftp.gnu.org on 2 Dec 2026 and accepted only because all of the following agree:

| Archive | GPG signature (GNU keyring, `ftp.gnu.org/gnu/gnu-keyring.gpg`) | Independent checksums |
|---|---|---|
| `gmp-6.3.0.tar.xz`, SHA-256 `a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898` | Good signature, Niels Möller (GMP maintainer), key `343C 2FF0 FBEE 5EC2 EDBE F399 F359 9FF8 28C6 7298`. The key has expired since; the signature dates from the 2023 release. The `.sig` is identical on gmplib.org. | Homebrew (`gmp.rb`), Buildroot (`gmp.hash`, "calculated after checking pgp signature"), Gentoo (size 2,094,196 and SHA-512) |
| `mpfr-4.2.1.tar.xz`, SHA-256 `277807353a6726978996945af13e52829e3abd7a9a5b7fb2793894e18f1fcbb2` | Good signature, Vincent Lefèvre (MPFR maintainer), key `A534 BE3F 83E2 41D9 1828 0AEB 5831 D11A 0D4D B02A` | The maintainer's release announcement (info-gnu, Aug 2023); OpenEmbedded (scarthgap `mpfr_4.2.1.bb`) |

The script checks the SHA-256 pins on every run. When `gpg` is available, it also re-checks
the signatures against the GNU keyring.

### Toolchain: what is included and what isn't

AGPL-3.0 §1 defines Corresponding Source to include the source of libraries the work is
linked with. It excludes "general-purpose tools or generally available free programs which
are used unmodified in performing those activities but which are not part of the work".

- **Included: Emscripten 3.1.74** (`emscripten-3.1.74.tar.gz`). Its `system/lib` is
  compiled into the engine: musl libc, libc++/libc++abi, compiler-rt, the allocator and
  pthread support. Its `src/` JavaScript runtime becomes part of `slicer-mt.js`, and
  `tools/ports` defines the ports. Those are part of the conveyed object code.
- **Included: the ports linked into the engine,** zlib, libpng and libjpeg, at the versions
  and hashes Emscripten 3.1.74 pins.
- **Included: OrcaWasm's own build tooling.** That's `scripts/prepare-emscripten-eh.py` (it
  rebuilds Emscripten's system libraries with wasm exception handling), the patches, the CMake
  files and the workflow, all in the OrcaWasm archive.
- **Not included, under the general-purpose-tools exclusion:** the compilers and build tools
  that emsdk installs, used unmodified (LLVM/Clang, Binaryen, Node.js, Python), and CMake,
  Ninja, `m4` and `texinfo` from the build machine. None of them is linked into the engine.
  They're freely available at the stated versions (`emsdk install 3.1.74`).
- **Not duplicated:** sources that live inside other archives, such as OrcaSlicer's bundled
  third-party code under `src/` and `deps/`. That is part of the OrcaSlicer archive.

### Rebuilding the engine

Follow OrcaWasm's `.github/workflows/build-wasm.yml`, or `scripts/build-local-wsl.sh`, inside
the OrcaWasm archive:
- Emscripten 3.1.74 (`emsdk install 3.1.74`) plus CMake, Ninja, Python 3, `m4` and
  `texinfo`;
- the dependency archives above, in place of the workflow's downloads;
- then `patches/apply.py` against the OrcaSlicer archive, and the CMake build in `wasm/`.

Or run `scripts/slicer/build-engine.sh <unpacked archive> <work dir>`, which does exactly that
offline from the archive (curl/git shims serve every pinned download, and Emscripten's
zlib/libpng/libjpeg ports come from the archive), then applies Spoolroom's patch. About 3 hours
on 4 cores and 25 GB.

Reproducibility (v2.6): built from this archive **without** the patch, the engine differs from
OrcaWasm's published binaries only in embedded build-directory paths (source file names in
assertion strings: `/home/runner/work/OrcaWasm/OrcaWasm/…` versus the local path; a 48-byte data
offset in `slicer-mt.js`), and its G-code is byte-identical on the representative printer set
(see docs/PRINTER_VALIDATION.md, v2.6 requalification).

## Publishing the release (maintainers)

```bash
scripts/slicer/corresponding-source.sh
```

It must end with "Release archive:" and not "INCOMPLETE". Then:

1. Create the release `engine-orcawasm-2.4.2-patch29-source` (not marked latest) in the
   public repository.
2. Upload `dist/corresponding-source/orcawasm-wasm-v2.4.2-patch29.tar` and its `.sha256`.
3. Download the published asset without signing in and compare its SHA-256.
4. In `release/engine-release.json`, pin `engineSourceArchiveSha256` and set
   `engineSourceReleasePublished: true`.

The release check (`npm run release:check`) refuses to enable the engine in a production
build until:
- every tarball is pinned;
- the archive checksum is pinned;
- the source repository, the version tag and the release are publicly reachable;
- the published `.sha256` matches the pin.

See "Release check" in `docs/SLICER_ARCHITECTURE.md`.

## Self-hosting

If you deploy your own Spoolroom, **you** are distributing the engine. You must:
- offer the same corresponding source, for example by setting `sourceRepository` and
  `engineSourceRelease` in `release/engine-release.json` (or `NEXT_PUBLIC_SOURCE_REPOSITORY`
  and `NEXT_PUBLIC_ENGINE_SOURCE_RELEASE`) to your fork and its release;
- point users at the source of what you run: `applicationSourceRef: "commit"` (or
  `NEXT_PUBLIC_SOURCE_REF=commit`) links the exact deployed commit, if your fork is public;
- offer your own modified source if you change Spoolroom.

**Settings → Open source** shows whatever those variables point to.

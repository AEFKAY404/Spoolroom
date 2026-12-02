# Third-party notices

Spoolroom is free software: you can redistribute it and modify it under the terms of the
**GNU Affero General Public License, version 3 or (at your option) any later version**
(`AGPL-3.0-or-later`). See [LICENSE](LICENSE).

Copyright © 2026 the Spoolroom contributors.

Spoolroom is distributed WITHOUT ANY WARRANTY, without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

Spoolroom includes, or downloads at runtime, the third-party work listed below. Each keeps its
own licence and copyright notices; adopting AGPL-3.0 for Spoolroom does not change them.

## 1. Slicing engine (downloaded only when a user slices)

OrcaWasm `wasm-v2.4.2-patch29-multithreaded` (`slicer-mt.js`, `slicer-mt.wasm`) is pinned by
SHA-256 in `src/lib/slicing/engines/orcawasm/manifest.ts` and served with Spoolroom's own static
files. Its complete corresponding source is offered under §6 of the AGPL; see
[docs/CORRESPONDING_SOURCE.md](docs/CORRESPONDING_SOURCE.md).

| Component | Licence | Copyright / origin |
|---|---|---|
| **OrcaWasm** (Emscripten bridge, patches, build scripts) | AGPL-3.0 | OrcaWasm contributors: https://github.com/Hiosdra/OrcaWasm |
| **OrcaSlicer 2.4.2** (libslic3r and engine) | AGPL-3.0 | SoftFever and OrcaSlicer contributors: https://github.com/SoftFever/OrcaSlicer |
| PrusaSlicer / Slic3r (OrcaSlicer's lineage) | AGPL-3.0 | Prusa Research; Alessandro Ranellucci and Slic3r contributors |
| Bambu Studio (OrcaSlicer's lineage) | AGPL-3.0 | Bambulab and contributors |
| Pressure-advance calibration pattern (inside OrcaSlicer) | GPL-3.0 | Andrew Ellis; Sineos |
| one-slicer-api glue (linked into `slicer-mt.js`) | Apache-2.0 | one-slicer-api contributors |
| Open CASCADE Technology 7.8.1 | LGPL-2.1 with Open CASCADE exception | Open Cascade SAS |
| oneTBB 2021.13.2 | Apache-2.0 | Intel Corporation and contributors |
| libnoise | LGPL-2.1 | Jason Bevins and contributors |
| GMP 6.3.0 | LGPL-3.0 / GPL-2.0 | Free Software Foundation |
| MPFR 4.2.1 | LGPL-3.0 | Free Software Foundation |
| CGAL 5.6.2 | GPL-3.0+ / LGPL-3.0+ (per package) | The CGAL Project |
| Boost 1.83.0 | BSL-1.0 | Boost contributors |
| Eigen 5.0.1 | MPL-2.0 | Eigen contributors |
| nlohmann/json 3.11.3 | MIT | Niels Lohmann |
| Expat 2.5.0 | MIT | Expat maintainers |
| cereal 1.3.2 | BSD-3-Clause | Randolph Voorhies, Shane Grant |
| NLopt 2.7.1 | MIT (parts LGPL-2.1) | Steven G. Johnson and contributors |
| zlib 1.2.13, libpng 1.6.39, libjpeg 9c (Emscripten ports) | Zlib, libpng-2.0, IJG | Jean-loup Gailly and Mark Adler; the PNG Reference Library authors; the Independent JPEG Group |
| Emscripten 3.1.74 runtime and `emmalloc` allocator | MIT / University of Illinois/NCSA | Emscripten authors |
| musl libc (Emscripten system library) | MIT | Rich Felker and musl contributors |
| libc++, libc++abi, libunwind, compiler-rt (Emscripten system libraries) | Apache-2.0 WITH LLVM-exception | LLVM project contributors |

Versions and sources come from OrcaWasm's `NOTICE.md` and its build workflow at the release tag;
the linked Emscripten ports and the `-sMALLOC=emmalloc` allocator come from its `wasm/CMakeLists.txt`.

This software is based in part on the work of the Independent JPEG Group.

**Licence texts.** Every licence above is served verbatim with the engine at
`/licenses/engine/` (index: `/licenses/engine/README.txt`), extracted from each component's own
source archive by `scripts/licenses/engine-licenses.sh`. The complete corresponding source,
including all build scripts, patches and every linked library, is the release described in
[docs/CORRESPONDING_SOURCE.md](docs/CORRESPONDING_SOURCE.md).

## 2. Printer and filament profiles (downloaded with the engine)

These are the "Sovol SV06 0.4 nozzle" machine profile, the "0.20mm Standard @Sovol SV06"
process profile, and the generic PLA, PETG, ABS, ASA and TPU filament profiles:

- They come from OrcaSlicer v2.4.2 (`resources/profiles/Sovol`, `resources/profiles/OrcaFilamentLibrary`,
  commit `8500fcdccaa10b5099ac20d252af3a7c560046f1`).
- They are part of the OrcaSlicer repository and distributed under **AGPL-3.0**.
- They include the SV06 start and end G-code, used verbatim.
- The file list and SHA-256 hashes are in the engine manifest.

## 3. Web application dependencies

These are bundled into the app or run on its server.

| Package | Licence | Notes |
|---|---|---|
| Next.js, React, React DOM | MIT | Vercel; Meta Platforms |
| @supabase/supabase-js, @supabase/ssr | MIT | Supabase |
| three.js | MIT | three.js authors |
| zod | MIT | Colin McDonnell |
| lucide-react (icons) | ISC | Lucide contributors; derived from Feather (MIT, Cole Bemis) |
| Geist and Geist Mono (fonts, `geist` package) | SIL Open Font License 1.1 | Vercel |
| tslib, @swc/helpers, styled-jsx and other transitive runtime packages | 0BSD, Apache-2.0, MIT | see the generated file |
| sharp / libvips (optional server binaries pulled in by Next.js) | Apache-2.0 / LGPL-3.0-or-later | Server-side image optimisation only. Never sent to browsers. Spoolroom doesn't use `next/image`. |
| caniuse-lite (build-time browser data) | CC-BY-4.0 | Alexis Deveria; used by the build tooling |

**Full licence texts.** The full text of every production dependency's licence is generated
at build time from `package-lock.json` (`npm run licenses`). It is served by the app at
`/licenses/THIRD-PARTY-LICENSES.txt`.

**Development-only dependencies** are not distributed with the app: Playwright, Vitest,
ESLint, TypeScript, Tailwind CSS, tsx and the Supabase CLI. Their licences are MIT,
Apache-2.0, MPL-2.0, ISC, BSD and BlueOak-1.0.0.

## 4. Repository assets

| Asset | Licence / origin |
|---|---|
| `src/app/icon.svg` (app icon) | Original Spoolroom work, AGPL-3.0-or-later |
| `tests/fixtures/models/*` | Generated for Spoolroom's tests (simple solids), AGPL-3.0-or-later |
| `tests/fixtures/gcode/real/prusaslicer/*` | Output of PrusaSlicer 2.7.2 (AGPL-3.0) run in CI on Spoolroom's fixture models with PrusaSlicer's Sovol SV06 profile. Program output; each file embeds the PrusaSlicer configuration that produced it. |
| `supabase/config.jsonc` | Supabase CLI configuration template (MIT tooling), adapted |
| `public/validation/*.stl` | Generated validation models (a 60 × 60 mm patch, a 20 mm cube), AGPL-3.0-or-later |
| `docs/images/*.png` | Screenshots of Spoolroom with the fictional development seed data (`supabase/seed.sql`), AGPL-3.0-or-later |
| `public/licenses/engine/*` | Verbatim licence texts of the engine's components (each under its own terms) |

## 5. Licensing notes and open questions

- **Spoolroom's version choice.** Spoolroom's own code is AGPL-3.0-**or-later**. OrcaSlicer's
  README states "version 3" without "or later". The distributed combination is therefore
  conveyed under AGPL-3.0, which both allow.
- **OrcaSlicer's own components.** OrcaSlicer mentions an optional **Bambu networking
  plugin** built on non-free libraries. It is **not** part of OrcaWasm's engine build and is
  not distributed by Spoolroom.
- **Static linking of LGPL libraries (GMP, MPFR, OCCT, libnoise, parts of NLopt) into the
  engine.** LGPL-3.0 §4 and LGPL-2.1 §6 require that users can relink the combined work
  with a modified library. The engine's complete corresponding source, with its build
  scripts, satisfies this: everything needed to rebuild it with a changed library is in the
  release. OCCT additionally grants a static-linking exception.
- **GMP's dual licence.** GMP is used under LGPL-3.0 (the GPL-2.0 option isn't needed).
- **CGAL.** The CGAL packages OrcaSlicer uses (mesh processing) are GPL-3.0-or-later; GPL-3.0
  §13 and AGPL-3.0 §13 allow the combination, and the whole engine's source is offered.
- **libnoise.** The pinned archive (`SoftFever/Orca-deps-libnoise` 1.0) contains no licence
  file. OrcaWasm's notices state LGPL-2.1, which matches the original libnoise project.
  Spoolroom follows that statement and ships the LGPL-2.1 text; this is an upstream gap,
  noted here rather than resolved.
- **Installation Information** (GPL-3.0/AGPL-3.0 §6, LGPL-3.0 §4(e)) applies to "User
  Products" (consumer devices conveyed with the software). A web application served to
  general-purpose browsers isn't one, so no installation keys or methods are owed beyond
  the build instructions.
- **Profiles.** Treating the profile JSON as AGPL-licensed material is the conservative
  reading; much of it is factual settings.
- **Fixture G-code.** Program output is generally not covered by the program's licence. The
  PrusaSlicer-generated fixtures carry PrusaSlicer's configuration comments and are kept with
  attribution.
- **Not legal advice.** This file is an engineering inventory. If Spoolroom is ever offered
  commercially or bundled differently, have it reviewed.

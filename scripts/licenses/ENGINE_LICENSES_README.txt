LICENCE TEXTS FOR THE SLICING ENGINE (OrcaWasm wasm-v2.4.2-patch29-multithreaded)

The files slicer-mt.js and slicer-mt.wasm, which Spoolroom serves to browsers when a user
slices, are a combined work built from the components below. Each component keeps its own
licence; the texts in this directory were extracted verbatim from the component's own source
archive in the engine's complete corresponding source (see the Open source page of this
Spoolroom deployment, or docs/CORRESPONDING_SOURCE.md in the Spoolroom source).

The combined engine is conveyed under the GNU Affero General Public License, version 3
(orcaslicer-LICENSE.txt, orcawasm-LICENSE.txt). Its complete corresponding source, including
build scripts, patches and every linked library, is offered at no charge from the
corresponding-source release linked on the Open source page.

Component                                        Licence                              File(s)
----------------------------------------------   ----------------------------------   -------------------------------------------
OrcaWasm (bridge, patches, build scripts)        AGPL-3.0                             orcawasm-LICENSE.txt, orcawasm-NOTICE.md
OrcaSlicer 2.4.2 / PrusaSlicer / Slic3r /        AGPL-3.0 (parts GPL-3.0)             orcaslicer-LICENSE.txt
  Bambu Studio lineage
one-slicer-api glue 0.7.0 (in slicer-mt.js)      Apache-2.0                           onetbb-LICENSE.txt (same licence text)
Open CASCADE Technology 7.8.1                    LGPL-2.1 + Open CASCADE exception    occt-LICENSE_LGPL_21.txt, occt-OCCT_LGPL_EXCEPTION.txt
oneTBB 2021.13.2                                 Apache-2.0                           onetbb-LICENSE.txt
libnoise 1.0 (SoftFever/Orca-deps-libnoise,      LGPL-2.1-or-later (per-file notice,  libnoise-NOTICE.txt, libnoise-LGPL-2.1.txt
  = unmodified SourceForge libnoise 1.0)         Copyright (C) 2003, 2004 Jason Bevins)
GMP 6.3.0                                        LGPL-3.0 (used under LGPL-3.0;       gmp-COPYING.LESSERv3.txt, gmp-COPYINGv3.txt,
                                                 dual GPL-2.0)                        gmp-COPYINGv2.txt
MPFR 4.2.1                                       LGPL-3.0-or-later                    mpfr-COPYING.LESSER.txt, mpfr-COPYING.txt
CGAL 5.6.2                                       GPL-3.0-or-later / LGPL-3.0-or-later cgal-LICENSE*.txt
                                                 per package
Boost 1.83.0                                     BSL-1.0                              boost-LICENSE_1_0.txt
Eigen 5.0.1                                      MPL-2.0                              eigen-COPYING.MPL2.txt, eigen-COPYING.README.txt
nlohmann/json 3.11.3                             MIT                                  nlohmann-json-LICENSE.MIT.txt
cereal 1.3.2                                     BSD-3-Clause                         cereal-LICENSE.txt
NLopt 2.7.1                                      LGPL-2.1+ / MIT (per file)           nlopt-COPYING.txt, nlopt-COPYRIGHT.txt
Expat 2.5.0                                      MIT                                  expat-COPYING.txt
zlib 1.2.13 (Emscripten port)                    zlib                                 zlib-LICENSE.txt
libpng 1.6.39 (Emscripten port)                  libpng-2.0                           libpng-LICENSE.txt
libjpeg 9c (Emscripten port)                     IJG                                  libjpeg-README.txt
Emscripten 3.1.74 runtime and emmalloc           MIT / University of Illinois NCSA    emscripten-LICENSE.txt
musl libc (Emscripten system library)            MIT                                  musl-COPYRIGHT.txt
libc++, libc++abi, libunwind, compiler-rt        Apache-2.0 WITH LLVM-exception       libcxx-LICENSE.txt, libcxxabi-LICENSE.txt,
  (Emscripten system libraries)                                                       libunwind-LICENSE.txt, compiler-rt-LICENSE.txt

This software is based in part on the work of the Independent JPEG Group.

SHA256SUMS lists the checksum of every file in this directory.

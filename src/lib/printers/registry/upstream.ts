/**
 * Pinned upstream for the printer registry (docs/PRINTER_REGISTRY.md). The importer refuses any
 * other input: the archive must have exactly this SHA-256, and the profile tree inside it must
 * hash to `treeSha256` (sorted `<sha256>  <path>` lines of every listed preset file).
 *
 * The archive is the same OrcaSlicer source archive that is part of the engine's published
 * corresponding source (docs/SLICER_LICENSING.md), so the profiles and the engine come from one
 * revision.
 */
export const REGISTRY_UPSTREAM = {
  project: "OrcaSlicer",
  tag: "v2.4.2",
  commit: "8500fcdccaa10b5099ac20d252af3a7c560046f1",
  archive: { file: "orcaslicer-v2.4.2.tar.gz", sha256: "010bc5f8479c39042edb8690164afa25561735acc52edf5a0088e60c23bf6113" },
  /** sorted `<sha256>  <path>` lines of every listed preset file in the archive. */
  treeSha256: "aaa28af68792ad35a8dd2fbc2306359288cb59810bc680418cb065f045494019",
  license: "AGPL-3.0",
} as const;

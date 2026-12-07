import release from "../../release/engine-release.json";
import { ORCAWASM } from "./slicing/engines/orcawasm/manifest";

/**
 * Where users of this deployment get its source (AGPL-3.0 §13) and the slicing engine's
 * corresponding source (§6). Self-hosters point these at their own fork with
 * NEXT_PUBLIC_SOURCE_REPOSITORY / NEXT_PUBLIC_ENGINE_SOURCE_RELEASE (docs/CORRESPONDING_SOURCE.md).
 */
export function openSourceInfo() {
  const repo = (process.env.NEXT_PUBLIC_SOURCE_REPOSITORY || release.sourceRepository).replace(/\/$/, "");
  const commit = process.env.NEXT_PUBLIC_COMMIT_SHA || "";
  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
  // The deployment's source: the public repository at this version's tag (the default), or at
  // the deployed commit when that commit is itself public (a self-hosted fork).
  const refMode = process.env.NEXT_PUBLIC_SOURCE_REF || release.applicationSourceRef;
  const ref = refMode === "commit" ? commit : version ? `v${version}` : "";
  const sourcePublished = process.env.NEXT_PUBLIC_SOURCE_REPOSITORY ? true : release.applicationSourcePublished;
  const engineAvailable = process.env.NEXT_PUBLIC_SLICING_ENGINE === "available";
  return {
    /** Source links are shown only once the repository is public (no dead links). */
    sourcePublished,
    /** Whether this deployment serves the slicing engine at all. */
    engineAvailable,
    name: "Spoolroom",
    version,
    /** Identifies the build; with `version-tag` it is not necessarily a public commit. */
    commit,
    license: "GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)",
    repository: repo,
    sourceRef: ref,
    sourceForThisVersion: ref ? `${repo}/tree/${ref}` : repo,
    licenseUrl: "/licenses/LICENSE.txt",
    noticesUrl: "/licenses/THIRD_PARTY_NOTICES.md",
    dependencyLicenses: "/licenses/THIRD-PARTY-LICENSES.txt",
    engineLicenses: "/licenses/engine/README.txt",
    engine: {
      name: ORCAWASM.name,
      version: ORCAWASM.engineVersion,
      build: ORCAWASM.build,
      license: "AGPL-3.0",
      upstream: ORCAWASM.source,
      orcaslicer: ORCAWASM.upstreamSource,
      /** Every unchanged input of the build (OrcaWasm, OrcaSlicer, dependencies, Emscripten): the archive release. */
      correspondingSource: process.env.NEXT_PUBLIC_ENGINE_SOURCE_RELEASE || release.engineSourceRelease,
      /** Spoolroom's patches, build script and the binaries: `engine/` and `scripts/slicer/` at this version's tag. */
      patches: ref ? `${repo}/tree/${ref}/engine` : `${repo}/tree/main/engine`,
      buildScript: ref ? `${repo}/blob/${ref}/scripts/slicer/build-engine.sh` : `${repo}/blob/main/scripts/slicer/build-engine.sh`,
      sourceDoc: ref ? `${repo}/blob/${ref}/docs/CORRESPONDING_SOURCE.md` : `${repo}/blob/main/docs/CORRESPONDING_SOURCE.md`,
      sha256: { js: ORCAWASM.artifacts.js.sha256, wasm: ORCAWASM.artifacts.wasm.sha256 },
    },
  };
}

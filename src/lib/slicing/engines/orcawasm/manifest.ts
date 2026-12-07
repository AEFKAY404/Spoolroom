/**
 * Pinned OrcaWasm engine and upstream OrcaSlicer profiles (docs/SLICER_LICENSING.md).
 *
 * Nothing here is downloaded at runtime from third-party URLs: `npm run engine:fetch`
 * (scripts/slicer/fetch-orcawasm.mjs) fetches exactly these files, checks every SHA-256 and
 * writes them under the git-ignored `public/engines/`. The browser then loads them from
 * Spoolroom's own origin and checks the hashes again before running anything.
 *
 * Experimental and local-development only: AGPL-3.0, not approved for distribution.
 */
export const ORCAWASM = {
  id: "orcawasm",
  name: "OrcaSlicer (OrcaWasm)",
  engineVersion: "2.4.2",
  /**
   * v2.7: OrcaWasm wasm-v2.4.2-patch29-multithreaded with Spoolroom's bridge patches (engine model
   * contracts 1 and 2: engine/orcawasm/spoolroom_model_patch.py, spoolroom_model_v2_patch.py),
   * built by scripts/slicer/build-engine.sh from the published corresponding source. Upstream
   * engine unchanged.
   */
  build: "wasm-v2.4.2-patch29-multithreaded+spoolroom.2",
  apiVersion: "0.7.0",
  /** v2.6: the engine implements Spoolroom's model contract 1 (docs/ENGINE_CONTRACT.md). */
  modelContract: true as boolean,
  /** v2.7: and contract 2 (material slots, filament changes by height, prime tower placement, centre-origin beds). */
  modelContractVersion: 2,
  license: "AGPL-3.0",
  /** Upstream OrcaWasm at the pinned tag (immutable). Spoolroom's patches: `engine/` at the app's version tag. */
  source: "https://github.com/Hiosdra/OrcaWasm/tree/wasm-v2.4.2-patch29-multithreaded",
  upstreamSource: "https://github.com/SoftFever/OrcaSlicer/tree/v2.4.2",
  /** Same-origin directory the fetch script writes to (under public/); versioned, so caches never mix builds. */
  basePath: "/engines/orcawasm/2.4.2-patch29-sr2",
  artifacts: {
    js: {
      file: "slicer-mt.js",
      /** Kept in the repository (engine/dist/); the URL is the public copy at the tag that first shipped it (immutable). */
      path: "engine/dist/2.4.2-patch29-sr2/slicer-mt.js",
      url: "https://raw.githubusercontent.com/AEFKAY404/Spoolroom/v2.7.0/engine/dist/2.4.2-patch29-sr2/slicer-mt.js",
      sha256: "b385c8821039fd3ba47a9aba2b659f57a34b29f97d255b07cf41a0183cef7a6d",
      bytes: 150_156,
    },
    wasm: {
      file: "slicer-mt.wasm",
      path: "engine/dist/2.4.2-patch29-sr2/slicer-mt.wasm",
      url: "https://raw.githubusercontent.com/AEFKAY404/Spoolroom/v2.7.0/engine/dist/2.4.2-patch29-sr2/slicer-mt.wasm",
      sha256: "c1cf1f18ce971fd61bc844a745a0414be1cd213649e269351e6b9272378d897d",
      bytes: 29_077_873,
    },
  },
  /**
   * The previous production engine (v2.6.x, contract 1), kept as the known-good rollback target:
   * redeploying a v2.6.2 build serves it (engine/dist/2.4.2-patch29-sr1 at that tag).
   */
  previous: {
    build: "wasm-v2.4.2-patch29-multithreaded+spoolroom.1",
    js: { url: "https://raw.githubusercontent.com/AEFKAY404/Spoolroom/v2.6.0/engine/dist/2.4.2-patch29-sr1/slicer-mt.js", sha256: "4b2ab82d639719c952c467dae5441b13a0edf0a3379d80e94d0c16eb59a94451" },
    wasm: { url: "https://raw.githubusercontent.com/AEFKAY404/Spoolroom/v2.6.0/engine/dist/2.4.2-patch29-sr1/slicer-mt.wasm", sha256: "a610b8254f6dc645c0b23c40c79594296d778f4a4012843963c1e573aed4d02a" },
  },
  /** The unpatched OrcaWasm release (v2.5.x and earlier). */
  upstreamRelease: {
    build: "wasm-v2.4.2-patch29-multithreaded",
    js: { url: "https://github.com/Hiosdra/OrcaWasm/releases/download/wasm-v2.4.2-patch29-multithreaded/slicer-mt.js", sha256: "2ec6dced8758befae27f0e7adc7cb18273b14fb5db49f90c61876656ba2500fc" },
    wasm: { url: "https://github.com/Hiosdra/OrcaWasm/releases/download/wasm-v2.4.2-patch29-multithreaded/slicer-mt.wasm", sha256: "34614074e543bf51ca923606279673efaf8b628f80b513b96cb51c923ed574b0" },
  },
  profiles: {
    file: "profiles.json",
    /** OrcaSlicer v2.4.2 tag commit. */
    commit: "8500fcdccaa10b5099ac20d252af3a7c560046f1",
    root: "resources/profiles/",
    /** Upstream files and their SHA-256, in the order a chain is applied (base first). */
    files: [
      ["Sovol/machine/fdm_machine_common.json", "0e60d8a4d8d4377b82fb4b4554fc484b14b377a91937507e584d3e77960e2da9"],
      ["Sovol/machine/Sovol SV06 0.4 nozzle.json", "3228bd4921cab2b9afe80e6a9f3fc9b032e2bb5370ae6b0afc9a00380ab87fcb"],
      ["Sovol/process/fdm_process_common.json", "3652b01aa6422c0a3f971e4a200bf922e845a24a66867ba214c5c4afb12310cf"],
      ["Sovol/process/0.20mm Standard @Sovol SV06.json", "09754d50a7034cedefac1e10cbc663d03a3d68cfe5f000bb19c49d7f0b9bdb23"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "e50153a9d859235a9d477cc5c114174635561093b508e111fd2be4186c3f49fc"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_pla.json", "0dc0e0679ce186a559b4e8bf19d4f298c27d9bfe77a9ac91fd31ecb5e0c6e10a"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_pet.json", "5c298d355fc33f758f896e2614cda22d38054703961ba37bc7e8e12cc0802075"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_abs.json", "d6da0ad82e51b7075812c69e53c6b7b4ffea8ae46fd6a03b398e1ad1ffd941b0"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_asa.json", "e69709a3c3976e3d7869eef009ba2cd375562981d28a04607029cfa08cf56d75"],
      ["OrcaFilamentLibrary/filament/base/fdm_filament_tpu.json", "832cc63f3911608ac36a017c5570a222c30fbe3e36e1c0f21b855dc13c5671f9"],
      ["OrcaFilamentLibrary/filament/Generic PLA @System.json", "53884fd5b73f524f2abc62c3d8175196d741f15662bec5387cf564e0d78bae00"],
      ["OrcaFilamentLibrary/filament/Generic PETG @System.json", "da1c4e1702a7c1fab4f73371a7b6f42c3635c9d76b9698aa10602bb6613bcfe5"],
      ["OrcaFilamentLibrary/filament/Generic ABS @System.json", "e50ae4ddb5aa7dc1e639c33fba6617a113c12899f2a1b1701e7157dbfab3d140"],
      ["OrcaFilamentLibrary/filament/Generic ASA @System.json", "472093fc4788d113f34f19a8a4858595db2c861b449e16074dd51db35f3a09d1"],
      ["OrcaFilamentLibrary/filament/Generic TPU @System.json", "5ec4cd1afc0d98259d996eb05b4359867d162709398ec330ba7cf3f41be334c5"],
    ] as const,
    /** Profile chains (upstream file paths, base first). */
    machine: { sv06: ["Sovol/machine/fdm_machine_common.json", "Sovol/machine/Sovol SV06 0.4 nozzle.json"] },
    process: { sv06: ["Sovol/process/fdm_process_common.json", "Sovol/process/0.20mm Standard @Sovol SV06.json"] },
    filament: {
      PLA: ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "OrcaFilamentLibrary/filament/base/fdm_filament_pla.json", "OrcaFilamentLibrary/filament/Generic PLA @System.json"],
      PETG: ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "OrcaFilamentLibrary/filament/base/fdm_filament_pet.json", "OrcaFilamentLibrary/filament/Generic PETG @System.json"],
      ABS: ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "OrcaFilamentLibrary/filament/base/fdm_filament_abs.json", "OrcaFilamentLibrary/filament/Generic ABS @System.json"],
      ASA: ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "OrcaFilamentLibrary/filament/base/fdm_filament_asa.json", "OrcaFilamentLibrary/filament/Generic ASA @System.json"],
      TPU: ["OrcaFilamentLibrary/filament/base/fdm_filament_common.json", "OrcaFilamentLibrary/filament/base/fdm_filament_tpu.json", "OrcaFilamentLibrary/filament/Generic TPU @System.json"],
    },
    /**
     * Profile metadata keys that identify a preset rather than configure the engine; they are
     * removed before a fragment is applied.
     */
    metadataKeys: [
      "type", "name", "inherits", "from", "setting_id", "instantiation", "compatible_printers", "compatible_printers_condition",
      "renamed_from", "filament_id", "printer_model", "default_print_profile", "default_filament_profile", "printer_settings_id",
      "print_settings_id", "filament_settings_id", "version", "description",
    ] as const,
  },
} as const;

export type OrcaFilamentBase = keyof typeof ORCAWASM.profiles.filament;

/**
 * OrcaWasm engine host: runs one-slicer-api sessions for Spoolroom's contract. Shared by the
 * browser slicing worker (src/workers/slicer.worker.ts) and the Node engine tests, so the code
 * that is tested is the code that runs. It never reads or writes storage or the network; the
 * artifact, wasm bytes and profiles are handed to it already verified.
 */
import { SLICING_CONTRACT_VERSION, settingsHash, type SlicerCapabilities, type SliceProgress, type SliceRequest, type SliceResult } from "../../contract";
import { ORCAWASM } from "./manifest";
import { ORCA_SETTINGS_SUPPORT, orcaProfileChain, orcaProject, profileFragment, toOrcaSettings } from "./mapping";

/** The parts of the one-slicer-api binding used here (OrcaWasm's OneSlicerEngine). */
interface OsSession {
  applyProfile(format: string, data: Uint8Array): Promise<void>;
  setObjects(blob: Uint8Array, manifest: unknown): Promise<void>;
  slice(request: unknown, options?: { signal?: AbortSignal; onProgress?: (p: { percent: number | null; stage: string }) => void }): Promise<OsSliceResult>;
  getAsset(id: string): Promise<Uint8Array>;
  dispose(): Promise<void>;
}
interface OsSliceResult {
  warnings?: { message?: string; code?: string }[];
  plateResults: {
    plateId: string;
    warnings?: { message?: string; code?: string }[];
    assets: { id: string; kind: string }[];
    statistics?: { filament?: { totalLengthMm?: number; totalMassG?: number; totalVolumeCm3?: number }; timeSeconds?: { normal?: number } };
  }[];
}
export interface OsEngine {
  capabilities: { api?: { version?: string }; features?: Record<string, string> };
  createSession(): Promise<OsSession>;
  dispose(): Promise<void>;
}
export interface OsArtifact {
  createEngine(options: { runtime: Record<string, unknown> }): Promise<OsEngine>;
}

/** Verified upstream profile files, keyed by path (scripts/slicer/fetch-orcawasm.ts). */
export interface ProfileBundle {
  commit: string;
  files: Record<string, { sha256: string; text: string }>;
}

/** Checks a profile bundle against the pinned manifest with the given SHA-256 function. */
export function verifyProfiles(bundle: ProfileBundle, sha256Hex: (text: string) => string): string | null {
  const p = ORCAWASM.profiles;
  if (!bundle || bundle.commit !== p.commit) return "The slicing profiles don't match the pinned OrcaSlicer version.";
  for (const [path, expected] of p.files) {
    const f = bundle.files?.[path];
    if (!f || f.sha256 !== expected || sha256Hex(f.text) !== expected) return `Slicing profile ${path} failed its integrity check.`;
  }
  return null;
}

export function orcaCapabilities(environment: "browser-worker" | "node"): SlicerCapabilities {
  return {
    contractVersion: SLICING_CONTRACT_VERSION,
    engine: { id: ORCAWASM.id, name: ORCAWASM.name, version: ORCAWASM.engineVersion, build: ORCAWASM.build, license: ORCAWASM.license, source: ORCAWASM.source },
    runtime: {
      environment,
      requiresCrossOriginIsolation: true,
      threads: true,
      downloadBytes: ORCAWASM.artifacts.js.bytes + ORCAWASM.artifacts.wasm.bytes,
      // -sINITIAL_MEMORY=268435456 in OrcaWasm's wasm/CMakeLists.txt (grows up to 4 GiB).
      initialMemoryBytes: 268_435_456,
    },
    input: { multiObject: "supported", objectTransforms: "supported", modifierVolumes: "unsupported" },
    settings: ORCA_SETTINGS_SUPPORT,
    output: { flavors: ["marlin"], featureComments: true, layerComments: true, header: "full" },
    cancellation: "supported",
    progress: "supported",
  };
}

const enc = new TextEncoder();
const json = (v: unknown) => enc.encode(JSON.stringify(v));

function phaseOf(stage: string): SliceProgress["phase"] {
  const s = stage.toLowerCase();
  if (s.includes("g-code") || s.includes("gcode") || s.includes("export") || s.includes("finished")) return "finish";
  if (s.includes("load") || s.includes("prepar") || s.includes("arrang")) return "prepare";
  return "slice";
}

export class OrcaHost {
  private constructor(private readonly engine: OsEngine, private readonly profiles: ProfileBundle, private readonly environment: "browser-worker" | "node") {}

  static async create(artifact: OsArtifact, runtime: Record<string, unknown>, profiles: ProfileBundle, environment: "browser-worker" | "node"): Promise<OrcaHost> {
    const engine = await artifact.createEngine({ runtime });
    if (engine.capabilities?.api?.version !== ORCAWASM.apiVersion) throw new Error(`Engine reports one-slicer-api ${engine.capabilities?.api?.version ?? "unknown"}, expected ${ORCAWASM.apiVersion}.`);
    for (const f of ["project.slice", "runtime.cancellation", "runtime.progress", "config.profileApply"]) {
      if (engine.capabilities?.features?.[f] !== "supported") throw new Error(`Engine doesn't support ${f}.`);
    }
    return new OrcaHost(engine, profiles, environment);
  }

  capabilities() {
    return orcaCapabilities(this.environment);
  }

  /** The exact native fragments applied for a request (also used by the configuration tests). */
  fragments(req: SliceRequest): { format: string; data: Record<string, unknown>; source: string }[] {
    const chain = orcaProfileChain(req.settings, req.printer).map((path) => ({
      format: "orca.profile-json",
      data: profileFragment(JSON.parse(this.profiles.files[path].text)),
      source: `OrcaSlicer ${this.profiles.commit.slice(0, 7)}:${path}`,
    }));
    return [...chain, { format: "orca.native-json", data: toOrcaSettings(req.settings, req.printer), source: "Spoolroom settings" }];
  }

  /** One slice in a fresh session (no state carries over between slices). */
  async slice(req: SliceRequest, opts: { signal?: AbortSignal; onProgress?: (p: SliceProgress) => void } = {}): Promise<SliceResult> {
    const t0 = performance.now();
    const stages: string[] = [];
    const session = await this.engine.createSession();
    try {
      opts.onProgress?.({ phase: "prepare", message: "Applying printer, material and print settings", fraction: null });
      for (const f of this.fragments(req)) {
        try {
          await session.applyProfile(f.format, json(f.data));
        } catch (e) {
          throw new Error(`The engine rejected ${f.source}: ${(e as Error).message}`);
        }
      }
      if (opts.signal?.aborted) throw abortError();
      opts.onProgress?.({ phase: "prepare", message: "Sending the plate to the engine", fraction: null });
      const { blob, manifest } = orcaProject(req.objects);
      await session.setObjects(blob, manifest);
      const t1 = performance.now();
      const result = await session.slice(
        { schemaVersion: "0.7.0", plateSelection: "all", includeGcode: true, includeStatistics: true },
        {
          signal: opts.signal,
          onProgress: (p) => {
            if (p.stage && stages[stages.length - 1] !== p.stage) stages.push(p.stage);
            opts.onProgress?.({ phase: phaseOf(p.stage ?? ""), message: p.stage || "Slicing", fraction: typeof p.percent === "number" ? p.percent / 100 : null });
          },
        },
      );
      const sliceMs = performance.now() - t1;
      const plate = result.plateResults?.[0];
      const asset = plate?.assets?.find((a) => a.kind === "gcode");
      if (!plate || !asset) throw new Error("The engine finished without producing G-code.");
      const gcode = await session.getAsset(asset.id);
      const st = plate.statistics;
      const warnings = [...(result.warnings ?? []), ...(plate.warnings ?? [])].map((w) => w.message ?? w.code ?? "Engine warning").filter(Boolean);
      return {
        gcode,
        engine: this.capabilities().engine,
        settingsHash: settingsHash(req, this.capabilities().engine),
        experimental: true,
        engineReported: {
          printTimeS: st?.timeSeconds?.normal,
          filamentLengthMm: st?.filament?.totalLengthMm,
          filamentMassG: st?.filament?.totalMassG,
          filamentVolumeCm3: st?.filament?.totalVolumeCm3,
        },
        warnings,
        stages,
        timings: { sliceMs, totalMs: performance.now() - t0 },
      };
    } catch (e) {
      if (opts.signal?.aborted || (e as { code?: string })?.code === "CANCELLED") throw abortError();
      throw e;
    } finally {
      await session.dispose().catch(() => {});
    }
  }

  async dispose() {
    await this.engine.dispose().catch(() => {});
  }
}

export function abortError() {
  const e = new Error("Slicing was cancelled.");
  e.name = "AbortError";
  return e;
}

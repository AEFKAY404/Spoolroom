/**
 * OrcaWasm engine host: runs one-slicer-api sessions for Spoolroom's contract. Shared by the
 * browser slicing worker (src/workers/slicer.worker.ts) and the Node engine tests, so the code
 * that is tested is the code that runs. It never reads or writes storage or the network; the
 * artifact, wasm bytes and profiles are handed to it already verified.
 */
import { SLICING_CONTRACT_VERSION, settingsHash, type SlicerCapabilities, type SliceProgress, type SliceRequest, type SliceResult } from "../../contract";
import { mergeChain } from "@/lib/printers/registry/derive";
import { calibrationTemplate } from "@/lib/calibration/calibration";
import { ORCAWASM } from "./manifest";
import { colorChangeEngineInput, multiToolEngineInput } from "../../multi-material";
import { EXTRUDER_OPTION_KEYS } from "@/lib/printers/registry/classify";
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
    input: { multiObject: "supported", objectTransforms: "supported", modifierVolumes: "supported", modelContract: ORCAWASM.modelContract ? "supported" : "unsupported", materialSlots: ORCAWASM.modelContractVersion >= 2 ? "supported" : "unsupported" },
    settings: ORCA_SETTINGS_SUPPORT,
    output: { flavors: ["marlin", "klipper"], featureComments: true, layerComments: true, header: "full" },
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

/**
 * Returns the text of a registry profile file whose bytes have been checked against `sha256`
 * (the file's name in the catalog). Throws if it can't, or if the check fails.
 */
export type CatalogFileLoader = (sha256: string) => Promise<string>;

export class OrcaHost {
  private catalogFiles: CatalogFileLoader | null = null;
  private constructor(private readonly engine: OsEngine, private readonly profiles: ProfileBundle, private readonly environment: "browser-worker" | "node") {}

  /** Enables registry printers (src/lib/printers/registry): files come only through this loader. */
  useCatalog(loader: CatalogFileLoader) {
    this.catalogFiles = loader;
  }

  /** `previousEngine`: comparison tooling only — accepts the pre-v2.6 engine (no model contract). */
  static async create(artifact: OsArtifact, runtime: Record<string, unknown>, profiles: ProfileBundle, environment: "browser-worker" | "node", opts: { previousEngine?: boolean } = {}): Promise<OrcaHost> {
    const engine = await artifact.createEngine({ runtime });
    if (engine.capabilities?.api?.version !== ORCAWASM.apiVersion) throw new Error(`Engine reports one-slicer-api ${engine.capabilities?.api?.version ?? "unknown"}, expected ${ORCAWASM.apiVersion}.`);
    for (const f of ["project.slice", "runtime.cancellation", "runtime.progress", "config.profileApply", ...(ORCAWASM.modelContract && !opts.previousEngine ? ["spoolroom.model.v1", ...(ORCAWASM.modelContractVersion >= 2 ? ["spoolroom.model.v2"] : [])] : [])]) {
      if (engine.capabilities?.features?.[f] !== "supported") throw new Error(`Engine doesn't support ${f}.`);
    }
    return new OrcaHost(engine, profiles, environment);
  }

  capabilities() {
    return orcaCapabilities(this.environment);
  }

  /**
   * The exact native fragments applied for a request (also used by the configuration tests).
   * Registry printers: their upstream machine, process and filament files (base first), then the
   * documented corrections and the user's changes. The reviewed SV06: its pinned chain, then every
   * Spoolroom setting.
   */
  async fragments(req: SliceRequest): Promise<{ format: string; data: Record<string, unknown>; source: string }[]> {
    const out = await this.baseFragments(req);
    if (!req.calibration) return out;
    // Calibration: its steps appended to the printer's own layer-change template (which stays first).
    let existing = "";
    for (const f of out) if (typeof f.data.layer_change_gcode === "string") existing = f.data.layer_change_gcode;
    const steps = calibrationTemplate(req.calibration.steps, req.settings.layerHeight);
    return [...out, { format: "orca.native-json", data: { layer_change_gcode: existing ? `${existing}\n${steps}` : steps }, source: `Calibration (${req.calibration.kind})` }];
  }

  private async baseFragments(req: SliceRequest): Promise<{ format: string; data: Record<string, unknown>; source: string }[]> {
    const c = req.printer.catalog;
    if (c?.inline) {
      // A custom or imported profile: its own resolved presets, then the same corrections and changes.
      return [
        { format: "orca.profile-json", data: c.inline.machine, source: "Your printer profile (machine)" },
        { format: "orca.profile-json", data: c.inline.process, source: "Your printer profile (process)" },
        { format: "orca.profile-json", data: c.inline.filament, source: "Your printer profile (filament)" },
        { format: "orca.native-json", data: toOrcaSettings(req.settings, req.printer), source: "Spoolroom corrections and changed settings" },
      ];
    }
    if (c) {
      if (!this.catalogFiles) throw new Error("This build has no printer catalog.");
      // Each preset is resolved (its inheritance chain merged, base first) and applied as one
      // fragment, as the desktop app loads a resolved preset: a value the engine discards (an
      // obsolete percentage, say) then falls back to the engine default, not to a parent's value.
      const out: { format: string; data: Record<string, unknown>; source: string }[] = [];
      for (const [kind, list] of [["machine", c.chains.machine], ["process", c.chains.process], ["filament", c.chains.filament]] as const) {
        const files: Record<string, unknown>[] = [];
        for (const sha of list) {
          const text = await this.catalogFiles(sha);
          let data: unknown;
          try {
            data = JSON.parse(text);
          } catch {
            throw new Error(`The ${kind} profile file ${sha.slice(0, 12)} isn't valid JSON.`);
          }
          if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`The ${kind} profile file ${sha.slice(0, 12)} isn't a profile.`);
          files.push(data as Record<string, unknown>);
        }
        out.push({ format: "orca.profile-json", data: mergeChain(files), source: `OrcaSlicer ${ORCAWASM.profiles.commit.slice(0, 7)} ${kind} preset (${list.map((x) => x.slice(0, 12)).join(" → ")})` });
      }
      const mine: Record<string, unknown> = toOrcaSettings(req.settings, req.printer);
      if (c.perTool && req.printer.tools && req.printer.tools.kind !== "single") {
        // v2.7.2: per-extruder options with one value per tool (desktop's normalisation); Spoolroom's
        // own changes to them apply to every tool.
        out.push({ format: "orca.native-json", data: c.perTool, source: `Per-tool options for ${req.printer.tools.count} tools (normalised as desktop OrcaSlicer does)` });
        for (const k of EXTRUDER_OPTION_KEYS) if (typeof mine[k] === "string") mine[k] = Array.from({ length: req.printer.tools.count }, () => mine[k]);
      }
      out.push({ format: "orca.native-json", data: mine, source: "Spoolroom corrections and changed settings" });
      return out;
    }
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
      const frags = await this.fragments(req);
      for (const f of frags) {
        try {
          await session.applyProfile(f.format, json(f.data));
        } catch (e) {
          throw new Error(`The engine rejected ${f.source}: ${(e as Error).message}`);
        }
      }
      if (opts.signal?.aborted) throw abortError();
      opts.onProgress?.({ phase: "prepare", message: "Sending the plate to the engine", fraction: null });
      const { blob, manifest } = orcaProject(req.objects, { settings: req.settings, printer: req.printer });
      if (req.materials) {
        // v2.7.2: automatic multi-material (multi-material.ts multiToolEngineInput).
        // Every per-filament value as the engine resolved it (presets, then Spoolroom's changes): on a
        // multi-extruder printer OrcaSlicer remaps them per filament, and one left with a single entry
        // would give the second material zero flow (v2.7.2 finding: corrupted extrusion values).
        const resolved: Record<string, unknown> = {};
        for (const f of frags) for (const [k, v] of Object.entries(f.data as Record<string, unknown>)) resolved[k] = Array.isArray(v) ? v[0] : v;
        const mm = multiToolEngineInput(req.materials.slots, req.printer, resolved as Record<string, string>, req.settings.filamentDiameter, req.materials.purge);
        await session.applyProfile("orca.native-json", json(mm.native));
        (manifest as { plates: Record<string, unknown>[] }).plates[0].spoolroom = mm.plate;
      } else if (req.colors?.changes.length) {
        // v2.7.1: one filament per colour, manual changes, no tower (multi-material.ts).
        const mm = colorChangeEngineInput(req.colors.changes, req.colors.start, toOrcaSettings(req.settings, req.printer), req.settings.filamentDiameter);
        await session.applyProfile("orca.native-json", json(mm.native));
        (manifest as { plates: Record<string, unknown>[] }).plates[0].spoolroom = mm.plate;
      }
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

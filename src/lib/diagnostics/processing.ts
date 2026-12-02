/**
 * Categorised, actionable errors for local file processing (Studio: model import, G-code
 * preview), and a copyable diagnostic report. The report never contains file contents,
 * geometry, G-code, the file name, credentials or household data: only the app version,
 * browser capabilities, the file's extension and size, the processing stage, the category and
 * a sanitised technical detail.
 */

export type ProcessingCategory =
  | "unsupported-format"
  | "invalid-file"
  | "too-large"
  | "worker-start"
  | "parse-failed"
  | "out-of-memory"
  | "render-failed"
  | "capability-unavailable"
  | "internal";

export interface ProcessingFailure {
  category: ProcessingCategory;
  /** What the person sees: what happened and what to do. */
  message: string;
  /** Where it failed, e.g. "worker-start", "reading", "parsing", "analysing", "rendering". */
  stage: string;
  /** Sanitised technical detail for the report (never shown as the main message). */
  detail?: string;
}

export const CATEGORY_TITLES: Record<ProcessingCategory, string> = {
  "unsupported-format": "Unsupported file format",
  "invalid-file": "Invalid or truncated file",
  "too-large": "File too large",
  "worker-start": "File processor couldn't start",
  "parse-failed": "File parsing failed",
  "out-of-memory": "Not enough memory",
  "render-failed": "Geometry can't be displayed",
  "capability-unavailable": "Browser capability unavailable",
  internal: "Unexpected internal error",
};

/** The URL that repairs Studio's cached files (see src/proxy.ts) and reopens Studio. */
export function repairUrl(path = "/studio") {
  return `${path}${path.includes("?") ? "&" : "?"}repair-cache=1`;
}

/** A background worker failed before it sent anything: its script never ran. */
export function workerStartFailure(stage = "worker-start", detail = "worker error event before its first message"): ProcessingFailure {
  return {
    category: "worker-start",
    stage,
    detail,
    message: "Studio's file processor couldn't start in this browser, so your file wasn't read. Your file is fine. Repair Studio's cached files and try again.",
  };
}

const MAX_DETAIL = 400;

/**
 * Strips what must never leave the device from a technical message: the file name (and its
 * base name), URLs' query strings and fragments (Turbopack worker URLs carry bootstrap data),
 * long digit/hex runs that could be data, and anything past a fixed length.
 */
export function sanitizeDetail(detail: string | undefined, fileName?: string): string {
  if (!detail) return "";
  let s = String(detail);
  if (fileName) {
    const base = fileName.replace(/\.[^.]+$/, "");
    for (const n of [fileName, base]) if (n.length >= 2) s = s.split(n).join("<file>");
  }
  s = s.replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, "$1");
  s = s.replace(/[0-9a-f]{24,}/gi, "<hex>");
  s = s.replace(/\s+/g, " ").trim();
  return s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL)}…` : s;
}

export interface Capabilities {
  userAgent: string;
  secureContext: boolean;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  workers: boolean;
  webgl2: boolean;
  wasm: boolean;
  cores: number | null;
  memoryGb: number | null;
}

export function browserCapabilities(): Capabilities {
  const g = globalThis as unknown as { navigator?: Navigator & { deviceMemory?: number }; isSecureContext?: boolean; crossOriginIsolated?: boolean; document?: Document };
  let webgl2 = false;
  try {
    webgl2 = !!g.document?.createElement("canvas").getContext("webgl2");
  } catch {
    webgl2 = false;
  }
  return {
    userAgent: g.navigator?.userAgent ?? "unknown",
    secureContext: !!g.isSecureContext,
    crossOriginIsolated: !!g.crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    workers: typeof Worker !== "undefined",
    webgl2,
    wasm: typeof WebAssembly === "object",
    cores: g.navigator?.hardwareConcurrency ?? null,
    memoryGb: g.navigator?.deviceMemory ?? null,
  };
}

export interface ReportInput {
  workflow: "model-import" | "gcode-preview";
  failure: ProcessingFailure;
  file: { name: string; size: number };
  capabilities?: Capabilities;
  version?: string;
  commit?: string;
}

/** Plain-text report the person can copy into a bug report. */
export function diagnosticReport(r: ReportInput): string {
  const caps = r.capabilities ?? browserCapabilities();
  const ext = /\.([a-z0-9]{1,8})$/i.exec(r.file.name)?.[1]?.toLowerCase() ?? "(none)";
  const version = r.version ?? process.env.NEXT_PUBLIC_APP_VERSION ?? "unknown";
  const commit = (r.commit ?? process.env.NEXT_PUBLIC_COMMIT_SHA ?? "").slice(0, 7) || "unknown";
  const yn = (b: boolean) => (b ? "yes" : "no");
  return [
    "Spoolroom diagnostic report",
    `app: ${version} (${commit})`,
    `workflow: ${r.workflow}`,
    `category: ${r.failure.category} (${CATEGORY_TITLES[r.failure.category]})`,
    `stage: ${r.failure.stage}`,
    `file: .${ext}, ${r.file.size} bytes`,
    `detail: ${sanitizeDetail(r.failure.detail, r.file.name) || "(none)"}`,
    `browser: ${caps.userAgent}`,
    `secure context: ${yn(caps.secureContext)} · cross-origin isolated: ${yn(caps.crossOriginIsolated)} · SharedArrayBuffer: ${yn(caps.sharedArrayBuffer)}`,
    `workers: ${yn(caps.workers)} · WebGL2: ${yn(caps.webgl2)} · WebAssembly: ${yn(caps.wasm)} · cores: ${caps.cores ?? "?"} · memory: ${caps.memoryGb ?? "?"} GB`,
    "No file contents, file name, account or household data are included.",
  ].join("\n");
}

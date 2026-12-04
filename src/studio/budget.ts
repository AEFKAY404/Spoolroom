import type { GeometryBudget } from "@/lib/toolpath/types";

/**
 * Geometry limits for visualisation, separate from the 1 GiB analysis limit (analysis
 * streams in constant memory; geometry is kept in memory and on the GPU, ~45 bytes per
 * segment on each side).
 *
 * Classification uses several signals because no single one is reliable: Safari and
 * Firefox don't expose `navigator.deviceMemory`, iPadOS reports itself as a Mac, and many
 * Windows laptops have touchscreens. Rules:
 *  - a **phone** is a mobile user agent (UA-CH `mobile`, iPhone/iPod, Android "Mobile"), or
 *    a device whose only pointer is coarse with a phone-sized screen;
 *  - a **tablet** is an iPad (including iPadOS's desktop-mode UA: "Macintosh" with touch
 *    points), an Android tablet, or a coarse-only pointer on a tablet-sized screen;
 *  - everything else — including touchscreen laptops, which also have a fine pointer — is
 *    **desktop**. A touchscreen alone never makes a device "low-powered".
 *  - Memory is used only when the browser reports it, never guessed.
 *  - A software WebGL renderer (SwiftShader, llvmpipe, …) is capped, whatever the device.
 */
export type DeviceClass = "phone" | "tablet" | "desktop";
export type DetailLevel = "auto" | "lower" | "higher" | "full";

export interface DeviceSignals {
  userAgent: string;
  /** User-Agent Client Hints `mobile`, where available (Chromium). */
  uaMobile?: boolean;
  platform?: string;
  maxTouchPoints: number;
  /** Primary pointer coarse / any fine pointer present / primary can hover. */
  coarsePointer: boolean;
  anyFinePointer: boolean;
  hover: boolean;
  /** Shorter and longer screen edge, CSS px. */
  screenShort: number;
  screenLong: number;
  /** `navigator.deviceMemory` (GB, rounded by the browser) — undefined when not exposed. */
  deviceMemory?: number;
  /** WebGL renderer string, when known. */
  glRenderer?: string | null;
}

export interface DeviceBudget {
  geometry: GeometryBudget;
  /** Instances drawn as prisms before Detailed falls back to Fast. */
  detailedBudget: number;
  maxPixelRatio: number;
  device: DeviceClass;
  mobile: boolean;
  software: boolean;
  level: DetailLevel;
  /** Test-only cap (`?budget=`), also applied to Prepare's mesh display budget. */
  override?: number;
  /** Human-readable basis, shown in the performance panel. */
  basis: string;
}

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;
/** Absolute ceiling: "higher" never goes past what a well-equipped desktop gets. */
const CEILING = 4_000_000;

export function classifyDevice(s: DeviceSignals): DeviceClass {
  const ua = s.userAgent;
  const iPadDesktopMode = /Macintosh/.test(ua) && s.maxTouchPoints > 1;
  if (/iPad/.test(ua) || iPadDesktopMode) return "tablet";
  if (s.uaMobile === true || /iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua))) return "phone";
  if (/Android/.test(ua)) return "tablet"; // Android without "Mobile" is a tablet by convention
  const touchOnly = s.coarsePointer && !s.anyFinePointer && !s.hover;
  if (touchOnly && s.screenShort < 500) return "phone";
  if (touchOnly && s.screenShort < 1100) return "tablet";
  return "desktop";
}

export function budgetFor(s: DeviceSignals, opts: { override?: number; level?: DetailLevel } = {}): DeviceBudget {
  const device = classifyDevice(s);
  const mem = s.deviceMemory;
  const memNote = mem !== undefined ? `~${mem} GB reported` : "memory not reported";
  let extrude: number;
  let detailed: number;
  if (device === "phone") {
    // Unknown memory (every iPhone) gets the conservative tier.
    extrude = mem === undefined ? 750_000 : mem >= 6 ? 1_500_000 : mem >= 4 ? 1_000_000 : 600_000;
    detailed = mem !== undefined && mem >= 6 ? 300_000 : 200_000;
  } else if (device === "tablet") {
    extrude = mem === undefined ? 1_500_000 : mem >= 6 ? 2_000_000 : mem >= 4 ? 1_500_000 : 900_000;
    detailed = mem !== undefined && mem >= 6 ? 500_000 : 350_000;
  } else {
    extrude = mem === undefined ? 3_000_000 : mem >= 8 ? 4_000_000 : mem >= 4 ? 2_500_000 : 1_200_000;
    detailed = mem === undefined ? 1_000_000 : mem >= 8 ? 1_500_000 : mem >= 4 ? 800_000 : 300_000;
  }
  const parts = [device === "desktop" ? "desktop" : device, memNote];
  const software = !!s.glRenderer && SOFTWARE_RE.test(s.glRenderer);
  if (software) {
    extrude = Math.min(extrude, 1_000_000);
    detailed = Math.min(detailed, 150_000);
    parts.push("software rendering");
  }
  const level = opts.level ?? "auto";
  if (level === "lower") {
    extrude = Math.round(extrude / 2);
    detailed = Math.round(detailed / 2);
    parts.push("lower detail chosen");
  } else if (level === "full") {
    // Approved by the person for one file: every segment of every layer, no sampling. Only the
    // device itself limits it (allocation failures are reported, not hidden).
    extrude = Number.MAX_SAFE_INTEGER;
    parts.push("full geometry approved");
  } else if (level === "higher") {
    extrude = Math.min(CEILING, extrude * 2);
    detailed = Math.min(CEILING / 2, detailed * 2);
    parts.push("higher detail chosen");
  }
  if (opts.override && opts.override > 0) {
    extrude = Math.min(extrude, Math.round(opts.override));
    detailed = Math.min(detailed, Math.round(opts.override));
    parts.push("lowered for testing");
  }
  return {
    geometry: { extrude, travel: Math.round(extrude / 2), chunk: 65_536 },
    detailedBudget: detailed,
    maxPixelRatio: device === "desktop" ? 2 : 1.5,
    device,
    mobile: device !== "desktop",
    software,
    level,
    override: opts.override && opts.override > 0 ? Math.round(opts.override) : undefined,
    basis: parts.join(", "),
  };
}

/** Reads the signals from this browser (only what it actually exposes). */
export function readSignals(glRenderer?: string | null): DeviceSignals {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean; platform?: string } };
  const mm = (q: string) => typeof matchMedia !== "undefined" && matchMedia(q).matches;
  const w = window.screen?.width ?? window.innerWidth;
  const h = window.screen?.height ?? window.innerHeight;
  return {
    userAgent: nav.userAgent,
    uaMobile: nav.userAgentData?.mobile,
    platform: nav.userAgentData?.platform ?? nav.platform,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    coarsePointer: mm("(pointer: coarse)"),
    anyFinePointer: mm("(any-pointer: fine)"),
    hover: mm("(hover: hover)"),
    screenShort: Math.min(w, h),
    screenLong: Math.max(w, h),
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    glRenderer: glRenderer ?? null,
  };
}

/** The budget for this browser. */
export function deviceBudget(override?: number, level: DetailLevel = "auto", glRenderer?: string | null): DeviceBudget {
  return budgetFor(readSignals(glRenderer), { override, level });
}

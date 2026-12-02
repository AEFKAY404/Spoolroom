import { describe, expect, it } from "vitest";
import { type DeviceSignals, budgetFor, classifyDevice } from "./budget";

// Representative user agents (abridged to what the rules look at).
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  ipadOld: "Mozilla/5.0 (iPad; CPU OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  macFirefox: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
  androidPhone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidTablet: "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  windowsChrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  linuxHeadless: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
};

const desktopPointer = { coarsePointer: false, anyFinePointer: true, hover: true, maxTouchPoints: 0 };
const touchOnly = { coarsePointer: true, anyFinePointer: false, hover: false, maxTouchPoints: 5 };
const sig = (p: Partial<DeviceSignals> & { userAgent: string }): DeviceSignals => ({
  ...desktopPointer, screenShort: 900, screenLong: 1440, ...p,
});

const iPhone = sig({ userAgent: UA.iphone, ...touchOnly, screenShort: 390, screenLong: 844, glRenderer: "Apple GPU" });
const iPadDesktopMode = sig({ userAgent: UA.ipadDesktop, ...touchOnly, screenShort: 820, screenLong: 1180, glRenderer: "Apple GPU" });
const macSafari = sig({ userAgent: UA.macSafari, screenShort: 956, screenLong: 1470, glRenderer: "Apple GPU" });
const macChrome16 = sig({ userAgent: UA.macChrome, uaMobile: false, deviceMemory: 8, screenShort: 956, screenLong: 1470, glRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)" });

describe("device classification", () => {
  it.each([
    ["iPhone Safari (no deviceMemory, no UA-CH)", iPhone, "phone"],
    ["iPadOS in desktop mode (reports Macintosh, has touch points)", iPadDesktopMode, "tablet"],
    ["older iPad UA", sig({ userAgent: UA.ipadOld, ...touchOnly, screenShort: 768, screenLong: 1024 }), "tablet"],
    ["Safari on a Mac (no deviceMemory, no touch)", macSafari, "desktop"],
    ["Firefox on a Mac", sig({ userAgent: UA.macFirefox }), "desktop"],
    ["Chrome on a Mac", macChrome16, "desktop"],
    ["Android phone (UA-CH mobile)", sig({ userAgent: UA.androidPhone, uaMobile: true, ...touchOnly, screenShort: 412, screenLong: 915, deviceMemory: 8 }), "phone"],
    ["Android tablet", sig({ userAgent: UA.androidTablet, uaMobile: false, ...touchOnly, screenShort: 800, screenLong: 1280, deviceMemory: 8 }), "tablet"],
    // A touchscreen laptop has a fine pointer too: it's a desktop, not a low-powered device.
    ["Windows touchscreen laptop", sig({ userAgent: UA.windowsChrome, uaMobile: false, coarsePointer: true, anyFinePointer: true, hover: true, maxTouchPoints: 10, deviceMemory: 16 }), "desktop"],
    // Unknown UA, touch only, phone-sized screen.
    ["unknown touch-only small screen", sig({ userAgent: "Mozilla/5.0 (Unknown)", ...touchOnly, screenShort: 360, screenLong: 780 }), "phone"],
  ] as const)("%s → %s", (_n, s, expected) => {
    expect(classifyDevice(s)).toBe(expected);
  });
});

describe("geometry budgets", () => {
  it("an iPhone without the device-memory API gets the conservative phone budget", () => {
    const b = budgetFor(iPhone);
    expect(b.device).toBe("phone");
    expect(b.geometry.extrude).toBe(750_000);
    expect(b.detailedBudget).toBe(200_000);
    expect(b.maxPixelRatio).toBe(1.5);
    expect(b.basis).toContain("memory not reported");
  });

  it("an iPad gets a tablet budget, between phone and desktop", () => {
    const b = budgetFor(iPadDesktopMode);
    expect(b.device).toBe("tablet");
    expect(b.geometry.extrude).toBeGreaterThan(budgetFor(iPhone).geometry.extrude);
    expect(b.geometry.extrude).toBeLessThan(budgetFor(macSafari).geometry.extrude);
  });

  it("desktop Safari and Firefox keep a large budget although they don't report memory", () => {
    expect(budgetFor(macSafari).geometry.extrude).toBe(3_000_000);
    expect(budgetFor(sig({ userAgent: UA.macFirefox })).geometry.extrude).toBe(3_000_000);
  });

  it("uses reported memory only where the browser reports it", () => {
    expect(budgetFor(macChrome16).geometry.extrude).toBe(4_000_000);
    expect(budgetFor({ ...macChrome16, deviceMemory: 4 }).geometry.extrude).toBe(2_500_000);
    expect(budgetFor({ ...macChrome16, deviceMemory: 2 }).geometry.extrude).toBe(1_200_000);
    const androidLow = sig({ userAgent: UA.androidPhone, uaMobile: true, ...touchOnly, screenShort: 360, screenLong: 800, deviceMemory: 2 });
    expect(budgetFor(androidLow).geometry.extrude).toBe(600_000);
  });

  it("caps software rendering on any device", () => {
    const headless = sig({ userAgent: UA.linuxHeadless, deviceMemory: 8, glRenderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)" });
    const b = budgetFor(headless);
    expect(b.software).toBe(true);
    expect(b.geometry.extrude).toBe(1_000_000);
    expect(b.detailedBudget).toBe(150_000);
    expect(b.basis).toContain("software rendering");
    expect(budgetFor(macSafari).software).toBe(false); // "Apple GPU" is hardware
  });

  it("explicit detail levels scale the budget, never past the desktop ceiling", () => {
    expect(budgetFor(iPhone, { level: "lower" }).geometry.extrude).toBe(375_000);
    expect(budgetFor(iPhone, { level: "higher" }).geometry.extrude).toBe(1_500_000);
    expect(budgetFor(macChrome16, { level: "higher" }).geometry.extrude).toBe(4_000_000);
    expect(budgetFor(macChrome16, { level: "higher" }).basis).toContain("higher detail");
  });

  it("travel is half the extrusion budget; the test override only ever lowers", () => {
    const b = budgetFor(macSafari, { override: 60_000 });
    expect(b.geometry.extrude).toBe(60_000);
    expect(b.geometry.travel).toBe(30_000);
    expect(budgetFor(iPhone, { override: 5_000_000 }).geometry.extrude).toBe(750_000);
  });
});

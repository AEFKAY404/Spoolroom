# Studio — browser and device compatibility

What was **actually tested** for the v1.1.0 release candidate, and what wasn't. Nothing here
is inferred from Chromium emulation: a phone profile in desktop Chromium tests layout and
touch events, not Safari, not a phone's GPU and not its memory limits.

## Tested

| Environment | How | Result |
|---|---|---|
| Chromium 1243 (Playwright build), Linux x64, headless | Full E2E suite (desktop project), Studio + lifecycle specs, benchmarks | Pass. WebGL 2 runs on **SwiftShader (software)** — no GPU in this container |
| Same Chromium, "Pixel 7" device profile | `mobile.spec.ts` (layout, overflow, touch-sized controls, bottom sheet, Studio full-screen) | Pass — layout/touch only; **not** Android Chrome on a phone |
| Node 22 (same parser + geometry code as the worker) | Unit tests, CPU benchmarks | Pass |

## Not tested (no browser or device available here)

| Environment | Status | Why |
|---|---|---|
| **Safari / WebKit (macOS)** | **Untested** | Playwright's WebKit download is blocked by this environment's network policy; no Mac here |
| **iOS Safari (iPhone/iPad)** | **Untested** | No physical device. Mobile emulation in Chromium does not count |
| **Firefox** | **Untested** | Playwright's Firefox download is blocked here |
| **Android Chrome (physical phone)** | **Untested** | No device; only Chromium's Pixel 7 profile |
| **Any hardware GPU** | **Untested** | Container has no GPU; every frame number here is software rendering |

The checklist below is for exactly these gaps.

## Platform features Studio relies on

| Feature | Used for | Chromium | Safari (documented support) | Firefox (documented support) | If missing |
|---|---|---|---|---|---|
| WebGL 2 | All drawing (instancing, integer ops in shaders) | Tested (SwiftShader) | Safari 15+ | Firefox 51+ | "3D preview unavailable" panel; analysis, warnings and **Register print** still work (E2E-tested with WebGL disabled) |
| Instanced arrays, `gl_InstanceID`-free shaders | One draw per 64k segments | Tested | WebGL 2 core | WebGL 2 core | — |
| `WEBGL_debug_renderer_info` | Diagnostics GPU name, software detection | Tested | Returns "Apple GPU" (masked) | Deprecated; may return generic string | Panel says "not exposed" / "unknown" |
| `WEBGL_lose_context` | Releasing the context on close; context-loss test | Tested | Supported | Supported | Context freed by GC instead |
| Context loss/restore events | Overlay + automatic restore | Tested (forced loss) | Supported; iOS drops contexts under memory pressure | Supported | — |
| Module Web Workers (`new Worker(url, {type:"module"})`) | Parsing off the main thread | Tested | Safari 15+ | Firefox 114+ | Worker start watchdog (30 s) → retryable error |
| `File.stream()` + `ReadableStream` reader | Streaming files of any size | Tested to 200 MB | Safari 14.1+ | Firefox 69+ | — |
| Transferable `ArrayBuffer`s | Zero-copy geometry hand-over | Tested | Supported | Supported | — |
| Typed arrays (Float32/Uint16/Uint8) | Geometry storage | Tested | Supported | Supported | — |
| `TextDecoder` (streaming) | UTF-8 decoding | Tested | Supported | Supported | — |
| Pointer events + OrbitControls touch | Orbit / pinch / two-finger pan | Emulated touch only | Supported | Supported | — |
| Fullscreen API | Fullscreen button | Tested (desktop) | **iPhone: not available for elements** — Studio falls back to its own immersive mode (hides chrome) | Supported | Immersive mode without the browser's fullscreen |
| Screen Wake Lock API | Keep screen on while loading / playing back | Requested (headless grants or ignores it) | Safari 16.4+ (iOS 16.4+) | Firefox 126+ | Silently not held; screen may dim |
| `navigator.deviceMemory` | Geometry budget tier | Tested | **Not exposed** → desktop 3 M; iPhone/iPad recognised from the user agent (incl. iPadOS desktop mode) → 750 k / 1.5 M | **Not exposed** → desktop 3 M | Conservative per-class default (unit-tested for iPhone, iPad, Mac Safari/Firefox/Chrome, Android phone/tablet, touch laptop) |
| `performance.memory` | Diagnostics JS heap | Tested | Not exposed | Not exposed | Panel says "not exposed" |
| `env(safe-area-inset-*)`, `viewport-fit=cover` | Notch / home-indicator spacing | Layout tested in emulation | Supported | n/a on desktop | — |
| `prefers-reduced-motion` | Turns off camera inertia | Implemented, not E2E-tested | Supported | Supported | — |

**iOS memory note.** iOS Safari kills a tab that uses too much memory, without a JS error.
Studio's phone budget without reported memory (750 k segments ≈ 34 MB of geometry, held
once on the CPU and once on the GPU) was chosen to stay well under that, but it has not been
tried on an iPhone yet — see the manual checklist below.

## Manual checklist — desktop and phones

The list below is the general manual checklist; record pass/fail per device when you run it.

Do each on: **Chrome (Mac)**, **Safari (Mac)**, **Safari (iPhone)**, **Chrome (Android)** if
anyone has one. Use the genuine fixtures from `tests/fixtures/gcode/real/prusaslicer/`
(gunzip first) and, on the Mac, the synthetic 25/100 MB files from the benchmark (see
VIEWER_BENCHMARKS.md → "Benchmarking on a Mac").

1. Open `/studio?diag=1`. Diagnostics shows a GPU name and **Rendering: hardware** (Safari
   reports "Apple GPU"; software detection then says *hardware*).
2. Open `cube20-pla-020-15infill.gcode`. Geometry appears, layer count 100.
3. Drag to orbit, scroll/pinch to zoom, right-drag/two-finger to pan. Smooth, no jumps.
4. View cube: click Top / Front / Right. Toggle ortho. "Fit" frames the cube.
5. Layer slider: All / Up to / Only / Range. Scrub quickly — the view keeps up.
6. Colour by Feature, Speed, Layer, Extrusion. Toggle features in the legend.
7. Detailed quality: walls look like rounded beads, lit from above (no dark/inside-out faces).
8. Travel toggle shows blue travel lines.
9. Play ▶ (sequence and time), change speed, scrub. Nozzle marker moves.
10. Fullscreen (Mac) / immersive (iPhone). Exit works. Rotate the phone: no horizontal scroll,
    nothing under the notch or home indicator.
11. Phone: bottom sheet "Details & layers" opens/closes; camera buttons reachable.
12. Open `tee-pla-supports.gcode`, then `cylinder-vase-pla.gcode`, then
    `multi-object-pla.gcode` without reloading. Each replaces the last.
13. Mac only: open the 100 MB synthetic file. Progress, ETA, "Simplified preview" notice;
    Cancel stops within a second. Open it again and let it finish.
14. Diagnostics → **Measure 120 frames (orbit)** with the 25 MB file, then **Export JSON**.
    Send me the JSON files (they contain no file names or content).
15. Leave Studio and come back five times. The page stays responsive (Safari: no
    "This webpage was reloaded because it was using significant memory").
16. Register a print from Studio → Analyze opens with the same numbers → nothing reserved
    until you confirm.
17. iPhone: lock the screen during a 100 MB load (should stay on while loading — wake lock,
    iOS 16.4+); unlock and check it completed or can be retried.

Record for each: device, OS, browser version, pass/fail per step, the diagnostics JSON.

## Local slicing (Phase 2C, experimental)

Slicing needs more than the viewer does:
- WebAssembly;
- module workers that can start nested workers (the engine's threads);
- a cross-origin-isolated page (COOP/COEP) for `SharedArrayBuffer`;
- several hundred MB of memory (docs/SLICER_BENCHMARKS.md).

Studio checks all of this before downloading anything and explains what's missing.

| Browser / device | Tested | Result |
|---|---|---|
| Chromium (Playwright, Linux, headless, SwiftShader) | **Yes**: E2E on the dev server and the production build | Isolation on `/studio`, engine download + SHA-256 check, slicing, cancellation, preview, download, registration: all pass |
| Chromium, Pixel 7 emulation | **Yes** (E2E) | Slicing disabled with the phone message; Prepare and the settings panel still work; no sideways scroll |
| Chrome on macOS/Windows (hardware GPU) | No | Expected to work, the same engine as headless Chromium. Needs a manual run. |
| Safari 16.4+ (macOS) | **No**: WebKit can't be downloaded in this environment | Supports COOP/COEP, `SharedArrayBuffer` and nested workers in principle; Safari is often stricter about worker memory. Must be tested before release. |
| Firefox | **No**: the Firefox download is blocked here | Supports COOP/COEP and `SharedArrayBuffer`; untested. |
| iOS Safari, Android Chrome | **No physical devices** | Slicing is disabled on phones by design. Tablets aren't excluded; untested. |

Manual check for each browser:
1. Open Studio from the sidebar (a full page load).
2. In the console, `crossOriginIsolated` should be `true`.
3. Prepare → add a cube → Print settings → Slice plate.
4. Watch the download progress and then the engine stages.
5. The result panel should show "All N checks passed".
6. Download the file; slice again after changing infill; cancel a slice on a large plate.
7. Leave Studio and confirm the rest of the app still works.

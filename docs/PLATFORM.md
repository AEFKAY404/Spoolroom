# Platform support (v2.9)

## Offline use and installing

- **Installable:** the public tools have a web app manifest (`src/app/manifest.ts`): browsers
  that support it can install Spoolroom; it opens Studio (`/slice`).
- **Service worker** (`public/sw.js`, production builds only, registered by the public tools):
  - public pages (`/`, `/slice`, `/analyze`): network first, so online visitors always get the
    current version; the last copy (with its COOP/COEP headers, so Studio stays cross-origin
    isolated) is served when the network can't be reached;
  - `/_next/static`: content-hashed build files, cache first, kept per build (older builds'
    files are removed when a new build takes over); worker bootstraps are answered with a fresh
    response so every worker keeps its own URL (each reads its chunk list from it);
  - `/profiles`: content-addressed printer profile files, cache first, kept as they are used;
  - `/engines`: the slicing engine, only from the copy the person chose to keep.
  - Nothing else is touched: API routes, sign-in, household pages and other sites always use the
    network and are never stored.
- **"Make slicing available offline"** (Studio → Slicing): keeps the 28 MB engine in this browser,
  stores the public pages and the build files Studio has loaded, and starts the engine and
  Studio's workers once so everything they load is kept. "Remove" deletes the engine copy. The
  browser is asked to keep the storage (it may decline and clear it under storage pressure).
- **Offline:** Studio opens, models can be prepared, sliced, previewed and downloaded; printers
  used online on this device are available (their profile files were kept); others can't load.
  Household features (sign-in, spools, prints) need a connection.
- Only Spoolroom's own public files are stored; nothing a person makes is cached or uploaded
  (`tests/e2e/public.spec.ts` checks the cache contents; `tests/e2e/offline.spec.ts` slices
  offline on a production build).

## Tablets

- Tablets (iPad, including iPadOS's desktop-mode user agent; Android tablets) may slice, with the
  same checks as a desktop: cross-origin isolation, shared memory, and at least 4 GB where the
  browser reports memory. They're told slicing on tablets is untested. Phones still don't slice.
- Touch: one-finger orbit, two-finger pinch-zoom and pan, tap to select, painting with a finger;
  on a coarse pointer every Studio button, menu and field is at least 36 px tall.
- Verified in Chromium with iPad Pro 11 emulation (`tests/e2e/tablet.spec.ts`): touch selection,
  finger-sized controls, slicing to Preview and the download confirmation. Not verified on real
  iPad Safari: the engine reserves shared WebAssembly memory with a 4 GB maximum, which some
  tablet browsers may refuse; the error is shown and slicing on a computer is suggested.

## Browsers

| | Chromium (Chrome, Edge) | Firefox | Safari |
|---|---|---|---|
| Model preparation, G-code viewing, analysis | verified (automated) | expected to work | expected to work |
| Slicing | verified (automated) | unverified: runs if the runtime checks pass, labelled untested | unverified: needs Safari 15.2+ (shared memory with COOP/COEP); labelled untested |
| Offline / install | verified (automated) | offline works; no install prompt on desktop | offline works; install via "Add to Home Screen" / "Add to Dock" |

Requirements the engine needs, checked before anything is downloaded
(`src/studio/slicing/support.ts`): WebAssembly with threads and exceptions, Web Workers, a secure
context, cross-origin isolation, `SharedArrayBuffer`, and ≥ 4 GB where memory is reported.

Code-level audit (v2.9): APIs that older Safari or Firefox lack are feature-detected (`showSaveFilePicker`
/ `showOpenFilePicker` fall back to downloads and file inputs; `OffscreenCanvas` thumbnails are
skipped; `navigator.userAgentData` and `deviceMemory` are optional); the newest JavaScript used
(`Array.prototype.at`, `crypto.randomUUID`) is available in every browser that also supports the
engine's shared memory. Only Chromium runs in Spoolroom's automated tests; Firefox and Safari
results are reported by users and recorded here.

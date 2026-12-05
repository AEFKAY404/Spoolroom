# Public Studio

Since v1.3.0, anyone can use two Spoolroom tools without an account:

- **Analyze G-code** (`/`, `/analyze`)
- **Slice STL** (`/slice`)

Households keep the full shared workspace behind sign-in. Both audiences use the same Studio.

## Routes

| Route | Who | What |
|---|---|---|
| `/` | anyone | Public Studio, opening on Analyze G-code |
| `/analyze` | anyone | Analyze G-code |
| `/slice` | anyone | Slice STL: Prepare, slice, Preview, download |
| `/open-source` | anyone | Licence, notices, source of this version, engine source |
| `/login`, `/signup`, `/join` | anyone | Accounts and invitations |
| `/dashboard` | signed in | Household overview (was `/` before v1.3.0) |
| `/register` | signed in | Analyze a G-code file and register the print (was `/analyze` before v1.3.0) |
| `/studio` | signed in | Studio with household integration (spools, registration, history) |
| `/filament`, `/queue`, `/history`, `/household`, `/settings`, … | signed in | Unchanged |

Old links keep working:
- `/analyze?repeat=…` and `/analyze?from=studio` redirect permanently (308) to `/register`.
- `/upload` redirects to `/register`.
- Signing in lands on `/dashboard`.

## Authentication boundary

- **`src/proxy.ts`.** For the public tools (`src/lib/public-routes.ts`) the proxy doesn't
  create a Supabase client, refresh a session or redirect. Every other route is gated exactly
  as before: no session means a redirect to `/login`.
- **Public pages** import nothing from the household data layer. The navigation shows "Sign in"
  or "My Spoolroom" based only on whether a session cookie exists. There's no network call, so
  the tools work when Supabase is unreachable. A stale cookie just leads to the sign-in page.
- **Authorisation** stays on the server: route protection in the proxy, and row-level security
  in the database. No grant, policy or function changed in v1.3.0, and there was no migration.
  The anonymous suite checks that the public key reads no rows from private tables and can't
  write.

## Shared Studio

One `StudioShell` (`src/studio/ui/studio-shell.tsx`) with one set of:
- workers: mesh import, toolpath, slicer;
- parsers;
- the Three.js engine and geometry store;
- the OrcaWasm engine;
- print settings and safety validation;
- error diagnostics and downloads;
- browser checks.

What differs is declared in `src/studio/capabilities.ts`. Components read the capabilities,
not the session:

| Capability | Household (`/studio`) | Guest (`/`, `/analyze`, `/slice`) |
|---|---|---|
| Spool selection, filament availability | ✓ | — |
| Register a print (planned or completed) | ✓ | — |
| Hand-off to `/register`, print history | ✓ | — |
| Layout | Full screen | Under the public navigation |
| Workspaces | Prepare, Preview | Analyze: Preview · Slice: Prepare, Preview |
| Printers | The household's printers | Slice: the printer registry (docs/PRINTER_REGISTRY.md) · Analyze: the static catalog (`src/lib/printers/catalog.ts`) |
| Filament for slicing | The chosen spool's diameter and density | The filament preset's diameter and density, shown in the settings |

### Feature matrix

| Feature | Guest | Household |
|---|---|---|
| G-code import, streaming parse, 3D toolpaths, layers, playback | ✓ | ✓ |
| Colour by material, feature, speed, layer, extrusion; travel; Detailed mode | ✓ | ✓ |
| Time, filament, size, slicer metadata | ✓ (mass at the file's density, or PLA's, labelled) | ✓ (at the spool's density) |
| STL/OBJ/3MF import; move, rotate, scale, duplicate, arrange | ✓ | ✓ |
| Local slicing (OrcaWasm), progress, cancellation, Preview | ✓ | ✓ |
| Experimental G-code download, hard safety blocks | ✓ | ✓ |
| Validation prints with inspection sheets | ✓ | ✓ |
| Filament inventory, quotas, reservations, ledger | — | ✓ |
| Print queue, history, registration | — | ✓ |

## Printers

**Slice STL (`/slice`).** Printers come from the printer registry, which is generated from
OrcaSlicer's own profiles and tested with real slices before any printer is offered
(docs/PRINTER_REGISTRY.md; per-printer results in docs/PRINTER_COMPATIBILITY.md).

- The selector sits in the workspace header and the print settings. It has search, manufacturers,
  popular and recent printers, and filters for nozzle, build volume, firmware and compatibility.
- The reviewed SV06 profile is used until another printer is chosen.
- The catalog is fetched only when the selector opens, or when a remembered printer has to be
  resolved. Every file is checked against its SHA-256.
- Every catalog printer is experimental. Downloads keep the acknowledgement and the hard safety
  blocks.

**Analyze G-code (`/`, `/analyze`).** These keep the static catalog `PUBLIC_PRINTERS`
(build volumes for bounds checks). They never load the printer registry or the engine.

Neither catalog reads the database, so guests see no household printer, name or setting.

## Printer directory and search (v1.9)

- **/printers** lists every catalog model by manufacturer (`src/lib/printers/directory.ts`, built
  from `profiles/catalog/index.json`); `/printers/<manufacturer>` and
  `/printers/<manufacturer>/<model>` are static pages with nozzles, build volume, firmware,
  materials and status, or the reason a model can't slice yet. "Slice for the …" opens
  `/slice?printer=<catalog id>`; Studio selects it once the index loads (only printers that can
  slice) and removes the parameter from the address.
- **Search engines:** `robots.txt` allows the public pages and disallows the household app,
  account pages and internals, which also carry `noindex`; `sitemap.xml` lists the public pages
  and every directory page; pages have canonical URLs, Open Graph/Twitter metadata, a generated
  social card (`opengraph-image`), and JSON-LD (SoftwareApplication and FAQ on `/`, breadcrumbs
  in the directory).
- **Site URL:** absolute URLs come from `NEXT_PUBLIC_SITE_URL`, else the production domain Vercel
  provides at build time (`VERCEL_PROJECT_PRODUCTION_URL`). No hostname is in the source.
- The directory pages never touch Supabase (the proxy passes them through without a session).

## Privacy

- Files are read, parsed, sliced, drawn and downloaded on the device.
- No file, file name, geometry or G-code is sent anywhere, stored remotely or written to
  browser storage. Only slicing preferences (settings and the chosen printer, not files) are kept in `localStorage`.
- Guests have no account and create no database records.
- The anonymous tests watch every request: none goes to Supabase, none carries a body, all go to
  Spoolroom's own origin, and the database's row counts are unchanged.
- Spoolroom has no analytics.

## Cross-origin isolation and caching

- `/`, `/analyze` and `/slice` are cross-origin isolated (`COOP: same-origin`,
  `COEP: require-corp`), like `/studio`. Studio's scripts and engine files carry COEP and
  `CORP: same-origin`.
- Links into the tools from non-isolated pages are full page loads, because the headers apply
  only to documents.
- The v1.2.2 cache repair applies to these routes too: the first full load in a browser sends
  `Clear-Site-Data: "cache"` once, and `?repair-cache=1` forces it again.

## Bandwidth and limits

Measured transfer per visit:

| Visit | Application | Engine |
|---|---|---|
| Homepage or analyzer (empty, or with a file) | ≈ 0.6 MB first time, then mostly cached | none |
| First slice in a browser | ≈ 0.6 MB | **≈ 8.0 MB** (Brotli) |
| Later slices in the same browser | cached | cached for a year (`immutable`) |

Notes:
- **Application:** measured with gzip on a production build. Vercel serves Brotli, which is
  smaller.
- **Engine:** the 29 MB `.wasm`, plus 41 KB of JS and 5 KB of profiles, measured on production.

The engine downloads only when a supported desktop browser slices. The homepage, the analyzer,
preparing models and phones never fetch it.

Rough capacity per 100 GB of transfer:
- about 12,000 first-time slicing visitors; or
- about 160,000 first-time analyzer visits;
- returning visitors cost much less.

This runs on Vercel's **Hobby** plan, whose monthly allowances are limited. Check the project's
usage page for current figures. When an allowance runs out, the deployment can be limited until
the next cycle. There's no paid tier, CDN or rate limiting in front of it: **capacity isn't
unlimited**. A sustained spike of first-time slicing visitors is what would use it up.

## Browsers and devices

- **Desktop Chromium:** verified for slicing.
- **Desktop Safari and Firefox:** may slice if they pass the runtime checks. They're told
  slicing is untested there.
- **Phones and tablets:** they analyze G-code and prepare models within their memory budgets.
  They get a clear explanation that slicing isn't available, and they never download the
  engine.

## Signing in from the tools

- Signing in is a separate page, so it closes the files in the workspace. The navigation asks
  first, and the files stay on the device.
- Nothing is uploaded, registered or recorded on the way.
- After signing in, the household workspace is at `/dashboard`. Registering a print is always
  an explicit action there.

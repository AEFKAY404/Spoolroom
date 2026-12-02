# Spoolroom architecture

Spoolroom is a shared 3D-printing workspace for a household: G-code analysis,
per-spool filament quotas, a print queue and an auditable filament ledger.
This document records the architecture, the accounting model and its invariants,
the print state machine, the schema, security, and the decisions behind them.

## 1. System overview

Spoolroom is **metadata-only**: G-code (and, later, models) are read on the user's device;
the cloud stores print details and filament accounting, never files.

```
Browser (Next.js App Router, React 19)
 ├─ Server Components  ── read data as the signed-in user (RLS)
 ├─ Server Actions     ── call SECURITY DEFINER RPCs as the user (metadata only, < 100 KB)
 └─ Web Worker         ── streams the local file once: SHA-256 + G-code analysis
                          (+ compact preview thumbnail); cancellable, bounded memory

Next.js route handlers (server only)
 └─ GET /api/avatars/:id   co-member check via RLS → 5-minute signed URL

Supabase
 ├─ Postgres: schema, RLS, RPCs (submit_print, lifecycle, accounting), append-only ledger
 ├─ Auth: email + password only, no email sent (cookies via @supabase/ssr; session refreshed in src/proxy.ts)
 └─ Storage: private `avatars` bucket only
```

No service-role key, no cron jobs, no file storage for prints: the deployment needs only
the Supabase URL, the publishable key and the site URL.

### Code layout

| Path | Purpose |
|---|---|
| `supabase/migrations/` | Schema, RLS, RPCs, storage policies, privileges (authoritative) |
| `supabase/seed.sql` | Development-only fictional household (never in migrations) |
| `src/lib/gcode/` | Streaming analyzer: `metadata.ts` (slicer adapters), `extrusion.ts` (firmware semantics), `analyzer.ts`, `estimate.ts`, `submission.ts` (metadata payload) |
| `src/lib/hash/` | Incremental SHA-256 for streaming large files in the worker |
| `src/workers/gcode.worker.ts` | Local analysis worker (hash + parse + thumbnail) |
| `src/lib/toolpath/` | Geometry extraction from the same parse: segments, features, layers, arcs, playback index |
| `src/workers/toolpath.worker.ts` | Studio worker: hash + analysis + geometry in one streaming pass |
| `src/studio/` | Studio: Three.js engine (`engine/`), UI (`ui/`), budgets, Analyze hand-off, Phase 2 workspace model (`scene/`) |
| `src/lib/printers/profile.ts` | Printer profiles (build volume, nozzle, bed origin) and bounds checks |
| `src/lib/accounting/` | Client mirror of apportionment/plan maths for live previews |
| `src/lib/providers/` | Documented future interfaces: slicer and printer providers |
| `src/app/(app)/` | Authenticated pages; `src/app/actions/` server actions |
| `src/components/` | Design system (`ui/`), spool visuals, feature components |
| `tests/db/` | PostgreSQL integration, security, concurrency and property tests |
| `tests/e2e/` | Playwright tests against a real local Supabase stack |

## 2. Units and rounding

* All filament quantities are **integer milligrams** (`bigint`) in the database.
  The UI shows grams. Money is integer minor units (cents/pence).
* `mass_mg = π · (d/2)² · L · ρ` with `d`, `L` in mm and `ρ` in g/cm³
  (mm³·g/cm³ = mg). π is the constant `3.14159265358979` in both SQL and TS.
  Results are rounded half away from zero to whole milligrams.
* **Apportionment** (equal splits, percentage splits, proportional losses, equal
  expense splits) uses the *largest-remainder method*: each part is
  `floor(amount·wᵢ/Σw)`; the leftover milligrams go one each to the largest
  fractional remainders; ties go to the earlier position. Members are ordered by
  `joined_at, user_id`. Parts always sum exactly to the amount. Example:
  1,000,000 mg / 3 → 333,334 · 333,333 · 333,333.
* Percentages are basis points (1% = 100). With percentages totalling `p`,
  `floor(pool·p/10000)` is allocated and the rest stays unallocated.

## 3. Accounting model — double-entry ledger

Every spool has a set of accounts. A ledger entry moves a positive number of
milligrams **from one account to another**, so filament can never appear or
disappear without an entry.

| Account | Owner | Held on the spool? | Meaning |
|---|---|---|---|
| `supply` | — | no | External source: purchases, recovered filament |
| `unallocated` | household | **yes** | Pool belonging to nobody yet |
| `available` | member | **yes** | Spendable quota |
| `reserved` | member | **yes** | Held for queued / printing jobs |
| `consumed` | member | no | Left the spool in a successful print |
| `waste` | member | no | Failed / cancelled print usage |
| `loss` | member or household | no | Unexplained loss found by weighing |

*Physical remaining weight = Σ held accounts.* Allocation movements (between held
accounts — redistribution, transfers, reservations) never change physical weight;
physical movements cross the held boundary.

`filament_ledger` is append-only (UPDATE/DELETE/TRUNCATE rejected by triggers and
grants). An AFTER INSERT trigger maintains `spool_balances` (a cache) and
`filament_spools.remaining_mg` / `ledger_version`. `verify_spool_ledger()`
recomputes every balance from the ledger and checks the invariants; the spool page
shows its result.

### Invariants (enforced and tested)

1. **Conservation:** Σ of all account balances on a spool = 0 (double entry).
2. **Physical identity:** inventory in (supply outflow) = remaining + consumed + waste + loss.
3. **Remaining split:** remaining = unallocated + Σ available + Σ reserved.
4. **No negative held balances** — a CHECK constraint on `spool_balances` for
   `unallocated`, `available`, `reserved`. No quota overdraft through any path.
5. **Allocations never exceed inventory:** targets are validated against the
   unspent, unreserved pool (`unallocated + Σ available`).
6. **Settlement can't create filament:** settled amounts flow *out* of held accounts;
   unused reservations return to the owner; cancelling releases, never mints.
7. **History is never rewritten:** redistribution only moves `available`/`unallocated`;
   consumed/waste/loss accounts are only ever credited.
8. **Cache = ledger:** cached balances always equal the ledger recomputation.

`tests/db/invariants.test.ts` runs random sequences of joins, removals, transfers,
reservations, completions with overages, failures, cancellations, reconciliations,
mode switches and eligibility changes, checking invariants 1–4 and 8 after every step.

### Concurrency & idempotency

* Every accounting RPC locks the spool row (`SELECT … FOR UPDATE`) first, so all
  postings on a spool are serialised. Lock order is always *household → spool →
  print job*, preventing deadlocks.
* Mutating RPCs accept `p_idempotency_key`. The key is claimed with an insert into
  `private.idempotency_keys`; a retry returns the stored result; a concurrent
  duplicate blocks on the unique index and then replays. Server actions generate
  keys for every call; the client keeps one key per form submission.
* Previews return `ledger_version`; applying an allocation or reconciliation with
  a stale version fails with `STALE_PREVIEW`.

## 4. Allocation policies

Each spool has one policy (`spool_allocation_policies`): `equal`, `custom` (grams)
or `percentage`, plus member exclusions (`spool_member_exclusions`).

* **Equal** — on creation and after every membership/eligibility change, the pool
  (`unallocated + Σ available`, minus an optional holdback) is apportioned equally
  among eligible members. Reservations and history are untouched.
  *Worked example:* 4 members on 1 kg, consumed 100/50/25/0 g → available
  150/200/225/250 g. A fifth joins: pool = 825 g → **165 g each**. Lifetime
  allowance (used + reserved + available) now differs (A: 265 g, E: 165 g); the
  spool page shows this as "Lifetime".
* **Custom / percentage** — targets are applied as one-off set points for each
  member's *available* balance. After membership changes the balances are **not**
  changed automatically; an `allocation_reviews` row asks an admin to approve a new
  split (departing members' quota is returned to `unallocated` immediately).
* **Changing modes** — `preview_allocation()` returns current vs proposed, the
  difference, consumption, protected reservations and unallocated before/after;
  `apply_allocation()` commits only with the matching `ledger_version`.
* **Decisions:** set-point semantics keep custom allocations meaningful after
  consumption.

### Redistribution policies (equal spools)

Each equal spool has `redistribution_policy` (household default configurable):

* **`reset` (Policy A)** — every eligible member gets an equal share of the unspent,
  unreserved pool; voluntary transfers are levelled.
* **`preserve_transfers` (Policy B)** — the equal share is computed on the pool *minus*
  outstanding transfer credit, then each member's credit is added back.
  Example: 4 × 250 g, B gives A 100 g (A 350, B 150), E joins → base 200 g:
  A 300, B 100, C 200, D 200, E 200.

Outstanding credit is bookkeeping in `spool_transfer_credits(giver, receiver)` — it never
moves filament and the ledger is never rewritten:

| Event | Effect on credit |
|---|---|
| Transfer s → r | adds to pair (s,r), netting against (r,s) first |
| r prints / fails / absorbs a loss | r's positive net credit is consumed first ("received filament is used first"), apportioned over r's givers |
| r leaves or is excluded | pairs to r are extinguished (the unspent gift returned to the pool with r's quota) |
| s leaves | r keeps the gift |
| reset redistribution, explicit admin allocation, non-equal mode | all credit cleared |

Effective credit at redistribution: receivers `min(available, max(0, net − reserved))`
(reservations are assumed to use gifts first, so nothing is counted twice); givers `net`
(negative). Targets = apportion(D − Σ effective) + effective, D = pool − holdback.
If any target would be negative (a giver gave away more than the new share), the
automatic redistribution is **skipped**, balances stay untouched, and an
`allocation_reviews` row (`transfers_conflict`, with the conflicting members) is created.
The admin preview explains it and offers **keep as much as possible** — every credit is
scaled by the largest λ ∈ [0,1] that keeps all balances ≥ 0 — or **even everyone out**.
Covered by `tests/db/redistribution.test.ts` (worked example, consumption, giver/receiver
departure, netting, reservations, infeasibility, best effort, property test).

### Household defaults for new spools

`household_allocation_defaults` stores who shares new spools (as exclusions, so later
joiners are included), equal or percentage split, and the redistribution policy.
`create_spool` merges them when the caller doesn't choose explicitly (so a regular member's
new spool still follows the admin-approved split); admins can override per spool. Changing
defaults never touches existing spools. Grams-based defaults are intentionally unsupported
because spool sizes vary.

### Membership changes

* **Join** (`accept_invitation`): lock household, add/reactivate membership, apply
  invitation exclusions, then rebalance every non-archived spool (equal → re-share,
  others → review).
* **Leave / remove** (`depart_member`): owner must transfer ownership first; the last
  admin can't leave; an active (`printing`) job blocks departure until it is settled
  or reassigned (`reassign_print_job`); draft/queued jobs are cancelled and released;
  available quota is swept to `unallocated`; membership marked `left`/`removed`
  (row kept → history keeps attribution); then rebalance. RLS removes access at once.

### Transfers, requests, reconciliation

* `transfer_quota` moves `available → available` between eligible members; only the
  sender can initiate; reserved filament can't be transferred.
* `quota_requests` capture "ask for filament" (approved by the giver, executing a
  transfer as them), "allocation change" and "settlement" requests (admins).
* `reconcile_spool` compares a scale measurement (net, or gross − empty spool) with
  the recorded remaining weight. Losses must be explicitly handled: proportional
  unexplained loss, household waste (both proportional over the unreserved pool,
  reservations protected), or assigned to one member. Gains go to `unallocated`.
  Every reconciliation writes a `reconciliation_records` row plus ledger entries.

## 5. Print lifecycle

```
          queue                start               complete
 draft ─────────► queued ───────────► printing ──────────► completed
   ▲  ◄───────────  │  └───────────────────────────────────►  (queued→completed allowed: "mark printed")
   │    unqueue     │ cancel (release all)        │ fail ─────► failed
   └─ cancel ───────┴──────────► cancelled ◄──────┘ cancel (settle usage as waste)
 create(status=completed): retrospective print, deducted directly
```

| Transition | Ledger effect |
|---|---|
| create draft | none |
| queue / create queued | `available → reserved` (estimate); fails with `INSUFFICIENT_QUOTA` |
| unqueue / cancel unstarted | `reserved → available` |
| start | none; one `printing` job per printer (unique partial index) |
| complete | `reserved → consumed`; unused reserve back to `available`; overage per strategy |
| fail | settled usage `reserved → waste`; rest released |
| cancel after start | usage required (`SETTLEMENT_REQUIRED`) → waste; rest released |
| reassign | release from old owner, reserve from new owner |

Overage strategies when actual usage exceeds the reservation: `quota` (owner's
available only — default, anyone); `unallocated`, `household` (pool, then
proportionally from other members, recorded as their funding of the owner's
consumption) and `inventory_gain` (spool held more than recorded) are admin-only.
Real consumption is always recorded; it is never silently discarded and never
overdrawn. Double completion is impossible: the job row is locked and its status
re-checked, and retries with the same idempotency key replay the result.

Repeat printing (`repeat_print_job`) creates a new job + reservation referencing
the same file. Duplicate files are detected by SHA-256 and surfaced, not blocked.

## 5b. Local analysis and metadata submission

1. The person selects or drops a G-code file. The `File` handle (not a copy) goes to a
   Web Worker, which reads it once as a stream: every chunk updates an incremental SHA-256
   (`src/lib/hash/sha256.ts`, ~140 MB/s) and the parser. Memory is bounded by the chunk
   size; the worker can be cancelled at any time. Nothing is uploaded, cached, or written to
   localStorage/IndexedDB.
2. An embedded slicer preview, if present, is re-encoded in the worker (OffscreenCanvas) to
   a ≤ 128 px WebP/PNG under 20 KB; the original image is discarded.
3. The page shows the analysis, estimates for every spool (TypeScript mirror of the SQL),
   the before/after balance, earlier prints of the same hash (only the hash is sent).
4. On confirmation a server action sends **only structured metadata** to
   `submit_print(household, {artifact, analysis, job})`:
   * `artifact`: sha256, original filename, byte size, format, optional thumbnail;
   * `analysis`: allow-listed fields with units in their names (`filament_length_mm`,
     `reported_mass_g`, `layer_height_mm`, …);
   * `job`: name, description, source URL, spool, printer, status, optional manual/actual weight.
5. The database validates everything (unknown keys, types, ranges, units, URL scheme,
   thumbnail magic bytes/size), de-duplicates the artifact by `(household, sha256)`, reuses an
   immutable analysis snapshot for the same file + parser version, recalculates the mass
   for the chosen spool (`private.estimate_mass`), then runs the normal transactional
   reservation/settlement path with idempotency.
6. The page drops its reference to the local file.

Browser processing limit: **1 GiB** (measured: 1000 MB analysed in 22 s in headless
Chromium, Chromium RSS +62 MB). Above 200 MB the UI warns that phones may be slow.

### Trust model (changed from server re-analysis)

The backend can no longer re-read the original file, so analysis values are
**browser-reported**. Accepted for a household; what stays enforced server-side:

| Enforced by the database | How |
|---|---|
| Membership, roles, cross-household isolation | RLS + `require_member` in every RPC |
| Spool eligibility, available quota, no overdraft | `reserve`/`settle`, CHECK on balances |
| Metadata schema, types, units, ranges | `private.analysis_from_json` allow-list |
| Mass calculation | recomputed from submitted length/volume × the spool's real diameter and density; a slicer weight that disagrees by > 5% is ignored and flagged |
| Method consistency | e.g. `metadata_mass` requires `reported_mass_g`; ≥ 2 tools forces manual review |
| State transitions, replay, concurrency | locked rows, idempotency keys, unique indexes |
| Ledger invariants | double entry, append-only, verification |

Provenance is recorded per print (`print_jobs.estimate_origin` + `estimate_method`) and shown
as: *slicer-reported weight, analysed on the submitter's device*; *slicer length × spool
density*; *measured from the toolpath*; *entered by hand*; *measured* (settlement); and
*analysed on the server* for prints recorded before this change. Nothing is labelled
"verified". A dishonest member could under-report length — the same risk as a manual
weight; settlement with a measured weight and spool weighing (reconciliation) remain the
backstops.

## 6. G-code analysis

* **Priority:** (1) slicer-reported mass → (2) slicer length/volume × spool
  diameter & density → (3) net extrusion from the toolpath.
  If the slicer's mass disagrees by > 5% with length × the *selected spool's*
  density, the recalculated value is used and flagged (`slicer_mass_mismatch`).
* **Adapters** (`metadata.ts`) know each slicer's keys and units: Cura & Sovol Cura
  (metres, `;TIME:` seconds, `SETTING_3`), PrusaSlicer/SuperSlicer (`[mm] [cm3] [g]`
  footer), OrcaSlicer/Bambu Studio (header block whose volume is labelled cm³ but
  is mm³ — disambiguated against the length), Simplify3D, and a generic fallback.
* **Extrusion engine** (`extrusion.ts`): M82/M83; G90/G91 with Marlin semantics
  (Klipper when the flavour says so; ambiguous `M83 → G90 → E moves` is flagged);
  G92 resets; retractions as negative deltas (net sum, so restored filament is not
  double counted); G0/G1/G2/G3/G5; M200 volumetric E; G10/G11 (imbalance flagged);
  M221 flow; T-codes and M600 (multi-material → `requires_review`, manual weight).
  Klipper macros and text-argument M-codes are ignored, not mis-parsed.
* **Confidence:** high (metadata), medium (extrusion only), lowered by
  mismatches, malformed lines, firmware/volumetric ambiguities; `none` → manual.
* **Trust:** see §5b — analysis is browser-reported; the database validates it and
  recalculates mass for the chosen spool. A manual weight is
  allowed and recorded as `estimate_method = 'manual'`.
* G-code is never executed. Binary formats (`.bgcode`) are rejected.

## 7. Database schema (summary)

`profiles` · `households` · `household_members` (composite PK; status
active/left/removed; supports many households per user) · `household_invitations`
(SHA-256 token hash, role, excluded spools, max uses, expiry, revocation) ·
`activity_log` · `filament_materials` (global defaults + editable household copies) ·
`printers` (manual status; `provider` column reserved) · `filament_spools` ·
`spool_allocation_policies` · `spool_allocation_targets` · `spool_member_exclusions` ·
`allocation_reviews` · `filament_ledger` · `spool_balances` (cache) ·
`quota_transfers` · `reconciliation_records` · `print_artifacts` (file identity only:
format, sha256, name, size, optional ≤ 24 KB thumbnail; `derived_from_artifact_id`,
`slice_config`, `slice_config_hash` for the future slicer) · `print_analysis` (immutable
snapshots; `analysis_origin` browser|server) · `print_jobs` (model name, description,
source URL/platform, `estimate_origin`) · `filament_reservations` · `quota_requests` ·
`expenses` · `expense_splits` · view `member_spool_quotas` (security invoker).

Deviation from the suggested entity list: `filament_allocations` is represented by
ledger-derived `spool_balances` + `spool_allocation_targets`, so balances can't drift
from history.

## 8. Security

* Authentication (v1.0.1): email + password through Supabase Auth (bcrypt hashes in
  `auth.users`; no password column anywhere in `public`/`private`, asserted by a test).
  Email confirmation is off and no email is ever sent, so an email address is an
  **unverified identifier**: it grants nothing by itself. Household access requires a
  valid invitation token (hashed, expiring, use-limited, accepted by an authenticated
  user) — public registration only creates an empty account. Sessions are @supabase/ssr
  cookies (SameSite=Lax, Secure over HTTPS; readable by page JS, as the library requires),
  refreshed by `src/proxy.ts` with refresh-token rotation and persistent until
  sign-out; password changes re-verify the current password and sign out other sessions.
  Sign-in failures use one message for unknown email and wrong password; Supabase Auth
  rate limits sign-ups and sign-ins.
* RLS on every table; reads require active membership of the row's household.
  Former members lose access immediately; co-members still see their profile for
  attribution.
* Least-privilege grants (`…_privileges.sql` runs last and revokes Supabase's broad
  defaults): clients get SELECT plus a few metadata-only column UPDATEs. All
  accounting goes through `SECURITY DEFINER` RPCs with `search_path = ''`, explicit
  membership/role checks and input validation. Internal helpers live in the
  unexposed `private` schema.
* Avatars: private bucket; readable only by people who share a household with the
  owner (storage policy); served by `/api/avatars/:id` which creates a 5-minute signed URL
  with the viewer's own session.
* Invitation links are `/join#<token>`; the fragment never reaches the server, so tokens
  don't appear in hosting logs. Legacy `/join/<token>` forwards.
* Missing resources return real HTTP 404s: loading boundaries live only on list routes,
  so detail routes resolve `notFound()` before streaming starts.
* No print files are stored. The only bucket is private `avatars`.
  Filenames are slugged; storage paths are `household/file-id/safe-name`.
* No service-role key is used anywhere; every database call runs as the signed-in user.
* Thumbnails are raster only (PNG/JPEG/WebP, magic bytes checked, ≤ 24 KB) and rendered
  as `data:` URLs in `<img>`; SVG and markup are rejected.
* Invitation tokens: ~244 bits of randomness, stored hashed, single-use by default,
  expiring, revocable, rate-limited.
* Security headers in `next.config.ts`; session refresh and route gating in `src/proxy.ts`.
* Tests: `tests/db/security.test.ts` (cross-household reads/RPCs, anon, direct ledger
  writes, privilege escalation, storage), plus E2E cross-household access.

## 8b. Studio (Phase 1.5)

The 3D G-code viewer at `/studio` is documented in
[docs/VIEWER_ARCHITECTURE.md](docs/VIEWER_ARCHITECTURE.md). In short: the analyzer's
`ExtrusionEngine` reports every move to an optional observer; `ToolpathBuilder` turns moves
into typed-array segment chunks (45 B each) with features, layers and timing; a worker streams
the file once for hash + accounting + geometry and transfers chunks to a vanilla Three.js
engine that draws them instanced, with all filtering, colouring and playback done in shaders.
Geometry is bounded by a per-device budget (whole-layer sampling that adapts to the measured
segment rate, with a visible "Simplified preview" notice) and never leaves the browser;
chunks outside the visible layers or playback position aren't drawn at all. Printer profiles (`printers.bed_origin`, `update_printer_profile`) come from the
database.

## 8c. Prepare mode (Phase 2A)

Studio's model workspace (`/studio?mode=prepare`) is documented in
[docs/PREPARE_ARCHITECTURE.md](docs/PREPARE_ARCHITECTURE.md). STL/OBJ/3MF files are parsed,
hashed and analysed in a worker (`src/lib/mesh/`, DOM-free and unit-tested). The parsed
geometry becomes immutable, shared assets in a `PrepareStore` with command-based undo/redo;
assets are garbage-collected only when neither the plate nor the history references them.
Models are drawn by a `ModelRenderer` inside the existing engine (one GPU geometry per asset,
one matrix per object). Everything stays in the browser: no uploads, no storage, no database
writes, no migration. A labelled simplified copy may be *drawn*, but export (and any future
slicing) always uses the full mesh.

## 8d. Local slicing (Phase 2B/2C — experimental, local development only)

Studio slices the prepared plate on the user's device with OrcaSlicer 2.4.2 compiled to
WebAssembly (OrcaWasm), behind an engine-neutral contract (`src/lib/slicing/contract.ts`). Full
design: [docs/SLICER_ARCHITECTURE.md](docs/SLICER_ARCHITECTURE.md).

- **Settings.** The engine-neutral schema has nine sections, explicit units, ranges and
  dependencies, and is versioned. SV06, material and quality presets come from the pinned
  upstream OrcaSlicer profiles ([docs/PRINT_CONFIGURATION.md](docs/PRINT_CONFIGURATION.md)).
  Validation covers printer limits, the nozzle, material ranges, speed limits and volumetric
  flow.
- **Engine.** It is pinned by SHA-256, fetched locally (`npm run engine:fetch`, git-ignored,
  refused by Vercel builds), and loaded only when the user slices.
  - Every byte is verified again in the worker before it runs.
  - `/studio` is cross-origin isolated (COOP/COEP) for the engine's threads; no other page
    changes.
- **Results.** The G-code stays in memory.
  - It is checked by `gcode-validate.ts` and opened in the existing Preview, so the
    analyzer and toolpaths are the same as for any file.
  - It is compared with the previous slice through lightweight summaries.
  - It can be downloaded locally.
- **Accounting.** Slicing never reserves or ledgers anything. Only an explicit "Register
  planned/completed print" goes through the existing Analyze flow and accounting RPCs.
- **Licensing.** The engine is AGPL-3.0 and is **not approved for distribution**
  ([docs/SLICER_LICENSING.md](docs/SLICER_LICENSING.md)).
- **Hardware.** Generated G-code is labelled Experimental until the physical validation
  protocol ([docs/PRINTER_VALIDATION.md](docs/PRINTER_VALIDATION.md)) is complete.

## 9. Future architecture

* **Web slicer** — built as an experiment (§8d). Production needs: a licensing decision,
  validated prints on the SV06, and hosting for the engine as a cached static asset.
  The generated G-code is returned to the device, analysed by the same worker, and only
  metadata is saved: a G-code artifact with `derived_from_artifact_id` → the model artifact
  and the immutable `slice_config`/`slice_config_hash`. Historical toolpath previews ask the
  user to select the G-code again.
* **Connected printers** — `src/lib/providers/printer.ts`: OctoPrint, Moonraker or a
  dial-out local agent. Local or freshly sliced G-code goes straight from the device to the
  local printer server; the cloud keeps job references, status and accounting only.
  Provider events settle jobs through the existing RPCs with provider job ids as
  idempotency keys. Manual printers always report not connected.

## 9b. Real-world validation

`tests/fixtures/gcode/real/` holds genuine slicer exports with sidecar metadata;
`npm run gcode:validate` writes `docs/GCODE_VALIDATION.md` and
`src/lib/gcode/realworld.test.ts` enforces tolerances (toolpath vs slicer length < 1%).
Current corpus: PrusaSlicer 2.7.2 with the official Sovol SV06 profile (9 files). Cura,
Sovol Cura and OrcaSlicer exports are pending — see the fixture README.

## 10. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Slicer metadata formats change | Adapters isolated; extrusion cross-check flags mismatches |
| Over-trusting client numbers | Strict metadata validation; mass recalculated in SQL; provenance labels; measured settlement + reconciliation as backstops (see §5b) |
| Lost updates under concurrency | Row locks, idempotency keys, optimistic preview versions |
| Ledger drift | Append-only ledger, cache recomputation check, property tests |
| Free-tier limits | No file storage at all; metadata rows are small; no background services |
| Huge files | Parsed in the browser worker (1 GiB limit, bounded memory); server never sees them |
| Supabase default grants | Final privileges migration revokes and re-grants explicitly |

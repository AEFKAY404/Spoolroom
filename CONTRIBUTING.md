# Contributing to Spoolroom

Thanks for helping. Spoolroom is a small, careful project. It holds people's shared filament
balances and generates G-code for real printers, so correctness and privacy come before
features.

## Ground rules

- **Local-first is not negotiable.** Model files, mesh geometry, G-code and toolpaths stay on
  the user's device:
  - never upload them, and never write them to IndexedDB, Cache Storage or localStorage;
  - the E2E suite checks this; keep those checks passing.
- **Accounting goes through the database functions.** Filament moves only through the
  `SECURITY DEFINER` RPCs and the ledger. Read the invariants in `ARCHITECTURE.md` before
  touching them; any change needs database tests (`tests/db`).
- **Don't present slicer output as safe to print.** Generated G-code stays "Experimental"
  until the protocol in `docs/PRINTER_VALIDATION.md` has passed on real hardware.
- **No new runtime services, paid infrastructure or secrets.** The app runs on a Supabase
  publishable key and static hosting.
- **Licensing.** Contributions are accepted under **AGPL-3.0-or-later**, the project's licence.
  - Don't add dependencies with incompatible licences.
  - Update `THIRD_PARTY_NOTICES.md` when you add one.
  - Never commit third-party engines or binaries; they're fetched by pinned hash.

## Branches

- **`main`:** active development. Open pull requests against it.
- **Releases** are tags (`v1.2.0`, …), and the matching entry in [CHANGELOG.md](CHANGELOG.md).
  A deployment's `/open-source` page links the tag of the version it runs.

## Development

See the README's "Getting started". Before opening a pull request:

```bash
npm run lint && npm run typecheck && npm test
```

```bash
npm run test:db
```

```bash
npm run test:e2e
```

If you touched slicing, run `npm run engine:fetch` once, then:

```bash
npm run test:engine
```

- **Migrations.** Add a new file in `supabase/migrations/` (never edit an applied one), with a
  rollback in `supabase/rollbacks/`. Database tests must cover it.
- **New slicing settings.** Add the field to the schema (`src/lib/slicing/settings/schema.ts`),
  map it in the adapter, and add it to the engine echo test so it's proven to be applied.
- **Test data.** Tests use generated models and fictional households only. Never commit real
  household data, personal emails, models you don't have the right to share, or credentials.

## Pull requests

- **Keep them focused**, and describe what changed and how you verified it.
- **UI changes** need a screenshot at desktop and phone widths.
- **One commit per meaningful step** is welcome; we don't squash history.

## Reporting bugs

Use the issue templates. For anything security-related, see [SECURITY.md](SECURITY.md) and
**don't** open a public issue.

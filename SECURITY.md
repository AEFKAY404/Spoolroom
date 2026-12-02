# Security policy

## Reporting a vulnerability

Please **don't** open a public issue. Instead:

- use GitHub's **private vulnerability reporting** ("Report a vulnerability" under the
  repository's Security tab).

Include:
- what you found;
- how to reproduce it;
- the impact you expect.

We aim to acknowledge reports within a week, and to coordinate disclosure once a fix is
available.

Please never test against someone else's deployment or data. Run your own instance (README →
Getting started) and use the fictional seed data.

## Scope and design

- **Authorisation.** Row-level security protects every table; filament moves only through
  database functions that check membership and role. The Supabase URL and publishable key
  are public by design.
- **No secrets in the app.** Spoolroom needs no secret or service-role key. If you find one in
  the repository or a build, that's a vulnerability; please report it.
- **Untrusted input.** G-code, STL/OBJ/3MF files and slicer settings are all untrusted:
  - parsers have hard limits;
  - 3MF archives are size- and ratio-checked;
  - external references in model files are never fetched.
- **Slicing engine.** It is pinned by SHA-256 and verified in the browser before it runs. It
  is loaded only from the deployment's own origin.
- **Generated G-code** passes automated plausibility checks (`src/lib/slicing/gcode-validate.ts`).
  These are **not** a safety guarantee for a printer: supervise your prints.

## Supported versions

Only the latest release and the main development branch receive fixes.

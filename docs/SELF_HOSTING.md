# Self-hosting Spoolroom

Run your own, completely independent Spoolroom. Free tiers of Supabase and Vercel are enough.
None of the steps below touch anyone else's infrastructure.

## 1. Supabase

1. **Create a project** at supabase.com, choosing the region nearest you.
2. **Apply the schema** from a checkout of this repository:

   ```bash
   npx supabase link --project-ref <your-project-ref>
   ```

   ```bash
   npx supabase db push
   ```

   `db push` applies `supabase/migrations/` in order.
   **Do not run `supabase/seed.sql` against your project.** It's a fictional development
   household with a published password.
3. **Configure Auth** in the dashboard. Spoolroom uses email and password only and sends no
   email, so no SMTP is needed.
   - **Authentication → Providers → Email:**
     - enabled;
     - **Confirm email off**;
     - minimum password length **8**.
   - **Authentication → URL Configuration:**
     - **Site URL**: your site, for example `https://spoolroom.example.org`;
     - **Redirect URLs**: `<site>/auth/callback`.
   - **Recommended:** turn on **leaked-password protection** (Authentication → Password
     security), if your plan offers it.
4. **Note the keys.** You need the project URL and the **publishable** key (Project
   Settings → API). The secret and service-role keys are **not** needed and should never be
   given to the app.

## 2. The web app

Any Node 22 host works. On Vercel:

1. Import your fork, choosing the Next.js framework preset.
2. Set the environment variables for **Production** only:

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<your-project-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | your publishable key |
   | `NEXT_PUBLIC_SITE_URL` | your site URL |
   | `NEXT_PUBLIC_SOURCE_REPOSITORY` | your public fork, for example `https://github.com/you/spoolroom` |

   Keep previews without Supabase variables: they then can't reach your data.
3. Deploy. `npm run build` runs the `prebuild` steps:
   - it generates `/licenses/THIRD-PARTY-LICENSES.txt`;
   - it runs the slicing-engine release check (see below).
4. Open `<site>/signup`, create the first account, and set up your household. The first
   person to create a household is its owner.

## 3. Slicing (optional)

The slicing engine is AGPL-3.0, and serving it to browsers is distribution. Enable it only
once its corresponding source is available to your users:

1. On a machine with unrestricted internet, build the complete source archive. Either run
   `scripts/slicer/corresponding-source-docker.sh` (Docker; works on macOS, Windows and Linux,
   and reproduces the published archive byte for byte), or on Linux run
   `PIN=1 scripts/slicer/corresponding-source.sh` once, then
   `scripts/slicer/corresponding-source.sh`. It must finish without "INCOMPLETE".
   If you change the engine's licence inputs, also run `scripts/licenses/engine-licenses.sh`.
2. Publish `dist/corresponding-source/orcawasm-wasm-v2.4.2-patch29.tar` and its `.sha256`
   as assets of a release named `engine-orcawasm-2.4.2-patch29-source` in your public fork.
3. In `release/engine-release.json` set:
   - `sourceRepository` and `engineSourceRelease` to your public fork and that release;
   - `applicationSourceRef`: `"commit"` if you deploy commits of your public fork, or keep
     `"version-tag"` and push a `v<version>` tag there for every version you deploy;
   - `engineSourceArchiveSha256` to the archive's SHA-256, and
     `engineSourceReleasePublished: true`;
   - `production: true`.
4. Run `npm run release:check` locally; it should say "ready for production". Then deploy.

The build then:
- fetches the engine by pinned URL;
- verifies every SHA-256;
- serves it from your own origin with immutable caching and COOP/COEP/CORP headers.

Users download it only when they press **Slice**.

## 4. Updating

- **Pull upstream changes into your fork.**
- **Check for new migrations.** Look in `supabase/migrations/`, and read the migration and
  its rollback in `supabase/rollbacks/` before applying it to a database with real data.
- **Back up first:** [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md).
- **Then apply with `npx supabase db push`** and redeploy.

## 5. Your obligations under the AGPL

- **Keep `/open-source` reachable.** Every deployment shows its version, the exact commit and
  the source and licence links there. Keep it reachable and accurate.
- **Publish modified source.** If you modify Spoolroom, publish your modified source, for
  example your fork at the deployed commit, and point `NEXT_PUBLIC_SOURCE_REPOSITORY` at it.
- **Keep the engine source available.** If you serve the slicing engine, keep its
  corresponding source available for as long as you serve it.

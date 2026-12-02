# Backup and recovery (Supabase Free)

Spoolroom keeps everything that matters in one Postgres database: accounts, households,
spools, the filament ledger, print records and print details. **There are no print files
to back up** — G-code never leaves the device that analysed it. Avatars (Supabase Storage)
are the only files, and losing them is harmless.

## Limits of the Free plan

* **No automatic backups and no point-in-time recovery.** If you don't take dumps, there is
  nothing to restore.
* **Pauses after 7 days without activity.** Data is kept; the site shows errors until you
  press **Restore project** in the Supabase dashboard (takes a few minutes). Opening the app
  once a week prevents it.
* Database limit 500 MB — a print record is a few KB, so years of household use fit.

## Weekly backup (5 minutes)

On any computer with Node.js and Docker (the Supabase CLI uses Docker for `db dump`):

```bash
npx supabase login
```

```bash
npx supabase link --project-ref <project-ref>
```

```bash
npx supabase db dump --linked -f backups/schema.sql
```

```bash
npx supabase db dump --linked --data-only --use-copy -f "backups/data-$(date +%F).sql"
```

```bash
npx supabase db dump --linked --role-only -f backups/roles.sql
```

`link` asks for the database password (Supabase dashboard → Project settings → Database →
reset it if you never saved it). Keep the `backups/` folder **outside the repository**
(it's personal data) — e.g. an encrypted cloud folder. Keep at least the last 4 weekly
dumps.

## Ledger preservation

The filament ledger is append-only: the database refuses updates and deletes, and every
correction is a new entry. A dump therefore contains the complete accounting history, and
balances can always be recomputed from it — `verify_spool_ledger` (or "books balance" on a
spool page) checks this after a restore.

## Migration recovery

* Migrations live in `supabase/migrations/` and are applied in filename order. Production's
  migration history uses the same version numbers, so `npx supabase db push` applies only
  new files.
* Take a dump immediately before every `db push`.
* If a migration fails, Postgres rolls that migration back; fix the file and push again.
* If a migration succeeded but was wrong, write a **new** migration that corrects it. Never
  edit an applied migration file.

## Restoring into an isolated database (practice or real recovery)

Never test a restore against production. Create a separate Free project (or use the local
stack), then:

```bash
npx supabase start
```

```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f backups/schema.sql
```

```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f backups/data-YYYY-MM-DD.sql
```

Check: sign in with a real account against the restored copy, open a spool, confirm
"books balance". For a real disaster, restore into a **new** Supabase project and point
Vercel's `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` at it, then
redeploy.

## Recovering from accidental administrative changes

Most mistakes don't need a restore:

| Mistake | Fix in the app |
|---|---|
| Wrong allocation applied | Apply the right one — the ledger records both |
| Member removed by mistake | Send them a new invite; history is kept, quota re-split |
| Print settled with the wrong weight | Weigh the spool → reconcile; or record a correcting transfer |
| Spool added with the wrong remaining weight | Weigh it → reconcile (gain or loss is recorded) |
| Spool archived by mistake | Archiving keeps all records; press **Restore** on the spool page |

Use a restore only for data loss or corruption. To recover one household's records
without rolling back everyone else, restore the dump into an isolated database and copy
across only the rows you need.

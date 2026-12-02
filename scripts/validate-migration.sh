#!/usr/bin/env bash
# Validates 20261203000100_printer_profiles.sql against a database that looks like
# production before the upgrade: the LOCAL stack is reset to the v1.0.1 schema (all
# migrations up to 20261202000100), loaded with the development seed plus edge-case
# printers, fingerprinted, migrated, and fingerprinted again.
#
#   scripts/validate-migration.sh            (needs `npx supabase start`; LOCAL ONLY)
#
# Never point this at production: it resets the database it runs against.
set -euo pipefail
DB="${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$DB" in *127.0.0.1*|*localhost*) ;; *) echo "Refusing: $DB is not a local database" >&2; exit 2 ;; esac
PSQL=(psql "$DB" -v ON_ERROR_STOP=1 -qAt)

echo "1. Reset local database to the v1.0.1 schema (+ development seed)"
npx supabase db reset --version 20261202000100 >/dev/null 2>&1
[ "$("${PSQL[@]}" -c "select count(*) from information_schema.columns where table_name='printers' and column_name='bed_origin'")" = 0 ] || { echo "bed_origin already present?" >&2; exit 1; }

echo "2. Add edge-case printers like a long-lived household might have"
"${PSQL[@]}" <<'SQL'
insert into public.printers (household_id, name, model, build_volume_mm, nozzle_diameter_mm)
select id, 'Big printer', 'Custom', '{300,300,400}', 0.6 from public.households order by created_at limit 1;
insert into public.printers (household_id, name, build_volume_mm, nozzle_diameter_mm)
select id, 'No size stored', null, null from public.households order by created_at limit 1;
insert into public.printers (household_id, name, archived_at)
select id, 'Old printer', now() - interval '30 days' from public.households order by created_at limit 1;
SQL

FP_SQL=$(cat <<'SQL'
select t, md5(coalesce(string_agg(r, '|' order by r), '')) from (
  select 'printers' t, (id, household_id, name, model, build_volume_mm, nozzle_diameter_mm, manual_status, status_note, provider, loaded_spool_id, archived_at, created_at)::text r from public.printers
  union all select 'filament_ledger', l::text from public.filament_ledger l
  union all select 'spool_balances', b::text from public.spool_balances b
  union all select 'filament_spools', s::text from public.filament_spools s
  union all select 'filament_reservations', x::text from public.filament_reservations x
  union all select 'print_jobs', j::text from public.print_jobs j
  union all select 'print_artifacts', a::text from public.print_artifacts a
  union all select 'quota_transfers', q::text from public.quota_transfers q
  union all select 'household_members', m::text from public.household_members m
  union all select 'expenses', e::text from public.expenses e
) z group by t order by t
SQL
)
"${PSQL[@]}" -c "$FP_SQL" > /tmp/spoolroom-fp-before.txt
echo "   $(wc -l < /tmp/spoolroom-fp-before.txt) tables fingerprinted; $("${PSQL[@]}" -c "select count(*) from public.printers") printers, $("${PSQL[@]}" -c "select count(*) from public.filament_ledger") ledger rows, $("${PSQL[@]}" -c "select count(*) from public.print_jobs") print jobs"

echo "3. Apply the printer-profile migration"
npx supabase migration up >/dev/null 2>&1
"${PSQL[@]}" -c "select version from supabase_migrations.schema_migrations order by version desc limit 1"

echo "4. Compare"
"${PSQL[@]}" -c "$FP_SQL" > /tmp/spoolroom-fp-after.txt
if diff -u /tmp/spoolroom-fp-before.txt /tmp/spoolroom-fp-after.txt; then echo "   OK: printers (all pre-existing columns) and every accounting table unchanged"; else echo "FAIL: data changed" >&2; exit 1; fi
"${PSQL[@]}" -c "select count(*) filter (where bed_origin = 'front_left') || '/' || count(*) from public.printers" | sed 's/^/   bed_origin front_left on existing printers: /'
"${PSQL[@]}" -c "select string_agg(conname || '=' || convalidated, ', ') from pg_constraint where conname in ('printers_build_volume_valid','printers_nozzle_valid')" | sed 's/^/   constraints validated: /'
"${PSQL[@]}" -c "select has_function_privilege('anon', 'public.update_printer_profile(uuid,text,text,int,int,int,numeric,text)', 'execute') || ' / ' || has_function_privilege('authenticated', 'public.update_printer_profile(uuid,text,text,int,int,int,numeric,text)', 'execute')" | sed 's/^/   RPC execute anon \/ authenticated: /'
"${PSQL[@]}" -c "select has_column_privilege('authenticated', 'public.printers', 'bed_origin', 'update') || ' / ' || has_column_privilege('authenticated', 'public.printers', 'build_volume_mm', 'update')" | sed 's/^/   direct UPDATE of bed_origin \/ build_volume_mm by authenticated: /'
"${PSQL[@]}" -c "select relrowsecurity from pg_class where oid = 'public.printers'::regclass" | sed 's/^/   RLS enabled on printers: /'
echo "Done. The local database is now at the latest schema with the seed + edge printers."

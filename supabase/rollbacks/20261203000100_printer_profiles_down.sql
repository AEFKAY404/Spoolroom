-- Manual rollback for 20261203000100_printer_profiles.sql. NOT a migration: run it by hand
-- (SQL editor / psql) only if v1.1.0 is rolled back to v1.0.1 and the column must go.
-- v1.0.1 works with the migration in place (it never reads or writes bed_origin), so the
-- usual rollback is to redeploy v1.0.1 and leave the schema as it is.
-- Dropping bed_origin loses any origin an admin set ('center' printers); record them first:
--   select id, name, bed_origin from public.printers where bed_origin <> 'front_left';
begin;
drop function if exists public.update_printer_profile(uuid, text, text, int, int, int, numeric, text);
alter table public.printers drop constraint if exists printers_build_volume_valid;
alter table public.printers drop constraint if exists printers_nozzle_valid;
alter table public.printers drop column if exists bed_origin;
delete from supabase_migrations.schema_migrations where version = '20261203000100';
commit;

-- Spoolroom — printer profiles for Studio (Phase 1.5).
-- Studio draws the selected printer's real bed and build volume. Printers already store
-- build_volume_mm (default 220×220×250, the Sovol SV06's nominal size) and
-- nozzle_diameter_mm; this adds where G-code X0 Y0 sits on the bed and lets
-- administrators edit the profile. No geometry or file data is stored.
--
-- Backward compatible with v1.0.1: one new column with a default, two CHECK constraints
-- that the existing defaults ({220,220,250}, 0.40) satisfy, one new admin-only RPC. Existing
-- rows are not rewritten except for the new column's default; no accounting table is touched.
-- If an existing row violated a constraint the whole migration would fail and roll back
-- (nothing half-applied). Rollback: supabase/rollbacks/20261203000100_printer_profiles_down.sql.

alter table public.printers
  add column bed_origin text not null default 'front_left' check (bed_origin in ('front_left', 'center'));

alter table public.printers
  add constraint printers_build_volume_valid check (
    build_volume_mm is null or (
      array_ndims(build_volume_mm) = 1
      and array_length(build_volume_mm, 1) = 3
      and array_position(build_volume_mm, null) is null
      and build_volume_mm[1] between 50 and 2000
      and build_volume_mm[2] between 50 and 2000
      and build_volume_mm[3] between 20 and 2000)),
  add constraint printers_nozzle_valid check (nozzle_diameter_mm is null or nozzle_diameter_mm between 0.1 and 2);

create function public.update_printer_profile(
  p_printer uuid, p_name text, p_model text, p_bed_x int, p_bed_y int, p_max_z int, p_nozzle_mm numeric, p_origin text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.printers where id = p_printer;
  if not found then raise exception 'Printer not found' using errcode = 'P0002'; end if;
  perform private.require_admin(v_household);
  if nullif(trim(p_name), '') is null or char_length(trim(p_name)) > 60 then
    raise exception 'Give the printer a name (up to 60 characters)' using errcode = '22023';
  end if;
  if p_bed_x not between 50 and 2000 or p_bed_y not between 50 and 2000 or p_max_z not between 20 and 2000 then
    raise exception 'Build volume must be 50–2000 mm wide/deep and 20–2000 mm tall' using errcode = '22023';
  end if;
  if p_nozzle_mm is null or p_nozzle_mm not between 0.1 and 2 then
    raise exception 'Nozzle diameter must be between 0.1 and 2 mm' using errcode = '22023';
  end if;
  if p_origin not in ('front_left', 'center') then
    raise exception 'Unknown bed origin' using errcode = '22023';
  end if;
  update public.printers
     set name = trim(p_name), model = nullif(trim(p_model), ''), build_volume_mm = array[p_bed_x, p_bed_y, p_max_z],
         nozzle_diameter_mm = round(p_nozzle_mm, 2), bed_origin = p_origin
   where id = p_printer;
  perform private.log(v_household, 'printer.profile_changed', 'printer', p_printer,
    jsonb_build_object('build_volume_mm', array[p_bed_x, p_bed_y, p_max_z], 'nozzle_mm', p_nozzle_mm, 'origin', p_origin));
end;
$$;

revoke execute on function public.update_printer_profile(uuid, text, text, int, int, int, numeric, text) from public, anon;
grant execute on function public.update_printer_profile(uuid, text, text, int, int, int, numeric, text) to authenticated;

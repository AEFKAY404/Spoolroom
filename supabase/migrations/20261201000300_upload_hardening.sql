-- Spoolroom — upload pipeline hardening.
--   * analysis is claimed atomically (status 'analyzing') so it runs once per file
--   * abandoned uploads expire; files referenced by any print job are never expired
--   * per-household storage cap and a cap on concurrent pending uploads per user
--   * garbage collection lists orphaned storage objects for the server to delete

alter table public.print_files drop constraint print_files_status_check;
alter table public.print_files add constraint print_files_status_check
  check (status in ('pending','analyzing','uploaded','analyzed','rejected','deleted','expired'));
alter table public.print_files add column analysis_started_at timestamptz;
alter table public.print_files add column expired_at timestamptz;

create or replace function private.limits()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'max_file_bytes', 50 * 1024 * 1024,            -- Supabase Free: 50 MB per object
    'uploads_per_user_per_hour', 30,
    'uploads_per_household_per_day', 200,
    'max_pending_uploads_per_user', 5,
    'max_household_storage_bytes', 800 * 1024 * 1024  -- leaves headroom in the 1 GB Free storage quota
  );
$$;

create or replace function public.register_print_file(p_household uuid, p_original_name text, p_size_bytes bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_limits jsonb := private.limits();
  v_id uuid := gen_random_uuid();
  v_safe text;
  v_path text;
  v_ext text := lower(substring(coalesce(p_original_name, '') from '\.([A-Za-z0-9]+)$'));
  v_used bigint;
begin
  if v_ext is null or v_ext not in ('gcode','gco','gc') then
    raise exception 'UNSUPPORTED_FILE: only .gcode, .gco and .gc files are supported in this version' using errcode = 'P0001';
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'File is empty' using errcode = '22023';
  end if;
  if p_size_bytes > (v_limits ->> 'max_file_bytes')::bigint then
    raise exception 'FILE_TOO_LARGE: maximum size is % MB', (v_limits ->> 'max_file_bytes')::bigint / 1048576 using errcode = 'P0001';
  end if;
  if (select count(*) from public.print_files where uploaded_by = v_user and created_at > now() - interval '1 hour')
     >= (v_limits ->> 'uploads_per_user_per_hour')::int then
    raise exception 'RATE_LIMITED: too many uploads this hour, try again later' using errcode = 'P0001';
  end if;
  if (select count(*) from public.print_files where household_id = p_household and created_at > now() - interval '1 day')
     >= (v_limits ->> 'uploads_per_household_per_day')::int then
    raise exception 'RATE_LIMITED: household upload limit reached for today' using errcode = 'P0001';
  end if;
  if (select count(*) from public.print_files where uploaded_by = v_user and status in ('pending','analyzing') and created_at > now() - interval '1 day')
     >= (v_limits ->> 'max_pending_uploads_per_user')::int then
    raise exception 'RATE_LIMITED: finish or cancel your other uploads first' using errcode = 'P0001';
  end if;
  select coalesce(sum(size_bytes), 0) into v_used from public.print_files
   where household_id = p_household and status not in ('deleted','expired','rejected');
  if v_used + p_size_bytes > (v_limits ->> 'max_household_storage_bytes')::bigint then
    raise exception 'STORAGE_FULL: the household has % MB of G-code stored; delete old files from History', v_used / 1048576
      using errcode = 'P0001';
  end if;
  v_safe := private.safe_filename(p_original_name);
  v_path := p_household::text || '/' || v_id::text || '/' || v_safe;
  insert into public.print_files (id, household_id, uploaded_by, kind, storage_path, original_name, safe_name, size_bytes)
  values (v_id, p_household, v_user, 'gcode', v_path, left(p_original_name, 255), v_safe, p_size_bytes);
  return jsonb_build_object('file_id', v_id, 'storage_path', v_path, 'safe_name', v_safe);
end;
$$;

-- Server-only garbage collection (service role). Marks abandoned uploads as expired and
-- returns every storage path the caller should delete through the Storage API.
--   pending/analyzing older than p_pending_hours  → upload never finished
--   uploaded/analyzed older than p_unused_days with no print job → never used
--   storage objects older than a day that no live file row points at → orphans
-- Files referenced by any print job are never expired.
create function public.maintenance_collect_garbage(p_pending_hours int default 24, p_unused_days int default 7)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_expired jsonb;
  v_orphans jsonb;
begin
  with doomed as (
    update public.print_files f
       set status = 'expired', expired_at = now()
     where not exists (select 1 from public.print_jobs j where j.file_id = f.id)
       and ((f.status in ('pending','analyzing') and f.created_at < now() - make_interval(hours => p_pending_hours))
         or (f.status in ('uploaded','analyzed','rejected') and f.created_at < now() - make_interval(days => p_unused_days)))
    returning f.storage_path, f.thumbnail_path
  )
  select coalesce(jsonb_agg(p) filter (where p is not null), '[]') into v_expired
  from doomed, lateral (values (storage_path), (thumbnail_path)) v(p);

  select coalesce(jsonb_agg(o.name), '[]') into v_orphans
  from storage.objects o
  where o.bucket_id = 'print-files'
    and o.created_at < now() - interval '1 day'
    and not exists (
      select 1 from public.print_files f
      where f.status not in ('expired','deleted')
        and (f.storage_path = o.name or f.thumbnail_path = o.name));

  return jsonb_build_object('expired', v_expired, 'orphans', v_orphans);
end;
$$;

revoke execute on function public.maintenance_collect_garbage(int, int) from public, anon, authenticated;
grant execute on function public.maintenance_collect_garbage(int, int) to service_role;
revoke execute on function public.register_print_file(uuid, text, bigint) from public, anon;
grant execute on function public.register_print_file(uuid, text, bigint) to authenticated;
grant update (status, analysis_started_at, storage_path, sha256, thumbnail_path, expired_at) on public.print_files to service_role;

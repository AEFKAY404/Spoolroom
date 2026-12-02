-- Spoolroom — Phase 1C print files, analysis, print jobs, reservations and lifecycle.

create type public.print_status as enum ('draft', 'queued', 'printing', 'completed', 'failed', 'cancelled');
create type public.file_kind as enum ('gcode', 'stl', '3mf', 'obj');

-- ---------------------------------------------------------------------------
-- Files (G-code today; source models and slicer output later)
-- ---------------------------------------------------------------------------
create table public.print_files (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  uploaded_by uuid not null references public.profiles (id),
  kind public.file_kind not null default 'gcode',
  status text not null default 'pending' check (status in ('pending','uploaded','analyzed','rejected','deleted')),
  storage_path text not null unique check (char_length(storage_path) <= 300),
  original_name text not null check (char_length(original_name) between 1 and 255),
  safe_name text not null check (safe_name ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  thumbnail_path text,
  -- Future web slicer: generated G-code points at its source model and exact slicing config.
  derived_from_file_id uuid references public.print_files (id),
  slice_config jsonb,
  slice_config_hash text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index print_files_household_idx on public.print_files (household_id, created_at desc);
create index print_files_sha_idx on public.print_files (household_id, sha256) where sha256 is not null;
create index print_files_uploader_recent_idx on public.print_files (uploaded_by, created_at desc);

create table public.print_analysis (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.print_files (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  parser_version text not null,
  method text not null check (method in ('metadata_mass','metadata_length','metadata_volume','extrusion','none')),
  confidence text not null check (confidence in ('high','medium','low','none')),
  slicer_name text,
  slicer_version text,
  filament_length_mm numeric(14,3),
  length_source text check (length_source in ('metadata','extrusion')),
  filament_volume_mm3 numeric(16,3),
  extrusion_length_mm numeric(14,3),
  reported_mass_mg bigint,
  reported_diameter_mm numeric(4,2),
  reported_density_g_cm3 numeric(5,3),
  estimated_duration_s int,
  material text,
  layer_height_mm numeric(5,3),
  layer_count int,
  nozzle_temp_c numeric(5,1),
  bed_temp_c numeric(5,1),
  nozzle_diameter_mm numeric(4,2),
  infill_percent numeric(5,2),
  supports text,
  dimensions_mm jsonb,
  tool_count int not null default 1,
  requires_review boolean not null default false,
  warnings jsonb not null default '[]',
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index print_analysis_file_idx on public.print_analysis (file_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Print jobs & reservations
-- ---------------------------------------------------------------------------
create table public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  printer_id uuid references public.printers (id),
  spool_id uuid not null references public.filament_spools (id),
  owner_id uuid not null references public.profiles (id),
  created_by uuid not null references public.profiles (id),
  file_id uuid references public.print_files (id),
  analysis_id uuid references public.print_analysis (id),
  name text not null check (char_length(name) between 1 and 120),
  status public.print_status not null default 'draft',
  estimate_mg bigint not null check (estimate_mg >= 0),
  estimate_method text not null check (estimate_method in ('metadata_mass','metadata_length','metadata_volume','extrusion','manual')),
  estimate_confidence text not null default 'none' check (estimate_confidence in ('high','medium','low','none')),
  estimate_flags jsonb not null default '[]',
  estimated_duration_s int,
  settled_mg bigint check (settled_mg is null or settled_mg >= 0),
  settlement_method text check (settlement_method in ('estimate','measured','corrected','percentage','manual')),
  failure_percent numeric(5,2) check (failure_percent is null or failure_percent between 0 and 100),
  failure_reason text check (char_length(failure_reason) <= 300),
  retrospective boolean not null default false,
  repeat_of uuid references public.print_jobs (id),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status in ('completed','failed','cancelled')) = (finished_at is not null)),
  check (status not in ('completed','failed') or settled_mg is not null)
);
create index print_jobs_household_idx on public.print_jobs (household_id, created_at desc);
create index print_jobs_owner_idx on public.print_jobs (owner_id, status);
create index print_jobs_spool_idx on public.print_jobs (spool_id);
-- One physical printer can run one job at a time.
create unique index print_jobs_one_printing_per_printer on public.print_jobs (printer_id) where status = 'printing';
create trigger print_jobs_touch before update on public.print_jobs
  for each row execute function private.touch_updated_at();

alter table public.filament_ledger
  add constraint filament_ledger_job_fk foreign key (print_job_id) references public.print_jobs (id);

create table public.filament_reservations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  print_job_id uuid not null references public.print_jobs (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id),
  user_id uuid not null references public.profiles (id),
  amount_mg bigint not null check (amount_mg >= 0),
  status text not null default 'active' check (status in ('active','settled','released')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((status = 'active') = (closed_at is null))
);
create unique index filament_reservations_one_active on public.filament_reservations (print_job_id) where status = 'active';

-- Requests raised from the "not enough quota" flow.
create table public.quota_requests (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  requester_id uuid not null references public.profiles (id),
  recipient_id uuid references public.profiles (id),
  kind text not null check (kind in ('transfer','allocation','settlement')),
  amount_mg bigint not null check (amount_mg > 0),
  print_job_id uuid references public.print_jobs (id),
  message text check (char_length(message) <= 300),
  status text not null default 'pending' check (status in ('pending','approved','declined','cancelled')),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'transfer' or recipient_id is not null),
  check (recipient_id is null or recipient_id <> requester_id)
);
create index quota_requests_pending_idx on public.quota_requests (household_id) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Limits
-- ---------------------------------------------------------------------------
create function private.limits()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'max_file_bytes', 50 * 1024 * 1024,       -- Supabase free tier per-file limit
    'uploads_per_user_per_hour', 30,
    'uploads_per_household_per_day', 200
  );
$$;

-- ---------------------------------------------------------------------------
-- Estimation (mirrors src/lib/gcode/estimate.ts — keep in sync; parity is tested)
--   mass_mg = π · (d/2)² · L_mm · ρ_g/cm³      (mm³ · g/cm³ = mg)
-- ---------------------------------------------------------------------------
create function private.estimate_mass(p_analysis public.print_analysis, p_diameter numeric, p_density numeric)
returns table (mass_mg bigint, method text, flags jsonb)
language plpgsql stable set search_path = '' as $$
declare
  c_pi constant numeric := 3.14159265358979;
  v_from_length numeric;
  v_from_volume numeric;
  v_alt numeric;
  v_alt_method text;
begin
  if p_analysis.filament_length_mm is not null and p_analysis.filament_length_mm > 0 then
    v_from_length := c_pi * (p_diameter / 2) ^ 2 * p_analysis.filament_length_mm * p_density;
  end if;
  if p_analysis.filament_volume_mm3 is not null and p_analysis.filament_volume_mm3 > 0 then
    v_from_volume := p_analysis.filament_volume_mm3 * p_density;
  end if;
  v_alt := coalesce(v_from_length, v_from_volume);
  v_alt_method := case
    when v_from_length is not null then
      case when p_analysis.length_source = 'extrusion' then 'extrusion' else 'metadata_length' end
    when v_from_volume is not null then
      case when p_analysis.method = 'extrusion' then 'extrusion' else 'metadata_volume' end
  end;

  if p_analysis.reported_mass_mg is not null and p_analysis.reported_mass_mg > 0 then
    if v_alt is not null and abs(v_alt - p_analysis.reported_mass_mg) > 0.05 * p_analysis.reported_mass_mg then
      return query select round(v_alt)::bigint, v_alt_method, '["slicer_mass_mismatch"]'::jsonb;
      return;
    end if;
    return query select p_analysis.reported_mass_mg, 'metadata_mass'::text, '[]'::jsonb;
    return;
  end if;
  if v_alt is not null then
    return query select round(v_alt)::bigint, v_alt_method, '[]'::jsonb;
    return;
  end if;
  return query select null::bigint, null::text, '[]'::jsonb;
end;
$$;

-- Read-only estimate for a file on a given spool (used by the upload flow for display).
create function public.estimate_for_spool(p_file uuid, p_spool uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_file public.print_files;
  v_spool public.filament_spools;
  v_analysis public.print_analysis;
  v_est record;
begin
  select * into v_file from public.print_files where id = p_file;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_file.household_id);
  select * into v_spool from public.filament_spools where id = p_spool and household_id = v_file.household_id;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  select * into v_analysis from public.print_analysis where file_id = p_file order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('available', false, 'reason', 'not_analyzed');
  end if;
  select * into v_est from private.estimate_mass(v_analysis, v_spool.diameter_mm, v_spool.density_g_cm3);
  return jsonb_build_object(
    'available', v_est.mass_mg is not null and not v_analysis.requires_review,
    'reason', case when v_analysis.requires_review then 'requires_review' when v_est.mass_mg is null then 'no_data' end,
    'mass_mg', v_est.mass_mg,
    'method', v_est.method,
    'confidence', v_analysis.confidence,
    'flags', v_est.flags,
    'analysis_id', v_analysis.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- File registration (called by the upload API route with the user's session)
-- ---------------------------------------------------------------------------
create function private.safe_filename(p_name text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := lower(coalesce(p_name, ''));
  v_ext text := substring(v from '\.([a-z0-9]{1,8})$');
  v_base text := regexp_replace(v, '\.[a-z0-9]{1,8}$', '');
begin
  v_base := regexp_replace(v_base, '[^a-z0-9._-]+', '-', 'g');
  v_base := regexp_replace(v_base, '\.{2,}', '.', 'g');
  v_base := trim(both '-._' from v_base);
  if v_base = '' then v_base := 'print'; end if;
  return left(v_base, 80) || coalesce('.' || v_ext, '');
end;
$$;

create function public.register_print_file(p_household uuid, p_original_name text, p_size_bytes bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_limits jsonb := private.limits();
  v_id uuid := gen_random_uuid();
  v_safe text;
  v_path text;
  v_ext text := lower(substring(coalesce(p_original_name, '') from '\.([A-Za-z0-9]+)$'));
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
  v_safe := private.safe_filename(p_original_name);
  v_path := p_household::text || '/' || v_id::text || '/' || v_safe;
  insert into public.print_files (id, household_id, uploaded_by, kind, storage_path, original_name, safe_name, size_bytes)
  values (v_id, p_household, v_user, 'gcode', v_path, left(p_original_name, 255), v_safe, p_size_bytes);
  return jsonb_build_object('file_id', v_id, 'storage_path', v_path, 'safe_name', v_safe);
end;
$$;

create function public.delete_print_file(p_file uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_file public.print_files;
begin
  select * into v_file from public.print_files where id = p_file for update;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_file.household_id);
  if v_file.uploaded_by <> auth.uid() and not private.is_admin(v_file.household_id) then
    raise exception 'Only the uploader or an administrator can delete this file' using errcode = '42501';
  end if;
  update public.print_files set status = 'deleted', deleted_at = now() where id = p_file;
  perform private.log(v_file.household_id, 'file.deleted', 'file', p_file, jsonb_build_object('name', v_file.original_name));
  return jsonb_build_object('storage_path', v_file.storage_path, 'thumbnail_path', v_file.thumbnail_path);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lifecycle internals
-- ---------------------------------------------------------------------------
create function private.lock_job(p_job uuid)
returns public.print_jobs language plpgsql security definer set search_path = '' as $$
declare
  v public.print_jobs;
begin
  select * into v from public.print_jobs where id = p_job;
  if not found then raise exception 'Print job not found' using errcode = 'P0002'; end if;
  -- Lock order: spool, then job (matches every other accounting path).
  perform private.lock_spool(v.spool_id);
  select * into v from public.print_jobs where id = p_job for update;
  return v;
end;
$$;

create function private.require_job_actor(p_job public.print_jobs)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v uuid := private.require_member(p_job.household_id);
begin
  if p_job.owner_id <> v and not private.is_admin(p_job.household_id) then
    raise exception 'Only the print owner or an administrator can change this print' using errcode = '42501';
  end if;
  return v;
end;
$$;

create function private.invalid_transition(p_from public.print_status, p_action text)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'INVALID_TRANSITION: cannot % a % print', p_action, p_from using errcode = 'P0001';
end;
$$;

create function private.reserve(p_job public.print_jobs, p_op uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_available bigint;
  v_spool public.filament_spools;
begin
  select * into v_spool from public.filament_spools where id = p_job.spool_id;
  if v_spool.status in ('archived','empty') then
    raise exception 'SPOOL_UNAVAILABLE: this spool is %', v_spool.status using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.eligible_members(p_job.spool_id) e where e.user_id = p_job.owner_id) then
    raise exception 'NOT_ELIGIBLE: the print owner is not eligible for this spool' using errcode = 'P0001';
  end if;
  v_available := private.balance(p_job.spool_id, 'available', p_job.owner_id);
  if p_job.estimate_mg > v_available then
    raise exception 'INSUFFICIENT_QUOTA: needs % mg, % mg available', p_job.estimate_mg, v_available using errcode = 'P0001';
  end if;
  insert into public.filament_reservations (household_id, print_job_id, spool_id, user_id, amount_mg)
  values (p_job.household_id, p_job.id, p_job.spool_id, p_job.owner_id, p_job.estimate_mg);
  perform private.post(p_op, p_job.spool_id, 'reservation', 'available', p_job.owner_id, 'reserved', p_job.owner_id,
                       p_job.estimate_mg, p_job.id, null, 'Reserved for ' || p_job.name);
end;
$$;

create function private.release(p_job public.print_jobs, p_op uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_res public.filament_reservations;
begin
  select * into v_res from public.filament_reservations where print_job_id = p_job.id and status = 'active' for update;
  if not found then return; end if;
  perform private.post(p_op, v_res.spool_id, 'reservation_release', 'reserved', v_res.user_id, 'available', v_res.user_id,
                       v_res.amount_mg, p_job.id, v_res.id, 'Released');
  update public.filament_reservations set status = 'released', closed_at = now() where id = v_res.id;
end;
$$;

-- Settles p_amount of physical usage for a job into consumed/waste.
-- Reserved filament is used first; any excess is funded by p_strategy:
--   quota          owner's available quota only (default, any actor)
--   unallocated    owner's quota, then the household unallocated pool (admin)
--   household      owner's quota, unallocated, then proportionally from other members (admin)
--   inventory_gain owner's quota, then record that the spool held more filament than recorded (admin)
create function private.settle(
  p_job public.print_jobs, p_op uuid, p_amount bigint, p_to public.account_kind,
  p_type public.ledger_entry_type, p_strategy text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_res public.filament_reservations;
  v_reserved bigint := 0;
  v_from_res bigint;
  v_extra bigint;
  v_take bigint;
  v_strategy text := coalesce(p_strategy, 'quota');
begin
  if p_amount is null or p_amount < 0 then
    raise exception 'Settled amount must be zero or positive' using errcode = '22023';
  end if;
  if v_strategy not in ('quota','unallocated','household','inventory_gain') then
    raise exception 'Unknown overage strategy %', v_strategy using errcode = '22023';
  end if;
  if v_strategy <> 'quota' and not private.is_admin(p_job.household_id) then
    raise exception 'Only an administrator can settle overage outside your own quota' using errcode = '42501';
  end if;

  select * into v_res from public.filament_reservations where print_job_id = p_job.id and status = 'active' for update;
  if found then v_reserved := v_res.amount_mg; end if;

  v_from_res := least(v_reserved, p_amount);
  perform private.post(p_op, p_job.spool_id, p_type, 'reserved', p_job.owner_id, p_to, p_job.owner_id, v_from_res, p_job.id, v_res.id);
  -- Unused reservation goes back to the owner.
  perform private.post(p_op, p_job.spool_id, 'reservation_release', 'reserved', p_job.owner_id, 'available', p_job.owner_id,
                       v_reserved - v_from_res, p_job.id, v_res.id, 'Unused reservation released');

  v_extra := p_amount - v_from_res;
  if v_extra > 0 then
    v_take := least(v_extra, private.balance(p_job.spool_id, 'available', p_job.owner_id));
    if v_strategy = 'quota' and v_take < v_extra then
      raise exception 'INSUFFICIENT_QUOTA_FOR_OVERAGE: % mg more than reserved, % mg available', v_extra, v_take
        using errcode = 'P0001';
    end if;
    -- Without a reservation (retrospective prints) this is ordinary usage, not an overage.
    perform private.post(p_op, p_job.spool_id,
                         case when v_res.id is null then p_type else 'overage_settlement'::public.ledger_entry_type end,
                         'available', p_job.owner_id, p_to, p_job.owner_id,
                         v_take, p_job.id, null, case when v_res.id is null then null else 'Overage from own quota' end);
    v_extra := v_extra - v_take;

    if v_extra > 0 and v_strategy in ('unallocated','household') then
      v_take := least(v_extra, private.balance(p_job.spool_id, 'unallocated'));
      perform private.post(p_op, p_job.spool_id, 'overage_settlement', 'unallocated', null, p_to, p_job.owner_id,
                           v_take, p_job.id, null, 'Overage from unallocated pool');
      v_extra := v_extra - v_take;
    end if;
    if v_extra > 0 and v_strategy = 'household' then
      perform private.deduct_proportionally(p_job.spool_id, p_op, 'overage_settlement', v_extra, p_to, null,
        'Overage shared by household', p_job.owner_id, p_job.id);
      v_extra := 0;
    end if;
    if v_extra > 0 and v_strategy = 'inventory_gain' then
      perform private.post(p_op, p_job.spool_id, 'inventory_adjustment', 'supply', null, p_to, p_job.owner_id,
                           v_extra, p_job.id, null, 'Spool held more filament than recorded');
      v_extra := 0;
    end if;
    if v_extra > 0 then
      raise exception 'INSUFFICIENT_FILAMENT_FOR_OVERAGE: % mg could not be funded with strategy %', v_extra, v_strategy
        using errcode = 'P0001';
    end if;
  end if;

  if v_res.id is not null then
    update public.filament_reservations set status = 'settled', closed_at = now() where id = v_res.id;
  end if;
  update public.filament_spools set status = 'empty'
   where id = p_job.spool_id and remaining_mg = 0 and status not in ('archived','empty');
end;
$$;

create function private.job_json(p_job uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(j) from public.print_jobs j where j.id = p_job;
$$;

-- ---------------------------------------------------------------------------
-- Public lifecycle RPCs
-- ---------------------------------------------------------------------------
-- p_job: {
--   name, file_id?, spool_id, printer_id?, notes?,
--   manual_weight_g?            -- if set (or no analysis), estimate is manual
--   status: draft|queued|completed,
--   actual_weight_g?, settlement_method?: measured|corrected|manual, overage_strategy?
-- }
create function public.create_print_job(p_household uuid, p_job jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_id uuid := gen_random_uuid();
  v_file public.print_files;
  v_analysis public.print_analysis;
  v_spool public.filament_spools;
  v_est record;
  v_estimate bigint;
  v_method text;
  v_conf text := 'none';
  v_flags jsonb := '[]';
  v_status text := coalesce(p_job ->> 'status', 'draft');
  v_job public.print_jobs;
  v_actual bigint;
  v_printer uuid := (p_job ->> 'printer_id')::uuid;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'create_print_job');
  if v_prior is not null then return v_prior; end if;
  if v_status not in ('draft','queued','completed') then
    raise exception 'New prints start as draft, queued or completed' using errcode = '22023';
  end if;

  v_spool := private.lock_spool((p_job ->> 'spool_id')::uuid);
  if v_spool.household_id <> p_household then
    raise exception 'Spool not found' using errcode = 'P0002';
  end if;
  if v_printer is not null and not exists (select 1 from public.printers where id = v_printer and household_id = p_household) then
    raise exception 'Printer not found' using errcode = 'P0002';
  end if;

  if p_job ->> 'file_id' is not null then
    select * into v_file from public.print_files where id = (p_job ->> 'file_id')::uuid and household_id = p_household;
    if not found or v_file.status not in ('uploaded','analyzed') then
      raise exception 'File not available' using errcode = 'P0002';
    end if;
    select * into v_analysis from public.print_analysis where file_id = v_file.id order by created_at desc limit 1;
  end if;

  if p_job ->> 'manual_weight_g' is not null then
    v_estimate := round((p_job ->> 'manual_weight_g')::numeric * 1000)::bigint;
    v_method := 'manual';
    v_conf := 'none';
  elsif v_analysis.id is not null then
    if v_analysis.requires_review then
      raise exception 'MANUAL_ESTIMATE_REQUIRED: this file needs a manual weight (%)', v_analysis.warnings using errcode = 'P0001';
    end if;
    select * into v_est from private.estimate_mass(v_analysis, v_spool.diameter_mm, v_spool.density_g_cm3);
    if v_est.mass_mg is null then
      raise exception 'MANUAL_ESTIMATE_REQUIRED: no filament usage could be determined' using errcode = 'P0001';
    end if;
    v_estimate := v_est.mass_mg;
    v_method := v_est.method;
    v_conf := v_analysis.confidence;
    v_flags := v_est.flags;
  else
    raise exception 'MANUAL_ESTIMATE_REQUIRED: enter the filament weight' using errcode = 'P0001';
  end if;
  if v_estimate is null or v_estimate < 0 or v_estimate > 20000000 then
    raise exception 'Estimated weight must be between 0 and 20 kg' using errcode = '22023';
  end if;

  insert into public.print_jobs (id, household_id, printer_id, spool_id, owner_id, created_by, file_id, analysis_id,
    name, status, estimate_mg, estimate_method, estimate_confidence, estimate_flags, estimated_duration_s, notes, retrospective)
  values (v_id, p_household, v_printer, v_spool.id, v_user, v_user, v_file.id, v_analysis.id,
    left(coalesce(nullif(trim(p_job ->> 'name'), ''), v_file.original_name, 'Untitled print'), 120),
    'draft', v_estimate, v_method, v_conf, v_flags, v_analysis.estimated_duration_s,
    nullif(trim(p_job ->> 'notes'), ''), v_status = 'completed')
  returning * into v_job;

  if v_status = 'queued' then
    perform private.reserve(v_job, v_op);
    update public.print_jobs set status = 'queued', queued_at = now() where id = v_id;
  elsif v_status = 'completed' then
    v_actual := coalesce(round((p_job ->> 'actual_weight_g')::numeric * 1000)::bigint, v_estimate);
    perform private.settle(v_job, v_op, v_actual, 'consumed', 'consumption', p_job ->> 'overage_strategy');
    update public.print_jobs set status = 'completed', finished_at = now(), settled_mg = v_actual,
      settlement_method = case when p_job ->> 'actual_weight_g' is null then 'estimate'
                               else coalesce(p_job ->> 'settlement_method', 'measured') end
    where id = v_id;
  end if;

  perform private.log(p_household, 'print.created', 'print_job', v_id,
    jsonb_build_object('name', v_job.name, 'status', v_status, 'estimate_mg', v_estimate));
  return private.idem_finish(p_idempotency_key, private.job_json(v_id));
end;
$$;

create function public.queue_print_job(p_job uuid, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
begin
  v_prior := private.idem_begin(p_idempotency_key, 'queue_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);
  if v_job.status <> 'draft' then perform private.invalid_transition(v_job.status, 'queue'); end if;
  perform private.reserve(v_job, v_op);
  update public.print_jobs set status = 'queued', queued_at = now() where id = p_job;
  perform private.log(v_job.household_id, 'print.queued', 'print_job', p_job, jsonb_build_object('name', v_job.name));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

create function public.unqueue_print_job(p_job uuid, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
begin
  v_prior := private.idem_begin(p_idempotency_key, 'unqueue_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);
  if v_job.status <> 'queued' then perform private.invalid_transition(v_job.status, 'unqueue'); end if;
  perform private.release(v_job, v_op);
  update public.print_jobs set status = 'draft', queued_at = null where id = p_job;
  perform private.log(v_job.household_id, 'print.unqueued', 'print_job', p_job, jsonb_build_object('name', v_job.name));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

create function public.start_print_job(p_job uuid, p_printer uuid default null, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_printer public.printers;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'start_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);
  if v_job.status <> 'queued' then perform private.invalid_transition(v_job.status, 'start'); end if;

  select * into v_printer from public.printers
  where id = coalesce(p_printer, v_job.printer_id) and household_id = v_job.household_id and archived_at is null
  for update;
  if not found then
    raise exception 'PRINTER_REQUIRED: choose a printer for this print' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.print_jobs where printer_id = v_printer.id and status = 'printing') then
    raise exception 'PRINTER_BUSY: % is already printing', v_printer.name using errcode = 'P0001';
  end if;

  update public.print_jobs set status = 'printing', started_at = now(), printer_id = v_printer.id where id = p_job;
  if v_printer.loaded_spool_id is distinct from v_job.spool_id then
    update public.filament_spools set status = case when remaining_mg = 0 then 'empty'::public.spool_status else 'partially_used'::public.spool_status end
     where id = v_printer.loaded_spool_id and status = 'active';
    update public.printers set loaded_spool_id = v_job.spool_id where id = v_printer.id;
    update public.filament_spools set status = 'active' where id = v_job.spool_id and status not in ('archived','empty');
  end if;
  perform private.log(v_job.household_id, 'print.started', 'print_job', p_job,
    jsonb_build_object('name', v_job.name, 'printer_id', v_printer.id));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
exception
  when unique_violation then
    raise exception 'PRINTER_BUSY: the printer is already printing' using errcode = 'P0001';
end;
$$;

create function public.complete_print_job(
  p_job uuid,
  p_actual_weight_g numeric default null,
  p_settlement_method text default null,
  p_overage_strategy text default 'quota',
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_amount bigint;
  v_method text;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'complete_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);
  if v_job.status not in ('printing','queued') then perform private.invalid_transition(v_job.status, 'complete'); end if;

  if p_actual_weight_g is null then
    v_amount := v_job.estimate_mg;
    v_method := 'estimate';
  else
    v_amount := round(p_actual_weight_g * 1000)::bigint;
    v_method := coalesce(p_settlement_method, 'measured');
    if v_method not in ('measured','corrected','manual') then
      raise exception 'Unknown settlement method' using errcode = '22023';
    end if;
  end if;

  perform private.settle(v_job, v_op, v_amount, 'consumed', 'consumption', p_overage_strategy);
  update public.print_jobs set status = 'completed', finished_at = now(), settled_mg = v_amount, settlement_method = v_method,
    started_at = coalesce(started_at, now())
  where id = p_job;
  perform private.log(v_job.household_id, 'print.completed', 'print_job', p_job,
    jsonb_build_object('name', v_job.name, 'settled_mg', v_amount, 'method', v_method));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

-- p_mode: percentage (approximation from estimate) | estimated | measured
create function public.fail_print_job(
  p_job uuid,
  p_mode text,
  p_percent numeric default null,
  p_consumed_weight_g numeric default null,
  p_reason text default null,
  p_overage_strategy text default 'quota',
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_amount bigint;
  v_method text;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'fail_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);
  if v_job.status <> 'printing' then perform private.invalid_transition(v_job.status, 'fail'); end if;

  if p_mode = 'percentage' then
    if p_percent is null or p_percent < 0 or p_percent > 100 then
      raise exception 'Completion percentage must be between 0 and 100' using errcode = '22023';
    end if;
    v_amount := round(v_job.estimate_mg * p_percent / 100)::bigint;
    v_method := 'percentage';
  elsif p_mode in ('estimated','measured') then
    if p_consumed_weight_g is null or p_consumed_weight_g < 0 then
      raise exception 'Enter the consumed filament weight' using errcode = '22023';
    end if;
    v_amount := round(p_consumed_weight_g * 1000)::bigint;
    v_method := case when p_mode = 'measured' then 'measured' else 'manual' end;
  else
    raise exception 'Unknown failure settlement mode' using errcode = '22023';
  end if;

  perform private.settle(v_job, v_op, v_amount, 'waste', 'failed_waste', p_overage_strategy);
  update public.print_jobs set status = 'failed', finished_at = now(), settled_mg = v_amount, settlement_method = v_method,
    failure_percent = p_percent, failure_reason = nullif(trim(p_reason), '')
  where id = p_job;
  perform private.log(v_job.household_id, 'print.failed', 'print_job', p_job,
    jsonb_build_object('name', v_job.name, 'settled_mg', v_amount, 'method', v_method));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

create function public.cancel_print_job(
  p_job uuid,
  p_consumed_weight_g numeric default null,
  p_reason text default null,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_amount bigint;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'cancel_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_job_actor(v_job);

  if v_job.status in ('draft','queued') then
    perform private.release(v_job, v_op);
    update public.print_jobs set status = 'cancelled', finished_at = now(), failure_reason = nullif(trim(p_reason), '')
    where id = p_job;
  elsif v_job.status = 'printing' then
    if p_consumed_weight_g is null then
      raise exception 'SETTLEMENT_REQUIRED: this print already started; enter the filament it used (0 if none)' using errcode = 'P0001';
    end if;
    v_amount := round(p_consumed_weight_g * 1000)::bigint;
    perform private.settle(v_job, v_op, v_amount, 'waste', 'cancel_waste', 'quota');
    update public.print_jobs set status = 'cancelled', finished_at = now(), settled_mg = v_amount,
      settlement_method = 'manual', failure_reason = nullif(trim(p_reason), '')
    where id = p_job;
  else
    perform private.invalid_transition(v_job.status, 'cancel');
  end if;
  perform private.log(v_job.household_id, 'print.cancelled', 'print_job', p_job, jsonb_build_object('name', v_job.name));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

-- Creates a brand-new job (and reservation) from a historical one. The original is untouched.
create function public.repeat_print_job(p_job uuid, p_status text default 'queued', p_spool uuid default null, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_src public.print_jobs;
  v_payload jsonb;
  v_result jsonb;
begin
  select * into v_src from public.print_jobs where id = p_job;
  if not found then raise exception 'Print job not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_src.household_id);
  v_payload := jsonb_build_object(
    'name', v_src.name,
    'spool_id', coalesce(p_spool, v_src.spool_id),
    'printer_id', v_src.printer_id,
    'status', p_status);
  if v_src.file_id is not null and exists (select 1 from public.print_files where id = v_src.file_id and status in ('uploaded','analyzed')) then
    v_payload := v_payload || jsonb_build_object('file_id', v_src.file_id);
  end if;
  if v_src.estimate_method = 'manual' or not (v_payload ? 'file_id') then
    v_payload := v_payload || jsonb_build_object('manual_weight_g', coalesce(v_src.settled_mg, v_src.estimate_mg) / 1000.0);
  end if;
  v_result := public.create_print_job(v_src.household_id, v_payload, p_idempotency_key);
  update public.print_jobs set repeat_of = p_job where id = (v_result ->> 'id')::uuid and repeat_of is null;
  return private.job_json((v_result ->> 'id')::uuid);
end;
$$;

-- Admin: move an unfinished print (and its reservation) to another member.
create function public.reassign_print_job(p_job uuid, p_new_owner uuid, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_job public.print_jobs;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_had_reservation boolean;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'reassign_print_job');
  if v_prior is not null then return v_prior; end if;
  v_job := private.lock_job(p_job);
  perform private.require_admin(v_job.household_id);
  if v_job.status not in ('draft','queued','printing') then perform private.invalid_transition(v_job.status, 'reassign'); end if;
  if not exists (select 1 from public.household_members where household_id = v_job.household_id and user_id = p_new_owner and status = 'active') then
    raise exception 'New owner must be an active member' using errcode = '22023';
  end if;
  v_had_reservation := exists (select 1 from public.filament_reservations where print_job_id = p_job and status = 'active');
  perform private.release(v_job, v_op);
  update public.print_jobs set owner_id = p_new_owner where id = p_job returning * into v_job;
  if v_had_reservation then
    perform private.reserve(v_job, v_op);
  end if;
  perform private.log(v_job.household_id, 'print.reassigned', 'print_job', p_job, jsonb_build_object('to', p_new_owner));
  return private.idem_finish(p_idempotency_key, private.job_json(p_job));
end;
$$;

-- ---------------------------------------------------------------------------
-- Quota requests
-- ---------------------------------------------------------------------------
create function public.create_quota_request(
  p_spool uuid, p_kind text, p_amount_mg bigint, p_recipient uuid default null, p_print_job uuid default null, p_message text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.spool_household(p_spool);
  v_user uuid;
  v_id uuid;
begin
  if v_household is null then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  v_user := private.require_member(v_household);
  if p_recipient is not null and not exists (select 1 from public.household_members where household_id = v_household and user_id = p_recipient and status = 'active') then
    raise exception 'Recipient must be an active member' using errcode = '22023';
  end if;
  if p_print_job is not null and not exists (select 1 from public.print_jobs where id = p_print_job and household_id = v_household) then
    raise exception 'Print job not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.quota_requests where requester_id = v_user and status = 'pending') >= 20 then
    raise exception 'RATE_LIMITED: too many open requests' using errcode = 'P0001';
  end if;
  insert into public.quota_requests (household_id, spool_id, requester_id, recipient_id, kind, amount_mg, print_job_id, message)
  values (v_household, p_spool, v_user, p_recipient, p_kind, p_amount_mg, p_print_job, nullif(trim(p_message), ''))
  returning id into v_id;
  perform private.log(v_household, 'quota.requested', 'quota_request', v_id, jsonb_build_object('kind', p_kind, 'amount_mg', p_amount_mg));
  return v_id;
end;
$$;

-- Recipient approves a transfer request (performs the transfer as the sender), or any
-- party resolves/declines. Allocation/settlement requests are resolved by admins.
create function public.resolve_quota_request(p_request uuid, p_approve boolean, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_req public.quota_requests;
  v_user uuid := private.require_user();
  v_result jsonb := '{}';
begin
  select * into v_req from public.quota_requests where id = p_request for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_req.household_id);
  if v_req.status <> 'pending' then
    raise exception 'Request already resolved' using errcode = 'P0001';
  end if;
  if v_req.requester_id = v_user and not p_approve then
    update public.quota_requests set status = 'cancelled', resolved_by = v_user, resolved_at = now() where id = p_request;
    return jsonb_build_object('status', 'cancelled');
  end if;
  if v_req.kind = 'transfer' then
    if v_req.recipient_id <> v_user then
      raise exception 'Only the person asked can answer this request' using errcode = '42501';
    end if;
    if p_approve then
      v_result := public.transfer_quota(v_req.spool_id, v_req.requester_id, v_req.amount_mg, 'Requested transfer', p_idempotency_key);
    end if;
  elsif not private.is_admin(v_req.household_id) then
    raise exception 'Administrator permission required' using errcode = '42501';
  end if;
  update public.quota_requests set status = case when p_approve then 'approved' else 'declined' end,
    resolved_by = v_user, resolved_at = now() where id = p_request;
  return v_result || jsonb_build_object('status', case when p_approve then 'approved' else 'declined' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.print_files enable row level security;
alter table public.print_analysis enable row level security;
alter table public.print_jobs enable row level security;
alter table public.filament_reservations enable row level security;
alter table public.quota_requests enable row level security;

create policy files_select on public.print_files for select to authenticated
  using (private.is_member(household_id));
create policy analysis_select on public.print_analysis for select to authenticated
  using (private.is_member(household_id));
create policy jobs_select on public.print_jobs for select to authenticated
  using (private.is_member(household_id));
create policy jobs_update_notes on public.print_jobs for update to authenticated
  using (private.is_member(household_id) and (owner_id = auth.uid() or private.is_admin(household_id)))
  with check (private.is_member(household_id));
create policy reservations_select on public.filament_reservations for select to authenticated
  using (private.is_member(household_id));
create policy requests_select on public.quota_requests for select to authenticated
  using (private.is_member(household_id));

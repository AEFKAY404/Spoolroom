-- Spoolroom — metadata-only print records.
--
-- Spoolroom no longer stores G-code (or any model file). Files are analysed in the
-- browser; only structured metadata is submitted. This migration:
--   1. introduces print_artifacts (a file's identity + metadata, never its bytes);
--   2. converts existing print_files rows into artifacts (same ids), re-points
--      print_analysis and print_jobs, then drops print_files — no print, analysis or
--      ledger record is lost;
--   3. adds submit_print(), which strictly validates submitted metadata and lets the
--      database recalculate filament mass for the chosen spool;
--   4. removes the file-storage RPCs, the storage policy and (if empty) the bucket.
--
-- Trust model change: the database can no longer re-read the original file, so analysis
-- values are *browser-reported*. Accounting integrity (membership, eligibility, quota,
-- state machine, idempotency, ledger invariants) remains enforced server-side, and mass
-- is recomputed here from length/volume × the spool's real diameter and density.

-- ---------------------------------------------------------------------------
-- 1. Artifacts
-- ---------------------------------------------------------------------------
create table public.print_artifacts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid not null references public.profiles (id),
  file_format text not null default 'gcode' check (file_format in ('gcode', 'stl', '3mf', 'obj')),
  content_sha256 text check (content_sha256 ~ '^[0-9a-f]{64}$'),
  original_filename text not null check (char_length(original_filename) between 1 and 255),
  file_size_bytes bigint check (file_size_bytes is null or (file_size_bytes > 0 and file_size_bytes <= 4294967296)),
  -- Optional compact preview (validated PNG/JPEG/WebP, ≤ 24 KB decoded). Never SVG.
  thumbnail_mime text check (thumbnail_mime in ('image/png', 'image/jpeg', 'image/webp')),
  thumbnail_base64 text check (char_length(thumbnail_base64) <= 32768),
  -- Future web slicer: generated G-code points at its source model + exact settings.
  derived_from_artifact_id uuid references public.print_artifacts (id),
  slice_config jsonb,
  slice_config_hash text,
  created_at timestamptz not null default now(),
  check ((thumbnail_mime is null) = (thumbnail_base64 is null))
);
create unique index print_artifacts_hash_uq on public.print_artifacts (household_id, content_sha256) where content_sha256 is not null;
create index print_artifacts_household_idx on public.print_artifacts (household_id, created_at desc);

-- 2. Convert existing file rows (keep ids so foreign keys map 1:1).
insert into public.print_artifacts (id, household_id, created_by, file_format, content_sha256, original_filename, file_size_bytes, slice_config, slice_config_hash, created_at)
select f.id, f.household_id, f.uploaded_by, f.kind::text,
       case when row_number() over (partition by f.household_id, f.sha256 order by f.created_at) = 1 then f.sha256 end,
       f.original_name, f.size_bytes, f.slice_config, f.slice_config_hash, f.created_at
from public.print_files f;
update public.print_artifacts a set derived_from_artifact_id = f.derived_from_file_id
from public.print_files f where f.id = a.id and f.derived_from_file_id is not null;

alter table public.print_analysis add column artifact_id uuid references public.print_artifacts (id) on delete cascade;
update public.print_analysis set artifact_id = file_id;
alter table public.print_analysis drop column file_id;
alter table public.print_analysis
  add column analysis_origin text not null default 'browser' check (analysis_origin in ('browser', 'server')),
  add column printer_profile text check (char_length(printer_profile) <= 120),
  add column infill_pattern text check (char_length(infill_pattern) <= 40),
  add column adhesion text check (char_length(adhesion) <= 40);
update public.print_analysis set analysis_origin = 'server'; -- produced by the former server re-analysis
create index print_analysis_artifact_idx on public.print_analysis (artifact_id, created_at desc);

alter table public.print_jobs add column artifact_id uuid references public.print_artifacts (id);
update public.print_jobs set artifact_id = file_id;
alter table public.print_jobs drop column file_id;
alter table public.print_jobs
  add column description text check (char_length(description) <= 1000),
  add column source_url text check (char_length(source_url) <= 2048),
  add column source_platform text check (char_length(source_platform) <= 40),
  add column estimate_origin text not null default 'manual'
    check (estimate_origin in ('browser_analysis', 'server_analysis', 'manual'));
update public.print_jobs j set estimate_origin = case
  when j.estimate_method = 'manual' then 'manual'
  when j.analysis_id is not null then 'server_analysis'
  else 'manual' end;
create index print_jobs_artifact_idx on public.print_jobs (artifact_id) where artifact_id is not null;

-- Historical analysis snapshots are immutable (deletes only cascade with the household).
create function private.analysis_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'print_analysis rows are immutable snapshots' using errcode = '42501';
end;
$$;
create trigger print_analysis_no_update before update on public.print_analysis
  for each row execute function private.analysis_immutable();

-- 4. Remove file storage.
drop function if exists public.register_print_file(uuid, text, bigint);
drop function if exists public.delete_print_file(uuid);
drop function if exists public.maintenance_collect_garbage(int, int);
drop function if exists public.estimate_for_spool(uuid, uuid);
drop policy if exists "print files readable by household members" on storage.objects;
drop table public.print_files;
do $$
begin
  -- Only removes the bucket if it holds nothing (objects must be deleted through the Storage API).
  if not exists (select 1 from storage.objects where bucket_id = 'print-files') then
    delete from storage.buckets where id = 'print-files';
  end if;
exception when others then
  raise notice 'print-files bucket left in place: %', sqlerrm;
end $$;

create or replace function private.limits()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'max_analyzed_file_bytes', 4294967296  -- sanity bound on the reported size; files never leave the device
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Validation helpers
-- ---------------------------------------------------------------------------
create function private.meta_fail(p_message text)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'INVALID_METADATA: %', p_message using errcode = 'P0001';
end;
$$;

-- Rejects keys outside the allow-list (so unknown units or fields can't slip in).
create function private.meta_keys(p jsonb, p_allowed text[], p_where text)
returns void language plpgsql set search_path = '' as $$
declare
  v text;
begin
  if p is null then return; end if;
  if jsonb_typeof(p) <> 'object' then perform private.meta_fail(p_where || ' must be an object'); end if;
  for v in select jsonb_object_keys(p) loop
    if not (v = any (p_allowed)) then
      perform private.meta_fail(format('unknown field %s.%s', p_where, v));
    end if;
  end loop;
end;
$$;

create function private.meta_num(p jsonb, p_key text, p_min numeric, p_max numeric)
returns numeric language plpgsql set search_path = '' as $$
declare
  v numeric;
begin
  if p is null or not (p ? p_key) or jsonb_typeof(p -> p_key) = 'null' then return null; end if;
  if jsonb_typeof(p -> p_key) <> 'number' then perform private.meta_fail(p_key || ' must be a number'); end if;
  v := (p ->> p_key)::numeric;
  if v < p_min or v > p_max then perform private.meta_fail(format('%s must be between %s and %s', p_key, p_min, p_max)); end if;
  return v;
end;
$$;

-- Plain text: control characters removed, trimmed, length-limited.
create function private.meta_text(p jsonb, p_key text, p_max int)
returns text language plpgsql set search_path = '' as $$
declare
  v text;
begin
  if p is null or not (p ? p_key) or jsonb_typeof(p -> p_key) = 'null' then return null; end if;
  if jsonb_typeof(p -> p_key) <> 'string' then perform private.meta_fail(p_key || ' must be text'); end if;
  v := nullif(trim(regexp_replace(p ->> p_key, '[\x00-\x1F\x7F]', '', 'g')), '');
  if char_length(v) > p_max then perform private.meta_fail(format('%s is longer than %s characters', p_key, p_max)); end if;
  return v;
end;
$$;

create function private.meta_enum(p jsonb, p_key text, p_allowed text[])
returns text language plpgsql set search_path = '' as $$
declare
  v text := private.meta_text(p, p_key, 40);
begin
  if v is not null and not (v = any (p_allowed)) then perform private.meta_fail(format('%s has an unsupported value', p_key)); end if;
  return v;
end;
$$;

-- Validates an optional model page URL (http/https, no credentials) and names its platform.
create function private.source_platform(p_url text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v_host text := lower(substring(p_url from '^[A-Za-z][A-Za-z0-9+.-]*://([^/?#:]+)'));
begin
  if v_host is null then return null; end if;
  v_host := regexp_replace(v_host, '^www\.', '');
  return case
    when v_host = 'printables.com' or v_host like '%.printables.com' then 'printables'
    when v_host = 'thingiverse.com' or v_host like '%.thingiverse.com' then 'thingiverse'
    when v_host = 'makerworld.com' or v_host like '%.makerworld.com' or v_host = 'makerworld.com.cn' then 'makerworld'
    when v_host = 'thangs.com' or v_host like '%.thangs.com' then 'thangs'
    when v_host = 'cults3d.com' or v_host like '%.cults3d.com' then 'cults3d'
    when v_host = 'myminifactory.com' or v_host like '%.myminifactory.com' then 'myminifactory'
    when v_host = 'thingiverse.com' then 'thingiverse'
    when v_host = 'grabcad.com' or v_host like '%.grabcad.com' then 'grabcad'
    when v_host = 'github.com' then 'github'
    else 'other'
  end;
end;
$$;

create function private.clean_source_url(p_url text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := nullif(trim(p_url), '');
begin
  if v is null then return null; end if;
  if char_length(v) > 2048 then perform private.meta_fail('source URL is too long'); end if;
  if v !~* '^https?://[^\s/?#@]+(:[0-9]{1,5})?([/?#][^\s]*)?$' then
    perform private.meta_fail('source URL must be a web address starting with http:// or https://');
  end if;
  return v;
end;
$$;

-- Builds a validated analysis row from browser-submitted JSON (units are in the key names).
create function private.analysis_from_json(p jsonb, p_household uuid, p_artifact uuid)
returns public.print_analysis
language plpgsql set search_path = '' as $$
declare
  a public.print_analysis;
  d jsonb := p -> 'dimensions_mm';
  w jsonb;
  v_mass numeric;
begin
  perform private.meta_keys(p, array[
    'parser_version','method','confidence','slicer_name','slicer_version','printer_profile',
    'filament_length_mm','length_source','filament_volume_mm3','extrusion_length_mm','reported_mass_g',
    'reported_diameter_mm','reported_density_g_cm3','estimated_duration_s','material','layer_height_mm',
    'layer_count','nozzle_temp_c','bed_temp_c','nozzle_diameter_mm','infill_percent','infill_pattern',
    'supports','adhesion','dimensions_mm','tool_count','requires_review','warnings'], 'analysis');
  a.id := gen_random_uuid();
  a.household_id := p_household;
  a.artifact_id := p_artifact;
  a.analysis_origin := 'browser';
  a.parser_version := private.meta_text(p, 'parser_version', 40);
  if a.parser_version is null or a.parser_version !~ '^spoolroom-gcode/[0-9]+\.[0-9]+\.[0-9]+$' then
    perform private.meta_fail('parser_version is missing or unknown');
  end if;
  a.method := coalesce(private.meta_enum(p, 'method', array['metadata_mass','metadata_length','metadata_volume','extrusion','none']), 'none');
  a.confidence := coalesce(private.meta_enum(p, 'confidence', array['high','medium','low','none']), 'none');
  a.slicer_name := private.meta_text(p, 'slicer_name', 80);
  a.slicer_version := private.meta_text(p, 'slicer_version', 40);
  a.printer_profile := private.meta_text(p, 'printer_profile', 120);
  a.filament_length_mm := round(private.meta_num(p, 'filament_length_mm', 0, 10000000), 3);
  a.length_source := private.meta_enum(p, 'length_source', array['metadata','extrusion']);
  a.filament_volume_mm3 := round(private.meta_num(p, 'filament_volume_mm3', 0, 100000000), 3);
  a.extrusion_length_mm := round(private.meta_num(p, 'extrusion_length_mm', 0, 10000000), 3);
  v_mass := private.meta_num(p, 'reported_mass_g', 0, 20000);
  a.reported_mass_mg := case when v_mass is null then null else round(v_mass * 1000)::bigint end;
  a.reported_diameter_mm := private.meta_num(p, 'reported_diameter_mm', 1, 3.5);
  a.reported_density_g_cm3 := private.meta_num(p, 'reported_density_g_cm3', 0.5, 3);
  a.estimated_duration_s := private.meta_num(p, 'estimated_duration_s', 0, 2592000)::int;
  a.material := private.meta_text(p, 'material', 40);
  a.layer_height_mm := private.meta_num(p, 'layer_height_mm', 0.01, 2);
  a.layer_count := private.meta_num(p, 'layer_count', 1, 100000)::int;
  a.nozzle_temp_c := private.meta_num(p, 'nozzle_temp_c', 0, 500);
  a.bed_temp_c := private.meta_num(p, 'bed_temp_c', 0, 200);
  a.nozzle_diameter_mm := private.meta_num(p, 'nozzle_diameter_mm', 0.1, 2);
  a.infill_percent := private.meta_num(p, 'infill_percent', 0, 100);
  a.infill_pattern := private.meta_text(p, 'infill_pattern', 40);
  a.supports := private.meta_text(p, 'supports', 80);
  a.adhesion := private.meta_text(p, 'adhesion', 40);
  a.tool_count := coalesce(private.meta_num(p, 'tool_count', 1, 64), 1)::int;
  if p ? 'requires_review' and jsonb_typeof(p -> 'requires_review') <> 'boolean' then perform private.meta_fail('requires_review must be true or false'); end if;
  a.requires_review := coalesce((p ->> 'requires_review')::boolean, false) or a.tool_count > 1 or a.method = 'none';

  if d is not null and jsonb_typeof(d) <> 'null' then
    perform private.meta_keys(d, array['x','y','z','source'], 'dimensions_mm');
    a.dimensions_mm := jsonb_build_object(
      'x', private.meta_num(d, 'x', 0, 2000), 'y', private.meta_num(d, 'y', 0, 2000), 'z', private.meta_num(d, 'z', 0, 2000),
      'source', coalesce(private.meta_enum(d, 'source', array['metadata','toolpath']), 'toolpath'));
  end if;

  a.warnings := '[]';
  if p ? 'warnings' then
    if jsonb_typeof(p -> 'warnings') <> 'array' or jsonb_array_length(p -> 'warnings') > 50 then perform private.meta_fail('warnings must be a list of at most 50 items'); end if;
    for w in select jsonb_array_elements(p -> 'warnings') loop
      perform private.meta_keys(w, array['code','severity','message'], 'warnings[]');
      a.warnings := a.warnings || jsonb_build_array(jsonb_build_object(
        'code', private.meta_text(w, 'code', 40),
        'severity', coalesce(private.meta_enum(w, 'severity', array['info','warning','error']), 'info'),
        'message', private.meta_text(w, 'message', 300)));
    end loop;
  end if;
  a.metadata := '{}';

  -- The claimed method must be backed by the data it needs.
  if a.method = 'metadata_mass' and a.reported_mass_mg is null then perform private.meta_fail('method metadata_mass needs reported_mass_g'); end if;
  if a.method = 'metadata_length' and (a.filament_length_mm is null or a.length_source is distinct from 'metadata') then perform private.meta_fail('method metadata_length needs a slicer filament length'); end if;
  if a.method = 'metadata_volume' and a.filament_volume_mm3 is null then perform private.meta_fail('method metadata_volume needs filament_volume_mm3'); end if;
  if a.method = 'extrusion' and a.filament_length_mm is null and a.filament_volume_mm3 is null then perform private.meta_fail('method extrusion needs a length or volume'); end if;
  a.created_at := now();
  return a;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_print_job: analysis_id / artifact metadata instead of stored files
-- ---------------------------------------------------------------------------
create or replace function public.create_print_job(p_household uuid, p_job jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_id uuid := gen_random_uuid();
  v_artifact public.print_artifacts;
  v_analysis public.print_analysis;
  v_spool public.filament_spools;
  v_est record;
  v_estimate bigint;
  v_method text;
  v_origin text;
  v_conf text := 'none';
  v_flags jsonb := '[]';
  v_status text := coalesce(p_job ->> 'status', 'draft');
  v_job public.print_jobs;
  v_actual bigint;
  v_printer uuid := (p_job ->> 'printer_id')::uuid;
  v_source text := private.clean_source_url(p_job ->> 'source_url');
  v_repeat uuid := (p_job ->> 'repeat_of')::uuid;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'create_print_job');
  if v_prior is not null then return v_prior; end if;
  if v_status not in ('draft','queued','completed') then
    raise exception 'New prints start as draft, queued or completed' using errcode = '22023';
  end if;
  if p_job ? 'file_id' then
    raise exception 'Print files are no longer stored; submit analysis metadata instead' using errcode = '22023';
  end if;

  v_spool := private.lock_spool((p_job ->> 'spool_id')::uuid);
  if v_spool.household_id <> p_household then
    raise exception 'Spool not found' using errcode = 'P0002';
  end if;
  if v_printer is not null and not exists (select 1 from public.printers where id = v_printer and household_id = p_household) then
    raise exception 'Printer not found' using errcode = 'P0002';
  end if;
  if v_repeat is not null and not exists (select 1 from public.print_jobs where id = v_repeat and household_id = p_household) then
    raise exception 'Print job not found' using errcode = 'P0002';
  end if;

  if p_job ->> 'analysis_id' is not null then
    select * into v_analysis from public.print_analysis where id = (p_job ->> 'analysis_id')::uuid and household_id = p_household;
    if not found then raise exception 'Analysis not found' using errcode = 'P0002'; end if;
  end if;
  if coalesce(p_job ->> 'artifact_id', v_analysis.artifact_id::text) is not null then
    select * into v_artifact from public.print_artifacts
     where id = coalesce((p_job ->> 'artifact_id')::uuid, v_analysis.artifact_id) and household_id = p_household;
    if not found then raise exception 'Print details not found' using errcode = 'P0002'; end if;
  end if;

  if p_job ->> 'manual_weight_g' is not null then
    v_estimate := round((p_job ->> 'manual_weight_g')::numeric * 1000)::bigint;
    v_method := 'manual';
    v_origin := 'manual';
    v_conf := 'none';
  elsif v_analysis.id is not null then
    if v_analysis.requires_review then
      raise exception 'MANUAL_ESTIMATE_REQUIRED: this file needs a manual weight' using errcode = 'P0001';
    end if;
    -- Mass is (re)calculated here from the submitted length/volume and the spool's real
    -- diameter and density; a slicer-reported mass is only used if consistent with them.
    select * into v_est from private.estimate_mass(v_analysis, v_spool.diameter_mm, v_spool.density_g_cm3);
    if v_est.mass_mg is null then
      raise exception 'MANUAL_ESTIMATE_REQUIRED: no filament usage could be determined' using errcode = 'P0001';
    end if;
    v_estimate := v_est.mass_mg;
    v_method := v_est.method;
    v_origin := case when v_analysis.analysis_origin = 'server' then 'server_analysis' else 'browser_analysis' end;
    v_conf := v_analysis.confidence;
    v_flags := v_est.flags;
  else
    raise exception 'MANUAL_ESTIMATE_REQUIRED: enter the filament weight' using errcode = 'P0001';
  end if;
  if v_estimate is null or v_estimate < 0 or v_estimate > 20000000 then
    raise exception 'Estimated weight must be between 0 and 20 kg' using errcode = '22023';
  end if;

  insert into public.print_jobs (id, household_id, printer_id, spool_id, owner_id, created_by, artifact_id, analysis_id,
    name, description, source_url, source_platform, status, estimate_mg, estimate_method, estimate_origin,
    estimate_confidence, estimate_flags, estimated_duration_s, notes, retrospective, repeat_of)
  values (v_id, p_household, v_printer, v_spool.id, v_user, v_user, v_artifact.id, v_analysis.id,
    left(coalesce(nullif(trim(regexp_replace(p_job ->> 'name', '[\x00-\x1F\x7F]', '', 'g')), ''),
                  regexp_replace(v_artifact.original_filename, '\.(gcode|gco|gc|bgcode)$', '', 'i'), 'Untitled print'), 120),
    left(nullif(trim(p_job ->> 'description'), ''), 1000),
    v_source, private.source_platform(v_source),
    'draft', v_estimate, v_method, v_origin, v_conf, v_flags, v_analysis.estimated_duration_s,
    left(nullif(trim(p_job ->> 'notes'), ''), 1000), v_status = 'completed', v_repeat)
  returning * into v_job;

  if v_status = 'queued' then
    perform private.reserve(v_job, v_op);
    update public.print_jobs set status = 'queued', queued_at = now() where id = v_id;
  elsif v_status = 'completed' then
    v_actual := coalesce(round((p_job ->> 'actual_weight_g')::numeric * 1000)::bigint, v_estimate);
    if v_actual < 0 or v_actual > 20000000 then
      raise exception 'Actual weight must be between 0 and 20 kg' using errcode = '22023';
    end if;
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

-- ---------------------------------------------------------------------------
-- submit_print: the metadata-only entry point used by the browser
--   { artifact: { sha256, original_filename, size_bytes, format, thumbnail?: { mime, base64 } },
--     analysis: { …see analysis_from_json… },
--     job:      { name, description?, source_url?, notes?, spool_id, printer_id?, status,
--                 manual_weight_g?, actual_weight_g?, settlement_method?, overage_strategy?, repeat_of? } }
-- ---------------------------------------------------------------------------
create function public.submit_print(p_household uuid, p_submission jsonb, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_prior jsonb;
  v_art jsonb := p_submission -> 'artifact';
  v_job jsonb := coalesce(p_submission -> 'job', '{}');
  v_an jsonb := p_submission -> 'analysis';
  v_thumb jsonb;
  v_sha text;
  v_artifact_id uuid;
  v_analysis public.print_analysis;
  v_existing uuid;
  v_thumb_mime text;
  v_thumb_b64 text;
  v_bytes bytea;
  v_result jsonb;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'submit_print');
  if v_prior is not null then return v_prior; end if;
  perform private.meta_keys(p_submission, array['artifact','analysis','job'], 'submission');
  perform private.meta_keys(v_job, array['name','description','source_url','notes','spool_id','printer_id','status',
    'manual_weight_g','actual_weight_g','settlement_method','overage_strategy','repeat_of'], 'job');
  if v_an is not null and v_art is null then perform private.meta_fail('analysis needs the file identity'); end if;
  if (v_job ? 'manual_weight_g') and jsonb_typeof(v_job -> 'manual_weight_g') <> 'null' then
    perform private.meta_num(v_job, 'manual_weight_g', 0, 20000);
  end if;
  if (v_job ? 'actual_weight_g') and jsonb_typeof(v_job -> 'actual_weight_g') <> 'null' then
    perform private.meta_num(v_job, 'actual_weight_g', 0, 20000);
  end if;

  if v_art is not null then
    perform private.meta_keys(v_art, array['sha256','original_filename','size_bytes','format','thumbnail'], 'artifact');
    v_sha := lower(private.meta_text(v_art, 'sha256', 64));
    if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then perform private.meta_fail('sha256 must be 64 hexadecimal characters'); end if;
    if coalesce(private.meta_enum(v_art, 'format', array['gcode']), 'gcode') <> 'gcode' then perform private.meta_fail('only G-code can be analysed today'); end if;

    v_thumb := v_art -> 'thumbnail';
    if v_thumb is not null and jsonb_typeof(v_thumb) <> 'null' then
      perform private.meta_keys(v_thumb, array['mime','base64'], 'thumbnail');
      v_thumb_mime := private.meta_enum(v_thumb, 'mime', array['image/png','image/jpeg','image/webp']);
      v_thumb_b64 := private.meta_text(v_thumb, 'base64', 32768);
      begin
        v_bytes := decode(v_thumb_b64, 'base64');
      exception when others then
        perform private.meta_fail('thumbnail is not valid base64');
      end;
      if octet_length(v_bytes) > 24576
         or not ((v_thumb_mime = 'image/png' and substring(v_bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea)
              or (v_thumb_mime = 'image/jpeg' and substring(v_bytes from 1 for 3) = '\xffd8ff'::bytea)
              or (v_thumb_mime = 'image/webp' and substring(v_bytes from 1 for 4) = '\x52494646'::bytea and substring(v_bytes from 9 for 4) = '\x57454250'::bytea)) then
        perform private.meta_fail('thumbnail must be a PNG, JPEG or WebP image under 24 KB');
      end if;
    end if;

    select id into v_existing from public.print_artifacts where household_id = p_household and content_sha256 = v_sha;
    if v_existing is null then
      insert into public.print_artifacts (household_id, created_by, file_format, content_sha256, original_filename, file_size_bytes, thumbnail_mime, thumbnail_base64)
      values (p_household, v_user, 'gcode', v_sha,
              coalesce(private.meta_text(v_art, 'original_filename', 255), 'print.gcode'),
              private.meta_num(v_art, 'size_bytes', 1, (private.limits() ->> 'max_analyzed_file_bytes')::numeric)::bigint,
              v_thumb_mime, v_thumb_b64)
      on conflict (household_id, content_sha256) where content_sha256 is not null do nothing
      returning id into v_artifact_id;
      if v_artifact_id is null then
        select id into v_artifact_id from public.print_artifacts where household_id = p_household and content_sha256 = v_sha;
      end if;
    else
      v_artifact_id := v_existing;
      update public.print_artifacts set thumbnail_mime = v_thumb_mime, thumbnail_base64 = v_thumb_b64
       where id = v_existing and thumbnail_base64 is null and v_thumb_b64 is not null;
    end if;
  end if;

  if v_an is not null then
    v_analysis := private.analysis_from_json(v_an, p_household, v_artifact_id);
    -- Same file + same parser version ⇒ same analysis: reuse the immutable snapshot.
    select id into v_existing from public.print_analysis
     where artifact_id = v_artifact_id and parser_version = v_analysis.parser_version and analysis_origin = 'browser'
     order by created_at limit 1;
    if v_existing is null then
      insert into public.print_analysis select v_analysis.*;
    else
      v_analysis.id := v_existing;
    end if;
  end if;

  v_result := public.create_print_job(p_household,
    v_job || jsonb_strip_nulls(jsonb_build_object('analysis_id', v_analysis.id, 'artifact_id', v_artifact_id)), null);
  return private.idem_finish(p_idempotency_key, v_result || jsonb_build_object('artifact_id', v_artifact_id, 'analysis_id', v_analysis.id));
end;
$$;

-- Repeat with previous settings: same recorded metadata, new job + reservation.
create or replace function public.repeat_print_job(p_job uuid, p_status text default 'queued', p_spool uuid default null, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_src public.print_jobs;
  v_payload jsonb;
  v_analysis public.print_analysis;
begin
  select * into v_src from public.print_jobs where id = p_job;
  if not found then raise exception 'Print job not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_src.household_id);
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'name', v_src.name,
    'description', v_src.description,
    'source_url', v_src.source_url,
    'spool_id', coalesce(p_spool, v_src.spool_id),
    'printer_id', v_src.printer_id,
    'status', p_status,
    'artifact_id', v_src.artifact_id,
    'repeat_of', v_src.id));
  select * into v_analysis from public.print_analysis where id = v_src.analysis_id;
  if v_src.estimate_method <> 'manual' and v_analysis.id is not null and not v_analysis.requires_review then
    -- Recalculated for the chosen spool's diameter and density.
    v_payload := v_payload || jsonb_build_object('analysis_id', v_analysis.id);
  else
    v_payload := v_payload || jsonb_build_object('manual_weight_g', coalesce(v_src.settled_mg, v_src.estimate_mg) / 1000.0);
  end if;
  return public.create_print_job(v_src.household_id, v_payload, p_idempotency_key);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS and privileges
-- ---------------------------------------------------------------------------
alter table public.print_artifacts enable row level security;
create policy artifacts_select on public.print_artifacts for select to authenticated
  using (private.is_member(household_id));

revoke all on public.print_artifacts from anon, authenticated;
grant select on public.print_artifacts to authenticated;
revoke insert, update, delete on public.print_analysis from service_role;
revoke update (name, notes) on public.print_jobs from authenticated;
grant update (name, notes, description) on public.print_jobs to authenticated;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid), private.is_admin(uuid), private.shares_household(uuid),
  private.spool_household(uuid), private.storage_household(text), private.avatar_owner(text) to authenticated;
revoke execute on function public.submit_print(uuid, jsonb, text), public.create_print_job(uuid, jsonb, text),
  public.repeat_print_job(uuid, text, uuid, text) from public, anon;
grant execute on function public.submit_print(uuid, jsonb, text), public.create_print_job(uuid, jsonb, text),
  public.repeat_print_job(uuid, text, uuid, text) to authenticated;

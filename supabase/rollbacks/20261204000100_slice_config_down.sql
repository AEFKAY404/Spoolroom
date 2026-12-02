-- Restores submit_print() from 20261202000100_metadata_only.sql (stored slice_config values are kept).
create or replace function public.submit_print(p_household uuid, p_submission jsonb, p_idempotency_key text default null)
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

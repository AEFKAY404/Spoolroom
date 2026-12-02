-- Spoolroom — settlement requests become actionable.
-- A member whose print used more than they have left can ask an administrator to
-- settle it. For kind = 'settlement', amount_mg is the *total* filament the print
-- used. Approving finishes the print with that measured amount; anything beyond the
-- owner's reservation and quota comes from the shared pool, then proportionally from
-- everyone (the 'household' strategy), all recorded in the ledger.

create or replace function public.resolve_quota_request(p_request uuid, p_approve boolean, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_req public.quota_requests;
  v_user uuid := private.require_user();
  v_result jsonb := '{}';
  v_job public.print_jobs;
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
  elsif v_req.kind = 'settlement' and p_approve then
    select * into v_job from public.print_jobs where id = v_req.print_job_id;
    if not found or v_job.status not in ('queued', 'printing') then
      raise exception 'INVALID_TRANSITION: that print is no longer waiting to be settled' using errcode = 'P0001';
    end if;
    v_result := public.complete_print_job(v_req.print_job_id, v_req.amount_mg / 1000.0, 'measured', 'household', p_idempotency_key);
  end if;
  update public.quota_requests set status = case when p_approve then 'approved' else 'declined' end,
    resolved_by = v_user, resolved_at = now() where id = p_request;
  return v_result || jsonb_build_object('status', case when p_approve then 'approved' else 'declined' end);
end;
$$;

revoke execute on function public.resolve_quota_request(uuid, boolean, text) from public, anon;
grant execute on function public.resolve_quota_request(uuid, boolean, text) to authenticated;

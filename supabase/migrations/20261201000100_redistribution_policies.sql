-- Spoolroom — redistribution policies (Phase 1 hardening)
--
-- Equal-allocation spools can now be redistributed under one of two policies:
--   reset               (Policy A) every eligible member gets an equal share of the
--                       unspent, unreserved filament. Voluntary transfers are levelled.
--   preserve_transfers  (Policy B) the equal share is computed on the underlying pool
--                       and each member's *outstanding* voluntary transfer credit is
--                       added on top, so gifts survive membership changes.
--
-- Outstanding transfer credit is bookkeeping, not money: it never moves filament by
-- itself and the ledger is never rewritten. It is tracked per (giver, receiver) pair:
--   * a transfer adds to the pair (netting against any reverse-direction credit);
--   * when a member prints, fails a print or absorbs a loss, their positive net
--     credit is consumed first ("received filament is used first");
--   * if a receiver leaves or is excluded, their unspent gift returns to the pool
--     with the rest of their quota, so the pair is extinguished;
--   * if a giver leaves, the receiver keeps the gift;
--   * a reset redistribution or an explicit administrator allocation clears credits.
-- Effective credit at redistribution time:
--   receiver: least(available, greatest(0, net − reserved))  (reservations use gifts first)
--   giver:    net (negative)
-- Plan: D = pool − holdback; base = apportion(D − Σ effective); target = base + effective.
-- If any target would be negative the plan is infeasible: automatic redistribution is
-- skipped and an administrator review is created. Administrators may then reset, or
-- apply "best effort", which scales every credit by the largest λ ∈ [0,1] that keeps
-- all balances non-negative.

alter table public.spool_allocation_policies
  add column redistribution_policy text not null default 'reset'
  check (redistribution_policy in ('reset', 'preserve_transfers'));

alter table public.allocation_reviews drop constraint allocation_reviews_reason_check;
alter table public.allocation_reviews add constraint allocation_reviews_reason_check
  check (reason in ('member_joined','member_left','eligibility_changed','inventory_changed','transfers_conflict'));
alter table public.allocation_reviews add column details jsonb not null default '{}';

create table public.spool_transfer_credits (
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  giver_id uuid not null references public.profiles (id),
  receiver_id uuid not null references public.profiles (id),
  -- Zero is transient: rows reaching zero are deleted in the same statement sequence.
  outstanding_mg bigint not null check (outstanding_mg >= 0),
  updated_at timestamptz not null default now(),
  primary key (spool_id, giver_id, receiver_id),
  check (giver_id <> receiver_id)
);
alter table public.spool_transfer_credits enable row level security;
create policy transfer_credits_select on public.spool_transfer_credits for select to authenticated
  using (private.is_member(private.spool_household(spool_id)));

-- ---------------------------------------------------------------------------
-- Credit bookkeeping
-- ---------------------------------------------------------------------------
create function private.add_credit(p_spool uuid, p_giver uuid, p_receiver uuid, p_amount bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_reverse bigint;
  v_net bigint;
  v_rest bigint;
begin
  select outstanding_mg into v_reverse from public.spool_transfer_credits
   where spool_id = p_spool and giver_id = p_receiver and receiver_id = p_giver for update;
  v_net := least(p_amount, coalesce(v_reverse, 0));
  if v_net > 0 then
    update public.spool_transfer_credits set outstanding_mg = outstanding_mg - v_net, updated_at = now()
     where spool_id = p_spool and giver_id = p_receiver and receiver_id = p_giver;
    delete from public.spool_transfer_credits
     where spool_id = p_spool and giver_id = p_receiver and receiver_id = p_giver and outstanding_mg = 0;
  end if;
  v_rest := p_amount - v_net;
  if v_rest > 0 then
    insert into public.spool_transfer_credits (spool_id, giver_id, receiver_id, outstanding_mg)
    values (p_spool, p_giver, p_receiver, v_rest)
    on conflict (spool_id, giver_id, receiver_id)
    do update set outstanding_mg = public.spool_transfer_credits.outstanding_mg + excluded.outstanding_mg, updated_at = now();
  end if;
end;
$$;

-- Reduces a member's positive net credit by up to p_amount (they spent received filament).
create function private.consume_credit(p_spool uuid, p_user uuid, p_amount bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_in bigint;
  v_out bigint;
  v_take bigint;
  v_givers uuid[];
  v_amounts bigint[];
  v_parts bigint[];
  i int;
begin
  select coalesce(sum(outstanding_mg), 0) into v_in from public.spool_transfer_credits where spool_id = p_spool and receiver_id = p_user;
  if v_in = 0 then return; end if;
  select coalesce(sum(outstanding_mg), 0) into v_out from public.spool_transfer_credits where spool_id = p_spool and giver_id = p_user;
  v_take := least(p_amount, greatest(v_in - v_out, 0));
  if v_take <= 0 then return; end if;
  select array_agg(giver_id order by giver_id), array_agg(outstanding_mg order by giver_id)
    into v_givers, v_amounts
  from public.spool_transfer_credits where spool_id = p_spool and receiver_id = p_user;
  v_parts := private.apportion(v_take, v_amounts);
  for i in 1..array_length(v_givers, 1) loop
    update public.spool_transfer_credits set outstanding_mg = outstanding_mg - v_parts[i], updated_at = now()
     where spool_id = p_spool and giver_id = v_givers[i] and receiver_id = p_user;
  end loop;
  delete from public.spool_transfer_credits where spool_id = p_spool and receiver_id = p_user and outstanding_mg <= 0;
end;
$$;

create function private.ledger_consume_credit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.from_user is not null
     and new.from_account in ('available', 'reserved')
     and new.to_account in ('consumed', 'waste', 'loss')
     and exists (select 1 from public.spool_transfer_credits where spool_id = new.spool_id and receiver_id = new.from_user) then
    perform private.consume_credit(new.spool_id, new.from_user, new.amount_mg);
  end if;
  return new;
end;
$$;
create trigger filament_ledger_consume_credit after insert on public.filament_ledger
  for each row execute function private.ledger_consume_credit();

-- Net credit per eligible member. Pairs whose receiver is no longer eligible are ignored.
create function private.member_credits(p_spool uuid)
returns table (user_id uuid, net_mg bigint, effective_mg bigint)
language sql stable security definer set search_path = '' as $$
  with elig as (select e.user_id from private.eligible_members(p_spool) e),
  live as (
    select c.* from public.spool_transfer_credits c
    where c.spool_id = p_spool and c.receiver_id in (select user_id from elig)
  ),
  nets as (
    select e.user_id,
      coalesce((select sum(outstanding_mg) from live where receiver_id = e.user_id), 0)
      - coalesce((select sum(outstanding_mg) from live where giver_id = e.user_id), 0) as net
    from elig e
  )
  select n.user_id, n.net::bigint,
    case when n.net < 0 then n.net
         else least(private.balance(p_spool, 'available', n.user_id),
                    greatest(0, n.net - private.balance(p_spool, 'reserved', n.user_id)))
    end::bigint
  from nets n;
$$;

-- ---------------------------------------------------------------------------
-- Planning with a redistribution policy
-- ---------------------------------------------------------------------------
-- p_policy: reset | preserve | preserve_best_effort (only meaningful for equal mode).
-- Rows may contain negative targets for an infeasible strict preserve plan; callers
-- must check before applying. scale = fraction of transfer credit preserved.
create function private.plan_allocation_p(
  p_spool uuid,
  p_mode public.allocation_mode,
  p_targets jsonb,
  p_holdback bigint,
  p_policy text
) returns table (user_id uuid, eligible boolean, current_mg bigint, target_mg bigint, credit_mg bigint, preserved_mg bigint, scale numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pool bigint := private.allocation_pool(p_spool);
  v_d bigint;
  v_users uuid[];
  v_eff bigint[];
  v_net bigint[];
  v_s numeric := 0;
  v_n int;
  v_lambda numeric := 1;
  v_scaled bigint[];
  v_base bigint[];
  v_min bigint;
  v_e bigint;
  v_nt bigint;
  i int;
  guard int := 0;
begin
  if p_mode <> 'equal' or coalesce(p_policy, 'reset') = 'reset' then
    return query select p.user_id, p.eligible, p.current_mg, p.target_mg, null::bigint, null::bigint, null::numeric
      from private.plan_allocation(p_spool, p_mode, p_targets, p_holdback) p;
    return;
  end if;
  if p_policy not in ('preserve', 'preserve_best_effort') then
    raise exception 'Unknown redistribution policy %', p_policy using errcode = '22023';
  end if;

  select coalesce(array_agg(e.user_id order by e.ord), '{}') into v_users from private.eligible_members(p_spool) e;
  v_n := coalesce(array_length(v_users, 1), 0);
  v_d := greatest(v_pool - coalesce(p_holdback, 0), 0);
  for i in 1..v_n loop
    v_e := null;
    v_nt := null;
    select c.effective_mg, c.net_mg into v_e, v_nt from private.member_credits(p_spool) c where c.user_id = v_users[i];
    v_eff[i] := coalesce(v_e, 0);
    v_net[i] := coalesce(v_nt, 0);
    v_s := v_s + v_eff[i];
  end loop;

  if p_policy = 'preserve_best_effort' and v_n > 0 then
    -- Largest λ keeping D − λS ≥ 0 and every D/n + λ(eᵢ − S/n) ≥ 0.
    if v_s > 0 then v_lambda := least(v_lambda, v_d::numeric / v_s); end if;
    for i in 1..v_n loop
      if v_s - v_n * v_eff[i] > 0 then
        v_lambda := least(v_lambda, v_d::numeric / (v_s - v_n * v_eff[i]));
      end if;
    end loop;
    v_lambda := greatest(v_lambda, 0);
  end if;

  loop
    v_s := 0;
    for i in 1..v_n loop
      v_scaled[i] := trunc(v_eff[i] * v_lambda)::bigint;
      v_s := v_s + v_scaled[i];
    end loop;
    if v_n = 0 then exit; end if;
    v_base := private.apportion(greatest(v_d - v_s::bigint, 0), array_fill(1::bigint, array[v_n]));
    if v_d - v_s < 0 then
      -- Credits exceed the pool: express as a deficit on the base share.
      for i in 1..v_n loop v_base[i] := 0; end loop;
      v_base[1] := (v_d - v_s)::bigint;
    end if;
    v_min := 0;
    for i in 1..v_n loop v_min := least(v_min, v_base[i] + v_scaled[i]); end loop;
    exit when v_min >= 0 or p_policy = 'preserve' or guard > 50;
    v_lambda := v_lambda * 0.999;
    guard := guard + 1;
  end loop;

  return query
    with t as (
      select u.uid, (coalesce(v_base[u.idx], 0) + coalesce(v_scaled[u.idx], 0))::bigint as tgt,
             v_net[u.idx] as net, v_scaled[u.idx] as kept
      from unnest(v_users) with ordinality as u(uid, idx)
    ),
    holders as (
      select b.member_key as uid, b.balance_mg from public.spool_balances b
      where b.spool_id = p_spool and b.account = 'available' and b.balance_mg <> 0
    )
    select coalesce(t.uid, h.uid), t.uid is not null, coalesce(h.balance_mg, 0)::bigint, coalesce(t.tgt, 0)::bigint,
           t.net, t.kept, v_lambda
    from t full join holders h on h.uid = t.uid;
end;
$$;

create function private.apply_plan_p(
  p_spool uuid, p_op uuid, p_type public.ledger_entry_type,
  p_mode public.allocation_mode, p_targets jsonb, p_holdback bigint, p_policy text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_users uuid[];
  v_current bigint[];
  v_target bigint[];
  v_scale numeric;
  v_min bigint;
  i int;
begin
  select coalesce(array_agg(p.user_id order by p.user_id), '{}'),
         coalesce(array_agg(p.current_mg order by p.user_id), '{}'),
         coalesce(array_agg(p.target_mg order by p.user_id), '{}'),
         max(p.scale), min(p.target_mg)
    into v_users, v_current, v_target, v_scale, v_min
  from private.plan_allocation_p(p_spool, p_mode, p_targets, p_holdback, p_policy) p;
  if v_min < 0 then
    raise exception 'TRANSFER_PRESERVATION_INFEASIBLE: preserving every transfer would leave a member below zero'
      using errcode = 'P0001';
  end if;
  for i in 1..coalesce(array_length(v_users, 1), 0) loop
    if v_target[i] < v_current[i] then
      perform private.post(p_op, p_spool, p_type, 'available', v_users[i], 'unallocated', null, v_current[i] - v_target[i]);
    end if;
  end loop;
  for i in 1..coalesce(array_length(v_users, 1), 0) loop
    if v_target[i] > v_current[i] then
      perform private.post(p_op, p_spool, p_type, 'unallocated', null, 'available', v_users[i], v_target[i] - v_current[i]);
    end if;
  end loop;

  if p_mode <> 'equal' or coalesce(p_policy, 'reset') = 'reset' then
    delete from public.spool_transfer_credits where spool_id = p_spool;
  else
    delete from public.spool_transfer_credits c
     where c.spool_id = p_spool
       and not exists (select 1 from private.eligible_members(p_spool) e where e.user_id = c.receiver_id);
    if v_scale is not null and v_scale < 1 then
      update public.spool_transfer_credits set outstanding_mg = trunc(outstanding_mg * v_scale)::bigint, updated_at = now()
       where spool_id = p_spool;
      delete from public.spool_transfer_credits where spool_id = p_spool and outstanding_mg <= 0;
    end if;
  end if;
end;
$$;

-- Old entry point kept for existing callers (spool creation): always a reset.
create or replace function private.apply_plan(
  p_spool uuid, p_op uuid, p_type public.ledger_entry_type,
  p_mode public.allocation_mode, p_targets jsonb, p_holdback bigint
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.apply_plan_p(p_spool, p_op, p_type, p_mode, p_targets, p_holdback, 'reset');
end;
$$;

-- Explains why strict preservation fails: members whose outstanding gifts exceed the new share.
create function private.preservation_conflicts(p_spool uuid, p_holdback bigint)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', p.user_id,
      'display_name', pr.display_name,
      'credit_mg', p.credit_mg,
      'target_mg', p.target_mg,
      'share_mg', p.target_mg - p.preserved_mg) order by pr.display_name), '[]')
  from private.plan_allocation_p(p_spool, 'equal', null, p_holdback, 'preserve') p
  left join public.profiles pr on pr.id = p.user_id
  where p.target_mg < 0;
$$;

create or replace function private.rebalance_after_change(
  p_spool uuid, p_op uuid, p_type public.ledger_entry_type, p_reason text, p_subject uuid
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_policy public.spool_allocation_policies;
  v_spool public.filament_spools;
begin
  v_spool := private.lock_spool(p_spool);
  if v_spool.status = 'archived' then
    return;
  end if;
  select * into v_policy from public.spool_allocation_policies where spool_id = p_spool;
  if v_policy.mode <> 'equal' then
    insert into public.allocation_reviews (household_id, spool_id, reason, subject_user_id)
    values (v_spool.household_id, p_spool, p_reason, p_subject);
    return;
  end if;
  if v_policy.redistribution_policy = 'reset' then
    perform private.apply_plan_p(p_spool, p_op, p_type, 'equal', null, v_policy.holdback_mg, 'reset');
    return;
  end if;
  begin
    perform private.apply_plan_p(p_spool, p_op, p_type, 'equal', null, v_policy.holdback_mg, 'preserve');
  exception when others then
    if sqlerrm not like 'TRANSFER_PRESERVATION_INFEASIBLE%' then
      raise;
    end if;
    insert into public.allocation_reviews (household_id, spool_id, reason, subject_user_id, details)
    values (v_spool.household_id, p_spool, 'transfers_conflict', p_subject,
            jsonb_build_object('trigger', p_reason, 'conflicts', private.preservation_conflicts(p_spool, v_policy.holdback_mg)));
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public API (signatures change: drop and recreate)
-- ---------------------------------------------------------------------------
drop function public.preview_allocation(uuid, public.allocation_mode, jsonb, bigint);
drop function public.apply_allocation(uuid, public.allocation_mode, jsonb, bigint, bigint, text);

-- p_policy: null → the spool's configured policy; 'reset' | 'preserve' | 'preserve_best_effort'.
create function public.preview_allocation(
  p_spool uuid, p_mode public.allocation_mode, p_targets jsonb default null, p_holdback_mg bigint default 0, p_policy text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_configured text;
  v_policy text;
  v_rows jsonb;
  v_pool bigint;
  v_assigned bigint;
  v_min bigint;
  v_scale numeric;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_spool.household_id);
  select redistribution_policy into v_configured from public.spool_allocation_policies where spool_id = p_spool;
  v_policy := coalesce(p_policy, case when v_configured = 'preserve_transfers' then 'preserve' else 'reset' end);
  v_pool := private.allocation_pool(p_spool);

  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', p.user_id,
      'display_name', pr.display_name,
      'eligible', p.eligible,
      'current_mg', p.current_mg,
      'proposed_mg', p.target_mg,
      'difference_mg', p.target_mg - p.current_mg,
      'consumed_mg', private.balance(p_spool, 'consumed', p.user_id),
      'reserved_mg', private.balance(p_spool, 'reserved', p.user_id),
      'transfer_credit_mg', p.credit_mg,
      'preserved_credit_mg', p.preserved_mg
    ) order by pr.display_name), '[]'),
    coalesce(sum(p.target_mg), 0), min(p.target_mg), max(p.scale)
    into v_rows, v_assigned, v_min, v_scale
  from private.plan_allocation_p(p_spool, p_mode, p_targets, coalesce(p_holdback_mg, 0), v_policy) p
  left join public.profiles pr on pr.id = p.user_id;

  return jsonb_build_object(
    'spool_id', p_spool,
    'ledger_version', v_spool.ledger_version,
    'mode', p_mode,
    'policy', v_policy,
    'configured_policy', v_configured,
    'feasible', coalesce(v_min, 0) >= 0,
    'preserved_fraction', v_scale,
    'conflicts', case when coalesce(v_min, 0) < 0 then private.preservation_conflicts(p_spool, coalesce(p_holdback_mg, 0)) else '[]'::jsonb end,
    'remaining_mg', v_spool.remaining_mg,
    'pool_mg', v_pool,
    'reserved_mg', (select coalesce(sum(balance_mg), 0) from public.spool_balances where spool_id = p_spool and account = 'reserved'),
    'unallocated_before_mg', private.balance(p_spool, 'unallocated'),
    'unallocated_after_mg', v_pool - v_assigned,
    'members', v_rows);
end;
$$;

create function public.apply_allocation(
  p_spool uuid,
  p_mode public.allocation_mode,
  p_targets jsonb,
  p_holdback_mg bigint,
  p_expected_version bigint,
  p_idempotency_key text default null,
  p_policy text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_user uuid;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_configured text;
  v_policy text;
  v_result jsonb;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  v_user := private.require_admin(v_spool.household_id);
  v_prior := private.idem_begin(p_idempotency_key, 'apply_allocation');
  if v_prior is not null then return v_prior; end if;

  v_spool := private.lock_spool(p_spool);
  if p_expected_version is not null and v_spool.ledger_version <> p_expected_version then
    raise exception 'STALE_PREVIEW: balances changed since the preview; review again' using errcode = 'P0001';
  end if;
  select redistribution_policy into v_configured from public.spool_allocation_policies where spool_id = p_spool;
  v_policy := coalesce(p_policy, case when v_configured = 'preserve_transfers' then 'preserve' else 'reset' end);

  perform private.apply_plan_p(p_spool, v_op, 'allocation_change', p_mode, p_targets, coalesce(p_holdback_mg, 0), v_policy);

  update public.spool_allocation_policies
     set mode = p_mode, holdback_mg = coalesce(p_holdback_mg, 0), version = version + 1,
         updated_by = v_user, updated_at = now()
   where spool_id = p_spool;
  delete from public.spool_allocation_targets where spool_id = p_spool;
  if p_mode <> 'equal' then
    insert into public.spool_allocation_targets (spool_id, user_id, target_mg, basis_points)
    select p_spool, key::uuid,
           case when p_mode = 'custom' then value::text::bigint end,
           case when p_mode = 'percentage' then value::text::int end
    from jsonb_each(coalesce(p_targets, '{}'));
  end if;
  update public.allocation_reviews set status = 'applied', resolved_by = v_user, resolved_at = now()
   where spool_id = p_spool and status = 'pending';

  perform private.log(v_spool.household_id, 'allocation.changed', 'spool', p_spool,
    jsonb_build_object('mode', p_mode, 'policy', v_policy, 'operation_id', v_op));
  v_result := jsonb_build_object('spool_id', p_spool, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

create function public.set_redistribution_policy(p_spool uuid, p_policy text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.spool_household(p_spool);
begin
  if v_household is null then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  perform private.require_admin(v_household);
  if p_policy not in ('reset', 'preserve_transfers') then
    raise exception 'Unknown redistribution policy' using errcode = '22023';
  end if;
  update public.spool_allocation_policies set redistribution_policy = p_policy, updated_by = auth.uid(), updated_at = now()
   where spool_id = p_spool;
  perform private.log(v_household, 'allocation.policy_changed', 'spool', p_spool, jsonb_build_object('policy', p_policy));
end;
$$;

-- Records transfer credit alongside the existing transfer.
create or replace function public.transfer_quota(p_spool uuid, p_to uuid, p_amount_mg bigint, p_note text default null, p_idempotency_key text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_from uuid;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_id uuid := gen_random_uuid();
  v_available bigint;
  v_result jsonb;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  v_from := private.require_member(v_spool.household_id);
  v_prior := private.idem_begin(p_idempotency_key, 'transfer_quota');
  if v_prior is not null then return v_prior; end if;

  if p_amount_mg is null or p_amount_mg <= 0 then
    raise exception 'Transfer amount must be positive' using errcode = '22023';
  end if;
  if p_to = v_from then
    raise exception 'Cannot transfer to yourself' using errcode = '22023';
  end if;
  perform private.lock_spool(p_spool);
  if not exists (select 1 from private.eligible_members(p_spool) e where e.user_id = v_from) then
    raise exception 'NOT_ELIGIBLE: you are not part of this spool' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.eligible_members(p_spool) e where e.user_id = p_to) then
    raise exception 'Recipient is not eligible for this spool' using errcode = '22023';
  end if;
  v_available := private.balance(p_spool, 'available', v_from);
  if p_amount_mg > v_available then
    raise exception 'INSUFFICIENT_QUOTA: you have % mg available', v_available using errcode = 'P0001';
  end if;

  insert into public.quota_transfers (id, household_id, spool_id, from_user, to_user, amount_mg, note, operation_id)
  values (v_id, v_spool.household_id, p_spool, v_from, p_to, p_amount_mg, nullif(trim(p_note), ''), v_op);
  perform private.post(v_op, p_spool, 'quota_transfer', 'available', v_from, 'available', p_to, p_amount_mg, null, v_id, p_note);
  perform private.add_credit(p_spool, v_from, p_to, p_amount_mg);
  perform private.log(v_spool.household_id, 'quota.transferred', 'spool', p_spool,
    jsonb_build_object('from', v_from, 'to', p_to, 'amount_mg', p_amount_mg));
  v_result := jsonb_build_object('transfer_id', v_id, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

revoke all on public.spool_transfer_credits from anon, authenticated;
grant select on public.spool_transfer_credits to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid), private.is_admin(uuid), private.shares_household(uuid),
  private.spool_household(uuid), private.storage_household(text) to authenticated;
revoke execute on function public.preview_allocation(uuid, public.allocation_mode, jsonb, bigint, text),
  public.apply_allocation(uuid, public.allocation_mode, jsonb, bigint, bigint, text, text),
  public.set_redistribution_policy(uuid, text) from public, anon;
grant execute on function public.preview_allocation(uuid, public.allocation_mode, jsonb, bigint, text),
  public.apply_allocation(uuid, public.allocation_mode, jsonb, bigint, bigint, text, text),
  public.set_redistribution_policy(uuid, text) to authenticated;

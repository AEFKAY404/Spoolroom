-- Spoolroom — household allocation preferences for newly added spools.
-- Defaults only apply when a spool is created; changing them never alters existing
-- spools. Grams-based defaults are deliberately not offered because spool sizes vary;
-- percentages scale with whatever is bought.

create table public.household_allocation_defaults (
  household_id uuid primary key references public.households (id) on delete cascade,
  allocation_mode public.allocation_mode not null default 'equal' check (allocation_mode in ('equal', 'percentage')),
  redistribution_policy text not null default 'reset' check (redistribution_policy in ('reset', 'preserve_transfers')),
  excluded_user_ids uuid[] not null default '{}',
  percentages jsonb not null default '{}' check (jsonb_typeof(percentages) = 'object'),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.household_allocation_defaults enable row level security;
create policy allocation_defaults_select on public.household_allocation_defaults for select to authenticated
  using (private.is_member(household_id));

create function public.set_household_allocation_defaults(
  p_household uuid,
  p_mode public.allocation_mode,
  p_policy text,
  p_excluded_user_ids uuid[],
  p_percentages jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_admin(p_household);
  v_key text;
  v_sum bigint := 0;
begin
  if p_mode not in ('equal', 'percentage') then
    raise exception 'Household defaults support equal or percentage splits' using errcode = '22023';
  end if;
  if p_policy not in ('reset', 'preserve_transfers') then
    raise exception 'Unknown redistribution policy' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_excluded_user_ids, '{}')) x(id)
             where not exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = x.id)) then
    raise exception 'Excluded users must be household members' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(coalesce(p_percentages, '{}')) loop
    if not exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = v_key::uuid) then
      raise exception 'Percentages may only name household members' using errcode = '22023';
    end if;
    if jsonb_typeof(p_percentages -> v_key) <> 'number' or (p_percentages ->> v_key)::numeric < 0
       or (p_percentages ->> v_key)::numeric <> trunc((p_percentages ->> v_key)::numeric) then
      raise exception 'Percentages are whole basis points' using errcode = '22023';
    end if;
    v_sum := v_sum + (p_percentages ->> v_key)::bigint;
  end loop;
  if v_sum > 10000 then
    raise exception 'PERCENTAGES_EXCEED_100: total is % basis points', v_sum using errcode = 'P0001';
  end if;
  insert into public.household_allocation_defaults (household_id, allocation_mode, redistribution_policy, excluded_user_ids, percentages, updated_by)
  values (p_household, p_mode, p_policy, coalesce(p_excluded_user_ids, '{}'), coalesce(p_percentages, '{}'), v_user)
  on conflict (household_id) do update set
    allocation_mode = excluded.allocation_mode,
    redistribution_policy = excluded.redistribution_policy,
    excluded_user_ids = excluded.excluded_user_ids,
    percentages = excluded.percentages,
    updated_by = excluded.updated_by,
    updated_at = now();
  perform private.log(p_household, 'household.allocation_defaults_changed', 'household', p_household,
    jsonb_build_object('mode', p_mode, 'policy', p_policy));
end;
$$;

-- Merges household defaults into a create_spool payload. Former members are dropped;
-- percentages are limited to members who will actually share the spool.
create function private.apply_household_defaults(p_household uuid, p_spool jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_def public.household_allocation_defaults;
  v_excluded jsonb;
  v_targets jsonb;
begin
  select * into v_def from public.household_allocation_defaults where household_id = p_household;
  if not found then
    return p_spool;
  end if;
  select coalesce(jsonb_agg(x.id), '[]') into v_excluded
  from unnest(v_def.excluded_user_ids) x(id)
  where exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = x.id and m.status = 'active');
  select coalesce(jsonb_object_agg(key, value), '{}') into v_targets
  from jsonb_each(v_def.percentages)
  where exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = key::uuid and m.status = 'active')
    and not (to_jsonb(key) <@ v_excluded);
  return p_spool
    || jsonb_build_object('allocation_mode', v_def.allocation_mode, 'redistribution_policy', v_def.redistribution_policy)
    || case when p_spool ? 'excluded_user_ids' then '{}'::jsonb else jsonb_build_object('excluded_user_ids', v_excluded) end
    || case when v_def.allocation_mode = 'percentage' then jsonb_build_object('allocation_targets', v_targets) else '{}'::jsonb end;
end;
$$;

create or replace function public.create_spool(p_household uuid, p_spool jsonb, p_idempotency_key text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_prior jsonb;
  v_id uuid := gen_random_uuid();
  v_op uuid := gen_random_uuid();
  v_material public.filament_materials;
  v_net bigint;
  v_remaining bigint;
  v_mode public.allocation_mode := coalesce((p_spool ->> 'allocation_mode')::public.allocation_mode, 'equal');
  v_targets jsonb := p_spool -> 'allocation_targets';
  v_excluded uuid;
  v_result jsonb;
  v_from_defaults boolean;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'create_spool');
  if v_prior is not null then return v_prior; end if;

  -- Household defaults fill in anything the caller didn't choose explicitly.
  v_from_defaults := not (p_spool ? 'allocation_mode') and coalesce((p_spool ->> 'use_household_defaults')::boolean, true);
  if v_from_defaults then
    p_spool := private.apply_household_defaults(p_household, p_spool);
    v_mode := coalesce((p_spool ->> 'allocation_mode')::public.allocation_mode, 'equal');
    v_targets := p_spool -> 'allocation_targets';
  end if;

  if v_mode <> 'equal' and not v_from_defaults and not private.is_admin(p_household) then
    raise exception 'Only administrators can create spools with custom allocations' using errcode = '42501';
  end if;
  if (p_spool ? 'excluded_user_ids') and jsonb_array_length(p_spool -> 'excluded_user_ids') > 0
     and not v_from_defaults and not private.is_admin(p_household) then
    raise exception 'Only administrators can exclude members from a spool' using errcode = '42501';
  end if;

  if p_spool ? 'material_id' then
    select * into v_material from public.filament_materials
    where id = (p_spool ->> 'material_id')::uuid and (household_id = p_household or household_id is null);
    if not found then
      raise exception 'Unknown material' using errcode = '22023';
    end if;
  end if;

  v_net := round((p_spool ->> 'net_weight_g')::numeric * 1000)::bigint;
  v_remaining := coalesce(round((p_spool ->> 'remaining_weight_g')::numeric * 1000)::bigint, v_net);
  if v_net is null or v_net <= 0 then
    raise exception 'Net filament weight must be positive' using errcode = '22023';
  end if;
  if v_remaining < 0 or v_remaining > v_net then
    raise exception 'Remaining weight must be between 0 and the net weight' using errcode = '22023';
  end if;

  insert into public.filament_spools (
    id, household_id, name, brand, material_id, material_name, color_name, color_hex,
    diameter_mm, density_g_cm3, initial_net_mg, empty_spool_mg, purchase_date, purchase_price_cents,
    purchased_by, storage_location, notes, status, created_by)
  values (
    v_id, p_household,
    trim(p_spool ->> 'name'),
    nullif(trim(p_spool ->> 'brand'), ''),
    v_material.id,
    coalesce(nullif(trim(p_spool ->> 'material_name'), ''), v_material.name, 'PLA'),
    nullif(trim(p_spool ->> 'color_name'), ''),
    coalesce(p_spool ->> 'color_hex', '#FF5A1F'),
    coalesce((p_spool ->> 'diameter_mm')::numeric, 1.75),
    coalesce((p_spool ->> 'density_g_cm3')::numeric, v_material.density_g_cm3, 1.24),
    v_net,
    case when p_spool ? 'empty_spool_weight_g' and p_spool ->> 'empty_spool_weight_g' is not null
         then round((p_spool ->> 'empty_spool_weight_g')::numeric * 1000)::bigint end,
    (p_spool ->> 'purchase_date')::date,
    (p_spool ->> 'purchase_price_cents')::bigint,
    coalesce((p_spool ->> 'purchased_by')::uuid, v_user),
    nullif(trim(p_spool ->> 'storage_location'), ''),
    nullif(trim(p_spool ->> 'notes'), ''),
    case when v_remaining < v_net then 'partially_used'::public.spool_status
         else coalesce((p_spool ->> 'status')::public.spool_status, 'new') end,
    v_user);

  if (p_spool ->> 'purchased_by') is not null and not exists (
      select 1 from public.household_members where household_id = p_household and user_id = (p_spool ->> 'purchased_by')::uuid) then
    raise exception 'Purchaser must be a household member' using errcode = '22023';
  end if;

  insert into public.spool_allocation_policies (spool_id, mode, holdback_mg, redistribution_policy, updated_by)
  values (v_id, v_mode, greatest(coalesce(round((p_spool ->> 'holdback_g')::numeric * 1000)::bigint, 0), 0),
          coalesce(p_spool ->> 'redistribution_policy', 'reset'), v_user);

  for v_excluded in select (jsonb_array_elements_text(coalesce(p_spool -> 'excluded_user_ids', '[]')))::uuid loop
    if not exists (select 1 from public.household_members where household_id = p_household and user_id = v_excluded and status = 'active') then
      raise exception 'Excluded user is not a member' using errcode = '22023';
    end if;
    insert into public.spool_member_exclusions (spool_id, user_id, created_by) values (v_id, v_excluded, v_user)
    on conflict do nothing;
  end loop;

  perform private.lock_spool(v_id);
  perform private.post(v_op, v_id, 'initial_inventory', 'supply', null, 'unallocated', null, v_remaining, null, null, 'Initial inventory');
  perform private.apply_plan(v_id, v_op, 'initial_allocation', v_mode, v_targets,
                             (select holdback_mg from public.spool_allocation_policies where spool_id = v_id));
  if v_mode <> 'equal' then
    insert into public.spool_allocation_targets (spool_id, user_id, target_mg, basis_points)
    select v_id, key::uuid,
           case when v_mode = 'custom' then value::text::bigint end,
           case when v_mode = 'percentage' then value::text::int end
    from jsonb_each(coalesce(v_targets, '{}'));
  end if;

  perform private.log(p_household, 'spool.created', 'spool', v_id,
    jsonb_build_object('name', trim(p_spool ->> 'name'), 'remaining_mg', v_remaining));
  v_result := jsonb_build_object('spool_id', v_id, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

revoke all on public.household_allocation_defaults from anon, authenticated;
grant select on public.household_allocation_defaults to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid), private.is_admin(uuid), private.shares_household(uuid),
  private.spool_household(uuid), private.storage_household(text) to authenticated;
revoke execute on function public.set_household_allocation_defaults(uuid, public.allocation_mode, text, uuid[], jsonb),
  public.create_spool(uuid, jsonb, text) from public, anon;
grant execute on function public.set_household_allocation_defaults(uuid, public.allocation_mode, text, uuid[], jsonb),
  public.create_spool(uuid, jsonb, text) to authenticated;

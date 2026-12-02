-- Spoolroom — household lifecycle: creation, invitations, joining, leaving, removal,
-- roles and ownership. Membership changes drive quota redistribution.

create function public.create_household(p_name text, p_printer_name text default null, p_printer_model text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_user();
  v_id uuid;
begin
  if not exists (select 1 from public.profiles where id = v_user) then
    raise exception 'Profile missing' using errcode = 'P0002';
  end if;
  if (select count(*) from public.households where owner_id = v_user) >= 10 then
    raise exception 'RATE_LIMITED: household limit reached' using errcode = 'P0001';
  end if;
  insert into public.households (name, owner_id) values (trim(p_name), v_user) returning id into v_id;
  insert into public.household_members (household_id, user_id, role) values (v_id, v_user, 'admin');
  -- Editable per-household copies of the default material densities.
  insert into public.filament_materials (household_id, name, base_type, density_g_cm3)
  select v_id, name, base_type, density_g_cm3 from public.filament_materials where household_id is null;
  if nullif(trim(p_printer_name), '') is not null then
    insert into public.printers (household_id, name, model) values (v_id, trim(p_printer_name), nullif(trim(p_printer_model), ''));
  end if;
  perform private.log(v_id, 'household.created', 'household', v_id, jsonb_build_object('name', trim(p_name)));
  return v_id;
end;
$$;

-- Returns the plaintext token exactly once; only its SHA-256 hash is stored.
create function public.create_invitation(
  p_household uuid,
  p_role public.member_role default 'member',
  p_excluded_spool_ids uuid[] default '{}',
  p_max_uses int default 1,
  p_expires_in_hours int default 168
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_admin(p_household);
  v_token text := private.random_token();
  v_id uuid;
  v_expires timestamptz := now() + make_interval(hours => least(greatest(coalesce(p_expires_in_hours, 168), 1), 720));
begin
  if exists (select 1 from unnest(coalesce(p_excluded_spool_ids, '{}')) s(id)
             where not exists (select 1 from public.filament_spools f where f.id = s.id and f.household_id = p_household)) then
    raise exception 'Excluded spool not found' using errcode = '22023';
  end if;
  if (select count(*) from public.household_invitations where household_id = p_household and created_at > now() - interval '1 day') >= 50 then
    raise exception 'RATE_LIMITED: too many invitations today' using errcode = 'P0001';
  end if;
  insert into public.household_invitations (household_id, token_hash, created_by, role, excluded_spool_ids, max_uses, expires_at)
  values (p_household, private.hash_token(v_token), v_user, coalesce(p_role, 'member'), coalesce(p_excluded_spool_ids, '{}'),
          coalesce(p_max_uses, 1), v_expires)
  returning id into v_id;
  perform private.log(p_household, 'invitation.created', 'invitation', v_id, '{}');
  return jsonb_build_object('invitation_id', v_id, 'token', v_token, 'expires_at', v_expires);
end;
$$;

create function public.revoke_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.household_invitations where id = p_invitation;
  if not found then raise exception 'Invitation not found' using errcode = 'P0002'; end if;
  perform private.require_admin(v_household);
  update public.household_invitations set revoked_at = now() where id = p_invitation and revoked_at is null;
end;
$$;

create function public.get_invitation(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_inv public.household_invitations;
begin
  perform private.require_user();
  select * into v_inv from public.household_invitations where token_hash = private.hash_token(p_token);
  if not found then
    return jsonb_build_object('valid', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object(
    'valid', v_inv.revoked_at is null and v_inv.expires_at > now() and v_inv.use_count < v_inv.max_uses,
    'reason', case when v_inv.revoked_at is not null then 'revoked'
                   when v_inv.expires_at <= now() then 'expired'
                   when v_inv.use_count >= v_inv.max_uses then 'used' end,
    'household_id', v_inv.household_id,
    'household_name', (select name from public.households where id = v_inv.household_id),
    'invited_by', (select display_name from public.profiles where id = v_inv.created_by),
    'member_count', (select count(*) from public.household_members where household_id = v_inv.household_id and status = 'active'),
    'already_member', exists (select 1 from public.household_members where household_id = v_inv.household_id
                                and user_id = auth.uid() and status = 'active'));
end;
$$;

-- Rebalances every live spool in a household after a membership change.
create function private.rebalance_household(p_household uuid, p_op uuid, p_reason text, p_subject uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_spool uuid;
begin
  for v_spool in select id from public.filament_spools
                 where household_id = p_household and status <> 'archived' order by id loop
    perform private.rebalance_after_change(v_spool, p_op, 'redistribution', p_reason, p_subject);
  end loop;
end;
$$;

create function public.accept_invitation(p_token text, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_user();
  v_prior jsonb;
  v_inv public.household_invitations;
  v_op uuid := gen_random_uuid();
  v_existing public.household_members;
  v_spool uuid;
  v_result jsonb;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'accept_invitation');
  if v_prior is not null then return v_prior; end if;

  select * into v_inv from public.household_invitations where token_hash = private.hash_token(p_token) for update;
  if not found then
    raise exception 'INVITATION_INVALID: this invitation link is not valid' using errcode = 'P0001';
  end if;
  perform 1 from public.households where id = v_inv.household_id for update;

  select * into v_existing from public.household_members where household_id = v_inv.household_id and user_id = v_user;
  if found and v_existing.status = 'active' then
    return private.idem_finish(p_idempotency_key, jsonb_build_object('household_id', v_inv.household_id, 'already_member', true));
  end if;
  if v_inv.revoked_at is not null or v_inv.expires_at <= now() or v_inv.use_count >= v_inv.max_uses then
    raise exception 'INVITATION_INVALID: this invitation has expired or was already used' using errcode = 'P0001';
  end if;

  if found then
    update public.household_members
       set status = 'active', role = v_inv.role, joined_at = now(), left_at = null, removed_by = null
     where household_id = v_inv.household_id and user_id = v_user;
  else
    insert into public.household_members (household_id, user_id, role) values (v_inv.household_id, v_user, v_inv.role);
  end if;
  update public.household_invitations set use_count = use_count + 1 where id = v_inv.id;

  foreach v_spool in array v_inv.excluded_spool_ids loop
    insert into public.spool_member_exclusions (spool_id, user_id, created_by)
    select v_spool, v_user, v_inv.created_by
    where exists (select 1 from public.filament_spools where id = v_spool and household_id = v_inv.household_id)
    on conflict do nothing;
  end loop;

  perform private.rebalance_household(v_inv.household_id, v_op, 'member_joined', v_user);
  perform private.log(v_inv.household_id, 'member.joined', 'member', v_user, jsonb_build_object('operation_id', v_op));
  v_result := jsonb_build_object('household_id', v_inv.household_id, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

-- Shared departure path for leaving and removal.
create function private.depart_member(p_household uuid, p_user uuid, p_status public.member_status)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_household public.households;
  v_member public.household_members;
  v_op uuid := gen_random_uuid();
  v_job public.print_jobs;
  v_spool uuid;
begin
  select * into v_household from public.households where id = p_household for update;
  select * into v_member from public.household_members where household_id = p_household and user_id = p_user for update;
  if not found or v_member.status <> 'active' then
    raise exception 'Not an active member' using errcode = 'P0002';
  end if;
  if v_household.owner_id = p_user then
    raise exception 'OWNER_MUST_TRANSFER: transfer household ownership before leaving' using errcode = 'P0001';
  end if;
  if v_member.role = 'admin' and (select count(*) from public.household_members
       where household_id = p_household and status = 'active' and role = 'admin') <= 1 then
    raise exception 'LAST_ADMIN: promote another administrator first' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.print_jobs where household_id = p_household and owner_id = p_user and status = 'printing') then
    raise exception 'ACTIVE_PRINT: settle or reassign the member''s active print first' using errcode = 'P0001';
  end if;

  -- Cancel unstarted prints; their reservations return to the member, then to the pool.
  for v_job in select * from public.print_jobs
               where household_id = p_household and owner_id = p_user and status in ('draft','queued') order by id loop
    v_job := private.lock_job(v_job.id);
    perform private.release(v_job, v_op);
    update public.print_jobs set status = 'cancelled', finished_at = now(),
      failure_reason = 'Cancelled: owner left the household' where id = v_job.id;
  end loop;

  for v_spool in select id from public.filament_spools where household_id = p_household order by id loop
    perform private.lock_spool(v_spool);
    perform private.sweep_available(v_spool, p_user, v_op, 'member_departure');
  end loop;

  update public.household_members
     set status = p_status, left_at = now(), removed_by = case when p_status = 'removed' then auth.uid() end
   where household_id = p_household and user_id = p_user;
  delete from public.spool_allocation_targets t using public.filament_spools s
   where t.spool_id = s.id and s.household_id = p_household and t.user_id = p_user;
  delete from public.spool_member_exclusions x using public.filament_spools s
   where x.spool_id = s.id and s.household_id = p_household and x.user_id = p_user;
  update public.quota_requests set status = 'cancelled', resolved_at = now()
   where household_id = p_household and status = 'pending' and (requester_id = p_user or recipient_id = p_user);

  perform private.rebalance_household(p_household, v_op, 'member_left', p_user);
  return v_op;
end;
$$;

create function public.remove_member(p_household uuid, p_user uuid, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin(p_household);
  v_prior jsonb;
  v_op uuid;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'remove_member');
  if v_prior is not null then return v_prior; end if;
  if p_user = v_admin then
    raise exception 'Use "leave household" to remove yourself' using errcode = '22023';
  end if;
  v_op := private.depart_member(p_household, p_user, 'removed');
  perform private.log(p_household, 'member.removed', 'member', p_user, jsonb_build_object('operation_id', v_op));
  return private.idem_finish(p_idempotency_key, jsonb_build_object('operation_id', v_op));
end;
$$;

create function public.leave_household(p_household uuid, p_idempotency_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_prior jsonb;
  v_op uuid;
begin
  v_prior := private.idem_begin(p_idempotency_key, 'leave_household');
  if v_prior is not null then return v_prior; end if;
  v_op := private.depart_member(p_household, v_user, 'left');
  perform private.log(p_household, 'member.left', 'member', v_user, jsonb_build_object('operation_id', v_op));
  return private.idem_finish(p_idempotency_key, jsonb_build_object('operation_id', v_op));
end;
$$;

create function public.set_member_role(p_household uuid, p_user uuid, p_role public.member_role)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_household public.households;
begin
  perform private.require_admin(p_household);
  select * into v_household from public.households where id = p_household for update;
  if not exists (select 1 from public.household_members where household_id = p_household and user_id = p_user and status = 'active') then
    raise exception 'Not an active member' using errcode = 'P0002';
  end if;
  if p_role = 'member' then
    if v_household.owner_id = p_user then
      raise exception 'OWNER_MUST_TRANSFER: the owner is always an administrator' using errcode = 'P0001';
    end if;
    if (select count(*) from public.household_members where household_id = p_household and status = 'active'
          and role = 'admin' and user_id <> p_user) = 0 then
      raise exception 'LAST_ADMIN: a household needs at least one administrator' using errcode = 'P0001';
    end if;
  end if;
  update public.household_members set role = p_role where household_id = p_household and user_id = p_user;
  perform private.log(p_household, 'member.role_changed', 'member', p_user, jsonb_build_object('role', p_role));
end;
$$;

create function public.transfer_ownership(p_household uuid, p_new_owner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_household public.households;
begin
  select * into v_household from public.households where id = p_household for update;
  if v_household.owner_id <> v_user then
    raise exception 'Only the owner can transfer ownership' using errcode = '42501';
  end if;
  if not exists (select 1 from public.household_members where household_id = p_household and user_id = p_new_owner and status = 'active') then
    raise exception 'New owner must be an active member' using errcode = '22023';
  end if;
  update public.household_members set role = 'admin' where household_id = p_household and user_id = p_new_owner;
  update public.households set owner_id = p_new_owner where id = p_household;
  perform private.log(p_household, 'household.ownership_transferred', 'member', p_new_owner, '{}');
end;
$$;

-- ---------------------------------------------------------------------------
-- Expenses (money only — never touches filament quota)
-- ---------------------------------------------------------------------------
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  description text not null check (char_length(description) between 1 and 120),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents < 100000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  paid_by uuid not null references public.profiles (id),
  spool_id uuid references public.filament_spools (id) on delete set null,
  purchased_on date not null default current_date,
  split_mode text not null check (split_mode in ('equal','custom')),
  notes text check (char_length(notes) <= 500),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create index expenses_household_idx on public.expenses (household_id, purchased_on desc);

create table public.expense_splits (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  share_cents bigint not null check (share_cents >= 0),
  settled_at timestamptz,
  primary key (expense_id, user_id)
);

-- p_expense: { description, amount_cents, paid_by?, spool_id?, purchased_on?, notes?,
--              split_mode: equal, participants: [uuid] } | { split_mode: custom, shares: {uuid: cents} }
create function public.create_expense(p_household uuid, p_expense jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := private.require_member(p_household);
  v_id uuid := gen_random_uuid();
  v_amount bigint := (p_expense ->> 'amount_cents')::bigint;
  v_mode text := coalesce(p_expense ->> 'split_mode', 'equal');
  v_payer uuid := coalesce((p_expense ->> 'paid_by')::uuid, v_user);
  v_users uuid[];
  v_parts bigint[];
  v_sum bigint;
  i int;
begin
  if not exists (select 1 from public.household_members where household_id = p_household and user_id = v_payer) then
    raise exception 'Payer must be a household member' using errcode = '22023';
  end if;
  if p_expense ->> 'spool_id' is not null and private.spool_household((p_expense ->> 'spool_id')::uuid) is distinct from p_household then
    raise exception 'Spool not found' using errcode = 'P0002';
  end if;
  insert into public.expenses (id, household_id, description, amount_cents, currency, paid_by, spool_id, purchased_on, split_mode, notes, created_by)
  values (v_id, p_household, trim(p_expense ->> 'description'), v_amount,
    coalesce(p_expense ->> 'currency', (select currency from public.households where id = p_household)),
    v_payer, (p_expense ->> 'spool_id')::uuid, coalesce((p_expense ->> 'purchased_on')::date, current_date),
    v_mode, nullif(trim(p_expense ->> 'notes'), ''), v_user);

  if v_mode = 'equal' then
    select array_agg(distinct x::uuid order by x::uuid) into v_users
    from jsonb_array_elements_text(coalesce(p_expense -> 'participants', '[]')) x;
    if v_users is null then
      raise exception 'Choose at least one participant' using errcode = '22023';
    end if;
    v_parts := private.apportion(v_amount, array_fill(1::bigint, array[array_length(v_users, 1)]));
  else
    select array_agg(key::uuid order by key), array_agg(value::text::bigint order by key) into v_users, v_parts
    from jsonb_each(coalesce(p_expense -> 'shares', '{}'));
    select coalesce(sum(x), 0) into v_sum from unnest(v_parts) x;
    if v_users is null or v_sum <> v_amount then
      raise exception 'Custom shares must add up to the total' using errcode = '22023';
    end if;
  end if;

  for i in 1..array_length(v_users, 1) loop
    if not exists (select 1 from public.household_members where household_id = p_household and user_id = v_users[i]) then
      raise exception 'Participants must be household members' using errcode = '22023';
    end if;
    if v_parts[i] < 0 then
      raise exception 'Shares cannot be negative' using errcode = '22023';
    end if;
    insert into public.expense_splits (expense_id, household_id, user_id, share_cents, settled_at)
    values (v_id, p_household, v_users[i], v_parts[i], case when v_users[i] = v_payer then now() end);
  end loop;
  perform private.log(p_household, 'expense.created', 'expense', v_id, jsonb_build_object('amount_cents', v_amount));
  return v_id;
end;
$$;

create function public.set_expense_settled(p_expense uuid, p_user uuid, p_settled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_exp public.expenses;
  v_user uuid;
begin
  select * into v_exp from public.expenses where id = p_expense;
  if not found then raise exception 'Expense not found' using errcode = 'P0002'; end if;
  v_user := private.require_member(v_exp.household_id);
  if v_user not in (v_exp.paid_by, p_user) and not private.is_admin(v_exp.household_id) then
    raise exception 'Only the payer, the participant or an administrator can settle this' using errcode = '42501';
  end if;
  update public.expense_splits set settled_at = case when p_settled then now() end
   where expense_id = p_expense and user_id = p_user;
end;
$$;

create function public.delete_expense(p_expense uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_exp public.expenses;
  v_user uuid;
begin
  select * into v_exp from public.expenses where id = p_expense;
  if not found then raise exception 'Expense not found' using errcode = 'P0002'; end if;
  v_user := private.require_member(v_exp.household_id);
  if v_user <> v_exp.created_by and not private.is_admin(v_exp.household_id) then
    raise exception 'Only the creator or an administrator can delete this expense' using errcode = '42501';
  end if;
  delete from public.expenses where id = p_expense;
  perform private.log(v_exp.household_id, 'expense.deleted', 'expense', p_expense, jsonb_build_object('description', v_exp.description));
end;
$$;

alter table public.expenses enable row level security;
alter table public.expense_splits enable row level security;
create policy expenses_select on public.expenses for select to authenticated using (private.is_member(household_id));
create policy expense_splits_select on public.expense_splits for select to authenticated using (private.is_member(household_id));

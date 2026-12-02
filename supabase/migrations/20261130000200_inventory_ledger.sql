-- Spoolroom — Phase 1B filament inventory, double-entry ledger and allocation engine.
--
-- Accounting model (see ARCHITECTURE.md §4)
--   Every spool has a set of accounts. A ledger entry moves a positive number of
--   integer milligrams from one account to another, so value is conserved by
--   construction. Accounts:
--     supply        external source of physical filament (purchases, found filament)
--     unallocated   household pool on the spool, owned by nobody     [held]
--     available     a member's spendable quota                       [held]
--     reserved      a member's quota held for queued/printing jobs   [held]
--     consumed      filament that left the spool in a successful print
--     waste         filament lost to failed/cancelled prints
--     loss          unexplained loss found by physical reconciliation
--   Physical remaining weight = Σ held accounts. Quota transfers move between
--   held accounts and therefore never change physical weight.

create type public.account_kind as enum
  ('supply', 'unallocated', 'available', 'reserved', 'consumed', 'waste', 'loss');

create type public.ledger_entry_type as enum (
  'initial_inventory',
  'initial_allocation',
  'allocation_change',
  'redistribution',
  'eligibility_change',
  'member_departure',
  'reservation',
  'reservation_release',
  'consumption',
  'failed_waste',
  'cancel_waste',
  'overage_settlement',
  'quota_transfer',
  'inventory_adjustment',
  'reconciliation',
  'reversal'
);

create type public.allocation_mode as enum ('equal', 'custom', 'percentage');
create type public.spool_status as enum ('new', 'partially_used', 'active', 'stored', 'empty', 'archived');
create type public.printer_manual_status as enum ('idle', 'maintenance', 'offline');

-- ---------------------------------------------------------------------------
-- Materials (global defaults have household_id NULL; households get editable copies)
-- ---------------------------------------------------------------------------
create table public.filament_materials (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  base_type text not null check (base_type in ('PLA','PLA+','PETG','ABS','ASA','TPU','Nylon','Custom')),
  density_g_cm3 numeric(5,3) not null check (density_g_cm3 > 0.5 and density_g_cm3 < 3),
  created_at timestamptz not null default now()
);
create unique index filament_materials_name_uq
  on public.filament_materials (coalesce(household_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

insert into public.filament_materials (household_id, name, base_type, density_g_cm3) values
  (null, 'PLA',   'PLA',   1.240),
  (null, 'PLA+',  'PLA+',  1.240),
  (null, 'PETG',  'PETG',  1.270),
  (null, 'ABS',   'ABS',   1.040),
  (null, 'ASA',   'ASA',   1.070),
  (null, 'TPU',   'TPU',   1.210),
  (null, 'Nylon', 'Nylon', 1.140);

-- ---------------------------------------------------------------------------
-- Printers (Phase 1: manual status; provider abstraction reserved for later)
-- ---------------------------------------------------------------------------
create table public.printers (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  model text check (char_length(model) <= 60),
  manual_status public.printer_manual_status not null default 'idle',
  status_note text check (char_length(status_note) <= 200),
  provider text not null default 'manual' check (provider in ('manual','octoprint','moonraker','agent')),
  nozzle_diameter_mm numeric(3,2) default 0.40,
  build_volume_mm int[] default '{220,220,250}',
  loaded_spool_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index printers_household_idx on public.printers (household_id);

-- ---------------------------------------------------------------------------
-- Spools
-- ---------------------------------------------------------------------------
create table public.filament_spools (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  brand text check (char_length(brand) <= 60),
  material_id uuid references public.filament_materials (id),
  material_name text not null check (char_length(material_name) between 1 and 40),
  color_name text check (char_length(color_name) <= 40),
  color_hex text not null default '#FF5A1F' check (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  diameter_mm numeric(4,2) not null default 1.75 check (diameter_mm > 0.5 and diameter_mm < 5),
  density_g_cm3 numeric(5,3) not null check (density_g_cm3 > 0.5 and density_g_cm3 < 3),
  initial_net_mg bigint not null check (initial_net_mg > 0 and initial_net_mg <= 50000000),
  empty_spool_mg bigint check (empty_spool_mg is null or (empty_spool_mg >= 0 and empty_spool_mg <= 5000000)),
  purchase_date date,
  purchase_price_cents bigint check (purchase_price_cents is null or purchase_price_cents >= 0),
  purchased_by uuid references public.profiles (id),
  storage_location text check (char_length(storage_location) <= 80),
  notes text check (char_length(notes) <= 2000),
  status public.spool_status not null default 'new',
  -- Cached, maintained by the ledger trigger; reconcilable via verify_spool_ledger().
  remaining_mg bigint not null default 0 check (remaining_mg >= 0),
  ledger_version bigint not null default 0,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index filament_spools_household_idx on public.filament_spools (household_id);
create trigger filament_spools_touch before update on public.filament_spools
  for each row execute function private.touch_updated_at();

alter table public.printers
  add constraint printers_loaded_spool_fk foreign key (loaded_spool_id)
  references public.filament_spools (id) on delete set null;

create table public.spool_allocation_policies (
  spool_id uuid primary key references public.filament_spools (id) on delete cascade,
  mode public.allocation_mode not null default 'equal',
  holdback_mg bigint not null default 0 check (holdback_mg >= 0),
  version int not null default 1,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

-- Administrator-configured set points for custom (grams) and percentage (basis points) modes.
create table public.spool_allocation_targets (
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  target_mg bigint check (target_mg is null or target_mg >= 0),
  basis_points int check (basis_points is null or basis_points between 0 and 10000),
  primary key (spool_id, user_id)
);

create table public.spool_member_exclusions (
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  primary key (spool_id, user_id)
);

-- Admin review queue: custom/percentage spools need approval after membership changes.
create table public.allocation_reviews (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  reason text not null check (reason in ('member_joined','member_left','eligibility_changed','inventory_changed')),
  subject_user_id uuid references public.profiles (id),
  status text not null default 'pending' check (status in ('pending','applied','dismissed')),
  created_at timestamptz not null default now(),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz
);
create index allocation_reviews_pending_idx on public.allocation_reviews (household_id) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Ledger (append-only) and cached balances
-- ---------------------------------------------------------------------------
create table public.filament_ledger (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  operation_id uuid not null,
  entry_type public.ledger_entry_type not null,
  from_account public.account_kind not null,
  from_user uuid references public.profiles (id),
  to_account public.account_kind not null,
  to_user uuid references public.profiles (id),
  amount_mg bigint not null check (amount_mg > 0),
  print_job_id uuid,
  reference_id uuid,
  reverses_entry_id bigint references public.filament_ledger (id),
  memo text check (char_length(memo) <= 300),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  check (from_account <> to_account or from_user is distinct from to_user),
  check (case when from_account in ('available','reserved','consumed') then from_user is not null
              when from_account in ('supply','unallocated') then from_user is null
              else true end),
  check (case when to_account in ('available','reserved','consumed') then to_user is not null
              when to_account in ('supply','unallocated') then to_user is null
              else true end)
);
create index filament_ledger_spool_idx on public.filament_ledger (spool_id, id);
create index filament_ledger_household_idx on public.filament_ledger (household_id, created_at desc);
create index filament_ledger_job_idx on public.filament_ledger (print_job_id) where print_job_id is not null;

create table public.spool_balances (
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  account public.account_kind not null,
  member_key uuid not null default '00000000-0000-0000-0000-000000000000',
  balance_mg bigint not null default 0,
  primary key (spool_id, account, member_key),
  -- Held accounts can never be negative; this is enforced for every write path.
  check (account not in ('unallocated','available','reserved') or balance_mg >= 0)
);

create function private.is_held(p public.account_kind)
returns boolean language sql immutable set search_path = '' as $$
  select p in ('unallocated','available','reserved');
$$;

create function private.ledger_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_delta bigint := 0;
begin
  -- Update-then-insert (not ON CONFLICT): CHECK constraints are evaluated on the
  -- proposed insert row, which would reject a legitimate debit of an existing balance.
  update public.spool_balances set balance_mg = balance_mg - new.amount_mg
   where spool_id = new.spool_id and account = new.from_account and member_key = coalesce(new.from_user, v_zero);
  if not found then
    insert into public.spool_balances (spool_id, account, member_key, balance_mg)
    values (new.spool_id, new.from_account, coalesce(new.from_user, v_zero), -new.amount_mg);
  end if;

  update public.spool_balances set balance_mg = balance_mg + new.amount_mg
   where spool_id = new.spool_id and account = new.to_account and member_key = coalesce(new.to_user, v_zero);
  if not found then
    insert into public.spool_balances (spool_id, account, member_key, balance_mg)
    values (new.spool_id, new.to_account, coalesce(new.to_user, v_zero), new.amount_mg);
  end if;

  if private.is_held(new.to_account) and not private.is_held(new.from_account) then
    v_delta := new.amount_mg;
  elsif private.is_held(new.from_account) and not private.is_held(new.to_account) then
    v_delta := -new.amount_mg;
  end if;

  update public.filament_spools
     set remaining_mg = remaining_mg + v_delta,
         ledger_version = ledger_version + 1
   where id = new.spool_id;
  return new;
end;
$$;

create trigger filament_ledger_apply after insert on public.filament_ledger
  for each row execute function private.ledger_apply();

create function private.ledger_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'filament_ledger is append-only; post a reversal instead' using errcode = '42501';
end;
$$;
create trigger filament_ledger_no_update before update or delete on public.filament_ledger
  for each row execute function private.ledger_immutable();
create trigger filament_ledger_no_truncate before truncate on public.filament_ledger
  for each statement execute function private.ledger_immutable();

-- ---------------------------------------------------------------------------
-- Domain tables recorded alongside ledger operations
-- ---------------------------------------------------------------------------
create table public.quota_transfers (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  from_user uuid not null references public.profiles (id),
  to_user uuid not null references public.profiles (id),
  amount_mg bigint not null check (amount_mg > 0),
  note text check (char_length(note) <= 200),
  operation_id uuid not null,
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index quota_transfers_household_idx on public.quota_transfers (household_id, created_at desc);

create table public.reconciliation_records (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  spool_id uuid not null references public.filament_spools (id) on delete cascade,
  measured_gross_mg bigint,
  empty_spool_mg bigint,
  measured_net_mg bigint not null check (measured_net_mg >= 0),
  recorded_mg bigint not null,
  discrepancy_mg bigint not null,
  strategy text not null check (strategy in ('none','proportional','assign_member','household_waste','unallocated_gain')),
  member_id uuid references public.profiles (id),
  note text check (char_length(note) <= 300),
  operation_id uuid not null,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Posting primitives (private)
-- ---------------------------------------------------------------------------
create function private.post(
  p_op uuid,
  p_spool uuid,
  p_type public.ledger_entry_type,
  p_from public.account_kind,
  p_from_user uuid,
  p_to public.account_kind,
  p_to_user uuid,
  p_amount bigint,
  p_job uuid default null,
  p_reference uuid default null,
  p_memo text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
begin
  if p_amount is null or p_amount = 0 then
    return;
  end if;
  if p_amount < 0 then
    raise exception 'Ledger amounts must be positive' using errcode = '22023';
  end if;
  select household_id into v_household from public.filament_spools where id = p_spool;
  insert into public.filament_ledger
    (household_id, spool_id, operation_id, entry_type, from_account, from_user, to_account, to_user,
     amount_mg, print_job_id, reference_id, memo, created_by)
  values
    (v_household, p_spool, p_op, p_type, p_from, p_from_user, p_to, p_to_user,
     p_amount, p_job, p_reference, p_memo, auth.uid());
end;
$$;

create function private.balance(p_spool uuid, p_account public.account_kind, p_user uuid default null)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((
    select balance_mg from public.spool_balances
    where spool_id = p_spool and account = p_account
      and member_key = coalesce(p_user, '00000000-0000-0000-0000-000000000000'::uuid)
  ), 0);
$$;

-- Locks a spool row for the remainder of the transaction (serialises all accounting on it).
create function private.lock_spool(p_spool uuid)
returns public.filament_spools
language plpgsql security definer set search_path = '' as $$
declare
  v public.filament_spools;
begin
  select * into v from public.filament_spools where id = p_spool for update;
  if not found then
    raise exception 'Spool not found' using errcode = 'P0002';
  end if;
  return v;
end;
$$;

-- Largest-remainder apportionment. Splits p_amount across p_weights so that the
-- parts sum exactly to p_amount. Ties are broken by array position (callers
-- order members by joined_at, user_id), making the result deterministic.
create function private.apportion(p_amount bigint, p_weights bigint[])
returns bigint[]
language plpgsql immutable set search_path = '' as $$
declare
  n int := coalesce(array_length(p_weights, 1), 0);
  total numeric := 0;
  parts bigint[] := '{}';
  rems numeric[] := '{}';
  assigned bigint := 0;
  residual bigint;
  i int;
  best int;
begin
  if n = 0 then
    return parts;
  end if;
  for i in 1..n loop
    if p_weights[i] < 0 then
      raise exception 'Weights must be non-negative';
    end if;
    total := total + p_weights[i];
  end loop;
  if total = 0 or p_amount <= 0 then
    return array_fill(0::bigint, array[n]);
  end if;
  for i in 1..n loop
    parts[i] := floor(p_amount::numeric * p_weights[i] / total)::bigint;
    rems[i] := (p_amount::numeric * p_weights[i]) - parts[i]::numeric * total;
    assigned := assigned + parts[i];
  end loop;
  residual := p_amount - assigned;
  while residual > 0 loop
    best := null;
    for i in 1..n loop
      if p_weights[i] > 0 and (best is null or rems[i] > rems[best]) then
        best := i;
      end if;
    end loop;
    parts[best] := parts[best] + 1;
    rems[best] := -1;
    residual := residual - 1;
  end loop;
  return parts;
end;
$$;

-- Eligible members of a spool, deterministically ordered.
create function private.eligible_members(p_spool uuid)
returns table (user_id uuid, ord int)
language sql stable security definer set search_path = '' as $$
  select m.user_id, (row_number() over (order by m.joined_at, m.user_id))::int
  from public.filament_spools s
  join public.household_members m on m.household_id = s.household_id and m.status = 'active'
  where s.id = p_spool
    and not exists (select 1 from public.spool_member_exclusions x
                    where x.spool_id = p_spool and x.user_id = m.user_id)
  order by m.joined_at, m.user_id;
$$;

-- Unspent, unreserved filament on a spool: unallocated + Σ available.
create function private.allocation_pool(p_spool uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(balance_mg), 0)::bigint from public.spool_balances
  where spool_id = p_spool and account in ('unallocated','available');
$$;

-- Computes target available balances for a proposed allocation.
-- p_targets: {"<user uuid>": <mg for custom | basis points for percentage>}
create function private.plan_allocation(
  p_spool uuid,
  p_mode public.allocation_mode,
  p_targets jsonb,
  p_holdback bigint
) returns table (user_id uuid, eligible boolean, current_mg bigint, target_mg bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pool bigint := private.allocation_pool(p_spool);
  v_users uuid[];
  v_weights bigint[];
  v_parts bigint[];
  v_sum numeric;
  v_alloc bigint;
  v_key text;
  i int;
begin
  select coalesce(array_agg(e.user_id order by e.ord), '{}') into v_users from private.eligible_members(p_spool) e;

  if p_targets is not null and jsonb_typeof(p_targets) <> 'object' then
    raise exception 'Targets must be an object' using errcode = '22023';
  end if;
  if p_mode <> 'equal' then
    for v_key in select jsonb_object_keys(coalesce(p_targets, '{}')) loop
      if not (v_key::uuid = any(v_users)) then
        raise exception 'Target member % is not eligible for this spool', v_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_targets -> v_key) <> 'number' or (p_targets ->> v_key)::numeric < 0
         or (p_targets ->> v_key)::numeric <> trunc((p_targets ->> v_key)::numeric) then
        raise exception 'Targets must be non-negative integers' using errcode = '22023';
      end if;
    end loop;
  end if;

  v_weights := '{}';
  if p_mode = 'equal' then
    v_alloc := greatest(v_pool - coalesce(p_holdback, 0), 0);
    v_weights := array_fill(1::bigint, array[coalesce(array_length(v_users, 1), 0)]);
    v_parts := private.apportion(v_alloc, v_weights);
  elsif p_mode = 'custom' then
    v_sum := 0;
    for i in 1..coalesce(array_length(v_users, 1), 0) loop
      v_parts[i] := coalesce((p_targets ->> v_users[i]::text)::bigint, 0);
      v_sum := v_sum + v_parts[i];
    end loop;
    if v_sum > v_pool then
      raise exception 'ALLOCATION_EXCEEDS_POOL: requested % mg but only % mg is unspent and unreserved', v_sum, v_pool
        using errcode = 'P0001';
    end if;
  else
    v_sum := 0;
    for i in 1..coalesce(array_length(v_users, 1), 0) loop
      v_weights[i] := coalesce((p_targets ->> v_users[i]::text)::bigint, 0);
      v_sum := v_sum + v_weights[i];
    end loop;
    if v_sum > 10000 then
      raise exception 'PERCENTAGES_EXCEED_100: total is % basis points', v_sum using errcode = 'P0001';
    end if;
    v_alloc := floor(v_pool::numeric * v_sum / 10000)::bigint;
    v_parts := private.apportion(v_alloc, v_weights);
  end if;

  return query
    with targets as (
      select u.uid, coalesce(v_parts[u.idx], 0)::bigint as t
      from unnest(v_users) with ordinality as u(uid, idx)
    ),
    holders as (
      select b.member_key as uid, b.balance_mg from public.spool_balances b
      where b.spool_id = p_spool and b.account = 'available' and b.balance_mg <> 0
    )
    select coalesce(t.uid, h.uid), t.uid is not null, coalesce(h.balance_mg, 0)::bigint, coalesce(t.t, 0)::bigint
    from targets t full join holders h on h.uid = t.uid;
end;
$$;

-- Moves balances so that each member's available equals the plan target.
-- Decreases are posted first so unallocated never dips below zero.
create function private.apply_plan(
  p_spool uuid, p_op uuid, p_type public.ledger_entry_type,
  p_mode public.allocation_mode, p_targets jsonb, p_holdback bigint
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_users uuid[];
  v_current bigint[];
  v_target bigint[];
  i int;
begin
  select coalesce(array_agg(p.user_id order by p.user_id), '{}'),
         coalesce(array_agg(p.current_mg order by p.user_id), '{}'),
         coalesce(array_agg(p.target_mg order by p.user_id), '{}')
    into v_users, v_current, v_target
  from private.plan_allocation(p_spool, p_mode, p_targets, p_holdback) p;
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
end;
$$;

-- Called after membership/eligibility changes. Equal spools rebalance immediately;
-- custom/percentage spools get an admin review entry instead.
create function private.rebalance_after_change(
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
  if v_policy.mode = 'equal' then
    perform private.apply_plan(p_spool, p_op, p_type, 'equal', null, v_policy.holdback_mg);
  else
    insert into public.allocation_reviews (household_id, spool_id, reason, subject_user_id)
    values (v_spool.household_id, p_spool, p_reason, p_subject);
  end if;
end;
$$;

-- Sweeps a member's available balance on a spool back to the unallocated pool.
create function private.sweep_available(p_spool uuid, p_user uuid, p_op uuid, p_type public.ledger_entry_type)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.post(p_op, p_spool, p_type, 'available', p_user, 'unallocated', null,
                       private.balance(p_spool, 'available', p_user));
end;
$$;

-- Proportionally deducts p_amount from the unspent pool (unallocated + each available)
-- into p_to (loss). Reserved filament is protected.
create function private.deduct_proportionally(
  p_spool uuid, p_op uuid, p_type public.ledger_entry_type, p_amount bigint,
  p_to public.account_kind, p_reference uuid, p_memo text,
  p_to_user uuid default null, p_job uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_keys uuid[];
  v_weights bigint[];
  v_parts bigint[];
  v_pool bigint := private.allocation_pool(p_spool);
  i int;
begin
  if p_amount > v_pool then
    raise exception 'LOSS_EXCEEDS_UNRESERVED: % mg loss but only % mg is unreserved; settle reservations first', p_amount, v_pool
      using errcode = 'P0001';
  end if;
  select array_agg(member_key order by (account = 'unallocated') desc, member_key),
         array_agg(balance_mg order by (account = 'unallocated') desc, member_key)
    into v_keys, v_weights
  from public.spool_balances
  where spool_id = p_spool and account in ('unallocated','available') and balance_mg > 0;
  v_parts := private.apportion(p_amount, coalesce(v_weights, '{}'));
  for i in 1..coalesce(array_length(v_keys, 1), 0) loop
    if v_keys[i] = '00000000-0000-0000-0000-000000000000' then
      perform private.post(p_op, p_spool, p_type, 'unallocated', null, p_to, p_to_user, v_parts[i], p_job, p_reference, p_memo);
    else
      perform private.post(p_op, p_spool, p_type, 'available', v_keys[i], p_to, coalesce(p_to_user, v_keys[i]), v_parts[i], p_job, p_reference, p_memo);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Spool RPCs
-- ---------------------------------------------------------------------------
create function public.create_spool(p_household uuid, p_spool jsonb, p_idempotency_key text default null)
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
begin
  v_prior := private.idem_begin(p_idempotency_key, 'create_spool');
  if v_prior is not null then return v_prior; end if;

  if v_mode <> 'equal' and not private.is_admin(p_household) then
    raise exception 'Only administrators can create spools with custom allocations' using errcode = '42501';
  end if;
  if (p_spool ? 'excluded_user_ids') and jsonb_array_length(p_spool -> 'excluded_user_ids') > 0
     and not private.is_admin(p_household) then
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

  insert into public.spool_allocation_policies (spool_id, mode, holdback_mg, updated_by)
  values (v_id, v_mode, greatest(coalesce(round((p_spool ->> 'holdback_g')::numeric * 1000)::bigint, 0), 0), v_user);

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

create function public.duplicate_spool(p_spool uuid, p_idempotency_key text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_src public.filament_spools;
  v_policy public.spool_allocation_policies;
  v_payload jsonb;
begin
  select * into v_src from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_src.household_id);
  select * into v_policy from public.spool_allocation_policies where spool_id = p_spool;
  v_payload := jsonb_build_object(
    'name', left(v_src.name, 70) || ' (new)',
    'brand', v_src.brand,
    'material_name', v_src.material_name,
    'color_name', v_src.color_name,
    'color_hex', v_src.color_hex,
    'diameter_mm', v_src.diameter_mm,
    'density_g_cm3', v_src.density_g_cm3,
    'net_weight_g', v_src.initial_net_mg / 1000.0,
    'empty_spool_weight_g', v_src.empty_spool_mg / 1000.0,
    'storage_location', v_src.storage_location,
    'status', 'new');
  if v_src.material_id is not null then
    v_payload := v_payload || jsonb_build_object('material_id', v_src.material_id);
  end if;
  if private.is_admin(v_src.household_id) then
    v_payload := v_payload || jsonb_build_object(
      'excluded_user_ids', coalesce((select jsonb_agg(x.user_id) from public.spool_member_exclusions x
         join public.household_members m on m.household_id = v_src.household_id and m.user_id = x.user_id and m.status = 'active'
         where x.spool_id = p_spool), '[]'),
      'holdback_g', v_policy.holdback_mg / 1000.0);
  end if;
  return public.create_spool(v_src.household_id, v_payload, p_idempotency_key);
end;
$$;

create function public.preview_allocation(
  p_spool uuid, p_mode public.allocation_mode, p_targets jsonb default null, p_holdback_mg bigint default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_rows jsonb;
  v_pool bigint;
  v_assigned bigint;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_spool.household_id);
  v_pool := private.allocation_pool(p_spool);

  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', p.user_id,
      'display_name', pr.display_name,
      'eligible', p.eligible,
      'current_mg', p.current_mg,
      'proposed_mg', p.target_mg,
      'difference_mg', p.target_mg - p.current_mg,
      'consumed_mg', private.balance(p_spool, 'consumed', p.user_id),
      'reserved_mg', private.balance(p_spool, 'reserved', p.user_id)
    ) order by pr.display_name), '[]'),
    coalesce(sum(p.target_mg), 0)
    into v_rows, v_assigned
  from private.plan_allocation(p_spool, p_mode, p_targets, coalesce(p_holdback_mg, 0)) p
  left join public.profiles pr on pr.id = p.user_id;

  return jsonb_build_object(
    'spool_id', p_spool,
    'ledger_version', v_spool.ledger_version,
    'mode', p_mode,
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
  p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_user uuid;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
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

  perform private.apply_plan(p_spool, v_op, 'allocation_change', p_mode, p_targets, coalesce(p_holdback_mg, 0));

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
    jsonb_build_object('mode', p_mode, 'operation_id', v_op));
  v_result := jsonb_build_object('spool_id', p_spool, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

create function public.dismiss_allocation_review(p_review uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid;
begin
  select household_id into v_household from public.allocation_reviews where id = p_review;
  if not found then raise exception 'Review not found' using errcode = 'P0002'; end if;
  perform private.require_admin(v_household);
  update public.allocation_reviews set status = 'dismissed', resolved_by = auth.uid(), resolved_at = now()
  where id = p_review and status = 'pending';
end;
$$;

create function public.set_spool_eligibility(p_spool uuid, p_user uuid, p_eligible boolean, p_idempotency_key text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_admin uuid;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_result jsonb;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  v_admin := private.require_admin(v_spool.household_id);
  v_prior := private.idem_begin(p_idempotency_key, 'set_spool_eligibility');
  if v_prior is not null then return v_prior; end if;
  if not exists (select 1 from public.household_members where household_id = v_spool.household_id and user_id = p_user and status = 'active') then
    raise exception 'User is not an active member' using errcode = '22023';
  end if;

  perform private.lock_spool(p_spool);
  if p_eligible then
    delete from public.spool_member_exclusions where spool_id = p_spool and user_id = p_user;
    if not found then
      return private.idem_finish(p_idempotency_key, jsonb_build_object('changed', false));
    end if;
  else
    insert into public.spool_member_exclusions (spool_id, user_id, created_by) values (p_spool, p_user, v_admin)
    on conflict do nothing;
    if not found then
      return private.idem_finish(p_idempotency_key, jsonb_build_object('changed', false));
    end if;
    perform private.sweep_available(p_spool, p_user, v_op, 'eligibility_change');
    delete from public.spool_allocation_targets where spool_id = p_spool and user_id = p_user;
  end if;
  perform private.rebalance_after_change(p_spool, v_op, 'eligibility_change', 'eligibility_changed', p_user);
  perform private.log(v_spool.household_id, case when p_eligible then 'spool.member_included' else 'spool.member_excluded' end,
    'spool', p_spool, jsonb_build_object('user_id', p_user));
  v_result := jsonb_build_object('changed', true, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

create function public.transfer_quota(p_spool uuid, p_to uuid, p_amount_mg bigint, p_note text default null, p_idempotency_key text default null)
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
  perform private.log(v_spool.household_id, 'quota.transferred', 'spool', p_spool,
    jsonb_build_object('from', v_from, 'to', p_to, 'amount_mg', p_amount_mg));
  v_result := jsonb_build_object('transfer_id', v_id, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

-- Physical weight reconciliation.
--   p_measured_gross_g + spool.empty_spool_mg, or p_measured_net_g directly.
--   Loss strategies: proportional | assign_member | household_waste
--   Gain strategy : unallocated_gain (recovered filament goes to the unallocated pool)
create function public.reconcile_spool(
  p_spool uuid,
  p_measured_net_g numeric,
  p_measured_gross_g numeric,
  p_strategy text,
  p_member uuid default null,
  p_note text default null,
  p_expected_version bigint default null,
  p_idempotency_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_admin uuid;
  v_prior jsonb;
  v_op uuid := gen_random_uuid();
  v_rec uuid := gen_random_uuid();
  v_net bigint;
  v_diff bigint;
  v_avail bigint;
  v_result jsonb;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;
  v_admin := private.require_admin(v_spool.household_id);
  v_prior := private.idem_begin(p_idempotency_key, 'reconcile_spool');
  if v_prior is not null then return v_prior; end if;
  v_spool := private.lock_spool(p_spool);
  if p_expected_version is not null and v_spool.ledger_version <> p_expected_version then
    raise exception 'STALE_PREVIEW: balances changed since the preview; review again' using errcode = 'P0001';
  end if;

  if p_measured_net_g is not null then
    v_net := round(p_measured_net_g * 1000)::bigint;
  elsif p_measured_gross_g is not null then
    if v_spool.empty_spool_mg is null then
      raise exception 'Empty spool weight unknown; enter the net filament weight instead' using errcode = '22023';
    end if;
    v_net := round(p_measured_gross_g * 1000)::bigint - v_spool.empty_spool_mg;
  else
    raise exception 'A measurement is required' using errcode = '22023';
  end if;
  if v_net < 0 then
    raise exception 'Measured net weight cannot be negative (gross is below the empty spool weight)' using errcode = '22023';
  end if;

  v_diff := v_net - v_spool.remaining_mg;

  if v_diff < 0 then
    if p_strategy = 'proportional' or p_strategy = 'household_waste' then
      perform private.deduct_proportionally(p_spool, v_op, 'reconciliation', -v_diff, 'loss', v_rec,
        case when p_strategy = 'household_waste' then 'Household waste' else 'Unexplained loss (proportional)' end);
    elsif p_strategy = 'assign_member' then
      if p_member is null then raise exception 'Choose a member to assign the loss to' using errcode = '22023'; end if;
      v_avail := private.balance(p_spool, 'available', p_member);
      if v_avail < -v_diff then
        raise exception 'INSUFFICIENT_QUOTA: member has only % mg available to absorb a % mg loss', v_avail, -v_diff
          using errcode = 'P0001';
      end if;
      perform private.post(v_op, p_spool, 'reconciliation', 'available', p_member, 'loss', p_member, -v_diff, null, v_rec, 'Loss assigned to member');
    else
      raise exception 'Choose how to handle the % mg loss', -v_diff using errcode = '22023';
    end if;
  elsif v_diff > 0 then
    if p_strategy <> 'unallocated_gain' then
      raise exception 'Recovered filament is placed in the unallocated pool (strategy unallocated_gain)' using errcode = '22023';
    end if;
    perform private.post(v_op, p_spool, 'reconciliation', 'supply', null, 'unallocated', null, v_diff, null, v_rec, 'Recovered filament');
  end if;

  insert into public.reconciliation_records (id, household_id, spool_id, measured_gross_mg, empty_spool_mg,
    measured_net_mg, recorded_mg, discrepancy_mg, strategy, member_id, note, operation_id, created_by)
  values (v_rec, v_spool.household_id, p_spool,
    case when p_measured_gross_g is not null then round(p_measured_gross_g * 1000)::bigint end,
    v_spool.empty_spool_mg, v_net, v_spool.remaining_mg, v_diff,
    case when v_diff = 0 then 'none' else p_strategy end, p_member, nullif(trim(p_note), ''), v_op, v_admin);

  if v_net = 0 then
    update public.filament_spools set status = 'empty' where id = p_spool and status <> 'archived';
  end if;
  perform private.log(v_spool.household_id, 'spool.reconciled', 'spool', p_spool,
    jsonb_build_object('discrepancy_mg', v_diff, 'strategy', p_strategy));
  v_result := jsonb_build_object('reconciliation_id', v_rec, 'discrepancy_mg', v_diff, 'operation_id', v_op);
  return private.idem_finish(p_idempotency_key, v_result);
end;
$$;

-- Verifies the cached balances and spool remaining weight against the ledger.
create function private.verify_spool(p_spool uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_spool public.filament_spools;
  v_mismatches int;
  v_held bigint;
  v_supply_net bigint;
  v_out bigint;
  v_negative int;
begin
  select * into v_spool from public.filament_spools where id = p_spool;
  if not found then raise exception 'Spool not found' using errcode = 'P0002'; end if;

  with recomputed as (
    select account, member_key, sum(amt) as bal from (
      select from_account as account, coalesce(from_user, '00000000-0000-0000-0000-000000000000'::uuid) as member_key, -amount_mg as amt
      from public.filament_ledger where spool_id = p_spool
      union all
      select to_account, coalesce(to_user, '00000000-0000-0000-0000-000000000000'::uuid), amount_mg
      from public.filament_ledger where spool_id = p_spool
    ) x group by 1, 2
  )
  select count(*) into v_mismatches
  from recomputed r full join (select * from public.spool_balances where spool_id = p_spool) b
    on b.account = r.account and b.member_key = r.member_key
  where coalesce(r.bal, 0) <> coalesce(b.balance_mg, 0);

  select coalesce(sum(balance_mg), 0) into v_held from public.spool_balances
  where spool_id = p_spool and account in ('unallocated','available','reserved');
  select coalesce(-sum(balance_mg), 0) into v_supply_net from public.spool_balances
  where spool_id = p_spool and account = 'supply';
  select coalesce(sum(balance_mg), 0) into v_out from public.spool_balances
  where spool_id = p_spool and account in ('consumed','waste','loss');
  select count(*) into v_negative from public.spool_balances
  where spool_id = p_spool and account <> 'supply' and balance_mg < 0;

  return jsonb_build_object(
    'ok', v_mismatches = 0 and v_held = v_spool.remaining_mg and v_supply_net = v_held + v_out and v_negative = 0,
    'balance_mismatches', v_mismatches,
    'held_mg', v_held,
    'cached_remaining_mg', v_spool.remaining_mg,
    'inventory_in_mg', v_supply_net,
    'outflow_mg', v_out,
    'negative_accounts', v_negative);
end;
$$;

create function public.verify_spool_ledger(p_spool uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_member(private.spool_household(p_spool));
  return private.verify_spool(p_spool);
end;
$$;

-- Load a spool into a printer (marks it active; the previously loaded spool returns to partially used).
create function public.load_spool(p_printer uuid, p_spool uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_printer public.printers;
begin
  select * into v_printer from public.printers where id = p_printer for update;
  if not found then raise exception 'Printer not found' using errcode = 'P0002'; end if;
  perform private.require_member(v_printer.household_id);
  if p_spool is not null and not exists (
      select 1 from public.filament_spools where id = p_spool and household_id = v_printer.household_id and status not in ('archived','empty')) then
    raise exception 'Spool is not available in this household' using errcode = '22023';
  end if;
  if v_printer.loaded_spool_id is not null and v_printer.loaded_spool_id is distinct from p_spool then
    update public.filament_spools set status = case when remaining_mg = 0 then 'empty'::public.spool_status else 'partially_used'::public.spool_status end
    where id = v_printer.loaded_spool_id and status = 'active';
  end if;
  update public.printers set loaded_spool_id = p_spool where id = p_printer;
  if p_spool is not null then
    update public.filament_spools set status = 'active' where id = p_spool;
  end if;
  perform private.log(v_printer.household_id, 'printer.spool_loaded', 'printer', p_printer, jsonb_build_object('spool_id', p_spool));
end;
$$;

create function public.create_printer(p_household uuid, p_name text, p_model text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform private.require_admin(p_household);
  insert into public.printers (household_id, name, model) values (p_household, trim(p_name), nullif(trim(p_model), ''))
  returning id into v_id;
  perform private.log(p_household, 'printer.created', 'printer', v_id, jsonb_build_object('name', p_name));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Convenience view: per-member quota per spool (security_invoker → RLS applies)
-- ---------------------------------------------------------------------------
create view public.member_spool_quotas with (security_invoker = true) as
select
  s.household_id,
  s.id as spool_id,
  m.user_id,
  (m.status = 'active' and x.user_id is null) as eligible,
  coalesce(max(b.balance_mg) filter (where b.account = 'available'), 0)::bigint as available_mg,
  coalesce(max(b.balance_mg) filter (where b.account = 'reserved'), 0)::bigint as reserved_mg,
  coalesce(max(b.balance_mg) filter (where b.account = 'consumed'), 0)::bigint as consumed_mg,
  coalesce(max(b.balance_mg) filter (where b.account = 'waste'), 0)::bigint as waste_mg,
  coalesce(max(b.balance_mg) filter (where b.account = 'loss'), 0)::bigint as loss_mg
from public.filament_spools s
join public.household_members m on m.household_id = s.household_id
left join public.spool_member_exclusions x on x.spool_id = s.id and x.user_id = m.user_id
left join public.spool_balances b on b.spool_id = s.id and b.member_key = m.user_id
group by s.household_id, s.id, m.user_id, m.status, x.user_id;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.filament_materials enable row level security;
alter table public.printers enable row level security;
alter table public.filament_spools enable row level security;
alter table public.spool_allocation_policies enable row level security;
alter table public.spool_allocation_targets enable row level security;
alter table public.spool_member_exclusions enable row level security;
alter table public.allocation_reviews enable row level security;
alter table public.filament_ledger enable row level security;
alter table public.spool_balances enable row level security;
alter table public.quota_transfers enable row level security;
alter table public.reconciliation_records enable row level security;

create function private.spool_household(p_spool uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select household_id from public.filament_spools where id = p_spool;
$$;
grant execute on function private.spool_household(uuid) to authenticated;

create policy materials_select on public.filament_materials for select to authenticated
  using (household_id is null or private.is_member(household_id));
create policy materials_admin_write on public.filament_materials for all to authenticated
  using (household_id is not null and private.is_admin(household_id))
  with check (household_id is not null and private.is_admin(household_id));

create policy printers_select on public.printers for select to authenticated
  using (private.is_member(household_id));
create policy printers_update on public.printers for update to authenticated
  using (private.is_member(household_id)) with check (private.is_member(household_id));

create policy spools_select on public.filament_spools for select to authenticated
  using (private.is_member(household_id));
create policy spools_update on public.filament_spools for update to authenticated
  using (private.is_admin(household_id) or (created_by = auth.uid() and private.is_member(household_id)))
  with check (private.is_member(household_id));

create policy policies_select on public.spool_allocation_policies for select to authenticated
  using (private.is_member(private.spool_household(spool_id)));
create policy targets_select on public.spool_allocation_targets for select to authenticated
  using (private.is_member(private.spool_household(spool_id)));
create policy exclusions_select on public.spool_member_exclusions for select to authenticated
  using (private.is_member(private.spool_household(spool_id)));
create policy reviews_select on public.allocation_reviews for select to authenticated
  using (private.is_member(household_id));
create policy ledger_select on public.filament_ledger for select to authenticated
  using (private.is_member(household_id));
create policy balances_select on public.spool_balances for select to authenticated
  using (private.is_member(private.spool_household(spool_id)));
create policy transfers_select on public.quota_transfers for select to authenticated
  using (private.is_member(household_id));
create policy reconciliation_select on public.reconciliation_records for select to authenticated
  using (private.is_member(household_id));

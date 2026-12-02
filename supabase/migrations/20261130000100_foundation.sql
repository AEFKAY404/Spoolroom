-- Spoolroom — Phase 1A foundation
-- Profiles, households, membership, invitations, activity log, idempotency.
--
-- Conventions
--   * public   : tables + RPCs exposed through PostgREST (RLS on every table)
--   * private  : internal helpers, never exposed, never granted to clients
--   * Every SECURITY DEFINER function pins `search_path = ''` and
--     schema-qualifies every reference.
--   * Clients never write accounting tables directly; they call RPCs.

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('admin', 'member');
create type public.member_status as enum ('active', 'left', 'removed');

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  avatar_path text check (avatar_path is null or char_length(avatar_path) <= 300),
  accent_hex text not null default '#FF5A1F' check (accent_hex ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
  if v_name is null then
    v_name := split_part(coalesce(new.email, 'Maker'), '@', 1);
  end if;
  insert into public.profiles (id, display_name)
  values (new.id, left(v_name, 60))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Households & membership
-- ---------------------------------------------------------------------------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  owner_id uuid not null references public.profiles (id),
  currency text not null default 'GBP' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  role public.member_role not null default 'member',
  status public.member_status not null default 'active',
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  removed_by uuid references public.profiles (id),
  primary key (household_id, user_id),
  check ((status = 'active') = (left_at is null))
);
create index household_members_user_idx on public.household_members (user_id) where status = 'active';

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  token_hash bytea not null unique,
  created_by uuid not null references public.profiles (id),
  role public.member_role not null default 'member',
  excluded_spool_ids uuid[] not null default '{}',
  max_uses int not null default 1 check (max_uses between 1 and 20),
  use_count int not null default 0 check (use_count >= 0),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Activity log & idempotency
-- ---------------------------------------------------------------------------
create table public.activity_log (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  actor_id uuid references public.profiles (id),
  verb text not null,
  subject_type text,
  subject_id uuid,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index activity_log_household_idx on public.activity_log (household_id, created_at desc);

create table private.idempotency_keys (
  user_id uuid not null,
  key text not null check (char_length(key) between 8 and 120),
  operation text not null,
  result jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function private.is_member(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = p_household
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create function private.is_admin(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members m
    where m.household_id = p_household
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role = 'admin'
  );
$$;

-- Users who share at least one active household with the caller (for profile visibility).
-- Historical co-members remain visible so attribution never disappears.
create function private.shares_household(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user = auth.uid() or exists (
    select 1
    from public.household_members me
    join public.household_members them on them.household_id = me.household_id
    where me.user_id = auth.uid() and me.status = 'active' and them.user_id = p_user
  );
$$;

create function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v uuid := auth.uid();
begin
  if v is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  return v;
end;
$$;

create function private.require_member(p_household uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v uuid := private.require_user();
begin
  if not private.is_member(p_household) then
    raise exception 'Not a member of this household' using errcode = '42501';
  end if;
  return v;
end;
$$;

create function private.require_admin(p_household uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v uuid := private.require_user();
begin
  if not private.is_admin(p_household) then
    raise exception 'Administrator permission required' using errcode = '42501';
  end if;
  return v;
end;
$$;

create function private.log(p_household uuid, p_verb text, p_subject_type text, p_subject uuid, p_data jsonb default '{}')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_log (household_id, actor_id, verb, subject_type, subject_id, data)
  values (p_household, auth.uid(), p_verb, p_subject_type, p_subject, coalesce(p_data, '{}'));
$$;

-- Idempotency: returns the stored result when the key was already used by this
-- user for this operation; otherwise claims the key (NULL result) and returns NULL.
-- A concurrent duplicate blocks on the unique index until the first commits.
create function private.idem_begin(p_key text, p_operation text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_row private.idempotency_keys;
begin
  if p_key is null then
    return null;
  end if;
  insert into private.idempotency_keys (user_id, key, operation)
  values (v_user, p_key, p_operation)
  on conflict (user_id, key) do nothing;
  if found then
    return null;
  end if;
  select * into v_row from private.idempotency_keys where user_id = v_user and key = p_key;
  if v_row.operation <> p_operation then
    raise exception 'Idempotency key reused for a different operation' using errcode = '22023';
  end if;
  return coalesce(v_row.result, jsonb_build_object('replayed', true));
end;
$$;

create function private.idem_finish(p_key text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_key is not null then
    update private.idempotency_keys set result = p_result
    where user_id = auth.uid() and key = p_key;
  end if;
  return p_result;
end;
$$;

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();
create trigger households_touch before update on public.households
  for each row execute function private.touch_updated_at();

-- Random URL-safe token (256 bits of gen_random_uuid entropy, ~244 random bits).
create function private.random_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select rtrim(translate(encode(
    uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'base64'), '+/', '-_'), '=');
$$;

create function private.hash_token(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select sha256(convert_to(p_token, 'UTF8'));
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invitations enable row level security;
alter table public.activity_log enable row level security;
alter table private.idempotency_keys enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (private.shares_household(id));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy households_select on public.households for select to authenticated
  using (private.is_member(id));
create policy households_update_admin on public.households for update to authenticated
  using (private.is_admin(id)) with check (private.is_admin(id));

-- Active members see the full roster (including former members, for attribution).
create policy members_select on public.household_members for select to authenticated
  using (private.is_member(household_id));

create policy invitations_select_admin on public.household_invitations for select to authenticated
  using (private.is_admin(household_id));

create policy activity_select on public.activity_log for select to authenticated
  using (private.is_member(household_id));

-- RLS policies evaluate these helpers as the calling role.
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid), private.is_admin(uuid),
  private.shares_household(uuid) to authenticated;

-- Spoolroom — avatars become private. Only people who share (or shared) a household
-- with the owner can read them, through short-lived signed URLs. Owners write only
-- inside their own folder.

update storage.buckets set public = false where id = 'avatars';

drop policy if exists "avatars are public" on storage.objects;

create function private.avatar_owner(p_name text)
returns uuid language plpgsql immutable set search_path = '' as $$
declare
  v text := split_part(p_name, '/', 1);
begin
  if v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v::uuid;
  end if;
  return null;
end;
$$;

create policy "avatars visible to household co-members"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and private.shares_household(private.avatar_owner(name)));

revoke execute on function private.avatar_owner(text) from public, anon;
grant execute on function private.avatar_owner(text) to authenticated;

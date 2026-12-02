-- Spoolroom — storage buckets and object policies.
--   avatars     : public-read profile pictures. Path = <user_id>/<file>. Owner writes only.

-- NOTE (2026-12-02): the 'print-files' bucket was removed from this migration before
-- any deployment when Spoolroom became metadata-only (see 20261202000100_metadata_only.sql).
-- Print files are never stored; databases that already created the bucket are handled there.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function private.storage_household(p_name text)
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
grant execute on function private.storage_household(text) to authenticated;

create policy "print files readable by household members"
  on storage.objects for select to authenticated
  using (bucket_id = 'print-files' and private.is_member(private.storage_household(name)));

create policy "avatars are public"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'avatars');
create policy "users upload their own avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);
create policy "users replace their own avatar"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text)
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);
create policy "users delete their own avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

-- Phase 10: bounded, explicitly selected cloud snapshots.
-- Existing chat tables, auth configuration and local data are untouched.
begin;
create table public.studio_project_backups (
  user_id uuid not null references auth.users(id) on delete cascade,
  slot smallint not null check (slot between 1 and 5),
  revision uuid not null default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60 and btrim(name) <> ''),
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, slot),
  constraint studio_backup_payload_size check (octet_length(payload::text) <= 750000),
  constraint studio_backup_payload_shape check (
    jsonb_typeof(payload) = 'object'
    and payload ?& array['files','buildMemory']
    and (payload - array['files','buildMemory']) = '{}'::jsonb
    and jsonb_typeof(payload->'files') = 'object'
    and jsonb_typeof(payload->'buildMemory') = 'array'
    and payload->'files' <> '{}'::jsonb
    and not jsonb_path_exists(payload, '$.files.* ? (@.type() != "string")')
    and jsonb_array_length(jsonb_path_query_array(payload, '$.files.*')) between 1 and 300
    and jsonb_array_length(payload->'buildMemory') in (0,2,4,6)
  )
);
alter table public.studio_project_backups enable row level security;
revoke all on public.studio_project_backups from public, anon, authenticated;
grant select, insert, update, delete on public.studio_project_backups to authenticated;
-- Prevent ownership/slot changes through a direct update: grant only mutable columns.
revoke update on public.studio_project_backups from authenticated;
grant update (revision,name,payload,updated_at) on public.studio_project_backups to authenticated;
create policy studio_backup_read on public.studio_project_backups for select to authenticated
  using ((select auth.uid()) = user_id and coalesce((select auth.jwt()->>'is_anonymous'),'true') = 'false');
create policy studio_backup_create on public.studio_project_backups for insert to authenticated
  with check ((select auth.uid()) = user_id and coalesce((select auth.jwt()->>'is_anonymous'),'true') = 'false');
create policy studio_backup_update on public.studio_project_backups for update to authenticated
  using ((select auth.uid()) = user_id and coalesce((select auth.jwt()->>'is_anonymous'),'true') = 'false')
  with check ((select auth.uid()) = user_id and coalesce((select auth.jwt()->>'is_anonymous'),'true') = 'false');
create policy studio_backup_delete on public.studio_project_backups for delete to authenticated
  using ((select auth.uid()) = user_id and coalesce((select auth.jwt()->>'is_anonymous'),'true') = 'false');
commit;

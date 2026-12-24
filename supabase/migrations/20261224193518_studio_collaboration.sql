-- Phase 16: additive private shared-project snapshots.
-- No browser role may access these tables or RPC directly. The existing
-- server endpoint validates the current Supabase identity, ban and quota,
-- then calls this SECURITY INVOKER RPC with that identity (never request data).
begin;
create table public.studio_collab_projects (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60 and btrim(name) <> ''),
  files jsonb not null,
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  constraint studio_collab_files_size check (octet_length(files::text) <= 750000),
  constraint studio_collab_files_shape check (
    jsonb_typeof(files) = 'object'
    and files <> '{}'::jsonb
    and not jsonb_path_exists(files, '$.* ? (@.type() != "string")')
    and jsonb_array_length(jsonb_path_query_array(files, '$.*')) between 1 and 300
  )
);
create index studio_collab_owner_idx on public.studio_collab_projects(owner_id);
create table public.studio_collab_members (
  project_id uuid not null references public.studio_collab_projects(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('viewer','editor')),
  state text not null default 'pending' check (state in ('pending','active')),
  primary key (project_id, member_id)
);
create index studio_collab_member_idx on public.studio_collab_members(member_id);
alter table public.studio_collab_projects enable row level security;
alter table public.studio_collab_members enable row level security;
-- Supabase project defaults vary. Explicitly revoke existing automatic grants.
revoke all on public.studio_collab_projects,public.studio_collab_members from public,anon,authenticated,service_role;
grant select,insert on public.studio_collab_projects to service_role;
grant update (name,files,revision,updated_at) on public.studio_collab_projects to service_role;
grant select,insert,delete on public.studio_collab_members to service_role;
grant update (state) on public.studio_collab_members to service_role;

create function public.studio_collab(
  p_actor uuid,p_action text,p_project uuid,p_revision uuid,p_member uuid,
  p_role text,p_name text,p_files jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  shared public.studio_collab_projects%rowtype;
  membership public.studio_collab_members%rowtype;
  access_role text;
  access_state text;
  summary jsonb;
  count_rows integer;
  rows jsonb;
begin
  if p_actor is null or p_action is null then return jsonb_build_object('error','invalid'); end if;
  if p_action = 'list' then
    select coalesce(jsonb_agg(listed.row_json order by listed.changed desc,listed.id),'[]'::jsonb) into rows
    from (
      select p.id,p.updated_at as changed,jsonb_build_object(
        'id',p.id,'owner',p.owner_id,'name',p.name,'revision',p.revision,'role','owner','state','active','updatedAt',p.updated_at
      ) as row_json
      from public.studio_collab_projects p where p.owner_id=p_actor
      union all
      select p.id,p.updated_at as changed,jsonb_build_object(
        'id',p.id,'owner',p.owner_id,'name',p.name,'revision',p.revision,'role',m.role,'state',m.state,'updatedAt',p.updated_at
      ) as row_json
      from public.studio_collab_members m join public.studio_collab_projects p on p.id=m.project_id
      where m.member_id=p_actor and p.owner_id<>p_actor
    ) listed;
    return jsonb_build_object('projects',rows);
  end if;
  if p_project is null then return jsonb_build_object('error','invalid'); end if;
  if p_action = 'create' then
    if p_name is null or p_files is null then return jsonb_build_object('error','invalid'); end if;
    -- Serialize creates for a single owner to enforce the storage cap even if
    -- separate browser tabs submit simultaneous requests.
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text,61601));
    select count(*) into count_rows from public.studio_collab_projects where owner_id=p_actor;
    if count_rows>=5 then return jsonb_build_object('error','limit'); end if;
    begin
      insert into public.studio_collab_projects(id,owner_id,name,files) values(p_project,p_actor,p_name,p_files) returning * into shared;
    exception when unique_violation then
      return jsonb_build_object('error','unavailable');
    when check_violation or foreign_key_violation or not_null_violation then
      return jsonb_build_object('error','invalid');
    end;
    return jsonb_build_object('project',jsonb_build_object('id',shared.id,'owner',shared.owner_id,'name',shared.name,'revision',shared.revision,'role','owner','state','active','updatedAt',shared.updated_at));
  end if;
  -- Serialize membership transitions, revocations, and revision writes on
  -- the same project. Authorization is checked after the lock is acquired.
  select * into shared from public.studio_collab_projects where id=p_project for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  if shared.owner_id=p_actor then
    access_role:='owner'; access_state:='active';
  else
    select * into membership from public.studio_collab_members where project_id=p_project and member_id=p_actor;
    if not found then return jsonb_build_object('error','unavailable'); end if;
    access_role:=membership.role; access_state:=membership.state;
  end if;

  if p_action = 'accept' then
    if access_role='owner' or access_state<>'pending' then return jsonb_build_object('error','unavailable'); end if;
    update public.studio_collab_members set state='active' where project_id=p_project and member_id=p_actor;
    return jsonb_build_object('ok',true);
  elsif p_action = 'decline' or p_action = 'leave' then
    if access_role='owner' or (p_action='decline' and access_state<>'pending') or (p_action='leave' and access_state<>'active') then return jsonb_build_object('error','unavailable'); end if;
    delete from public.studio_collab_members where project_id=p_project and member_id=p_actor;
    return jsonb_build_object('ok',true);
  end if;
  if access_state<>'active' then return jsonb_build_object('error','unavailable'); end if;

  if p_action = 'read' then
    if p_revision is null or p_revision<>shared.revision then return jsonb_build_object('error','conflict'); end if;
    summary:=jsonb_build_object('id',shared.id,'owner',shared.owner_id,'name',shared.name,'revision',shared.revision,'role',access_role,'state',access_state,'updatedAt',shared.updated_at);
    return jsonb_build_object('project',summary,'files',shared.files);
  elsif p_action = 'publish' then
    if access_role not in ('owner','editor') then return jsonb_build_object('error','forbidden'); end if;
    if p_revision is null or p_revision<>shared.revision then return jsonb_build_object('error','conflict'); end if;
    if p_name is null or p_files is null then return jsonb_build_object('error','invalid'); end if;
    begin
      update public.studio_collab_projects set name=p_name,files=p_files,revision=gen_random_uuid(),updated_at=now()
        where id=p_project and revision=p_revision returning * into shared;
      if not found then return jsonb_build_object('error','conflict'); end if;
    exception when check_violation or not_null_violation then return jsonb_build_object('error','invalid');
    end;
    return jsonb_build_object('project',jsonb_build_object('id',shared.id,'owner',shared.owner_id,'name',shared.name,'revision',shared.revision,'role',access_role,'state',access_state,'updatedAt',shared.updated_at));
  end if;
  if access_role<>'owner' then return jsonb_build_object('error','forbidden'); end if;
  if p_action = 'members' then
    select coalesce(jsonb_agg(jsonb_build_object('id',member_id,'role',role,'state',state) order by member_id),'[]'::jsonb) into rows
      from public.studio_collab_members where project_id=p_project;
    return jsonb_build_object('members',rows);
  elsif p_action = 'invite' then
    if p_member is null or p_member=p_actor or p_role is null or p_role not in ('viewer','editor') then return jsonb_build_object('error','invalid'); end if;
    if exists(select 1 from public.studio_collab_members where project_id=p_project and member_id=p_member) then return jsonb_build_object('error','duplicate'); end if;
    select count(*) into count_rows from public.studio_collab_members where project_id=p_project;
    if count_rows>=8 then return jsonb_build_object('error','limit'); end if;
    -- Prevent an invitation flood against one recipient across many projects.
    perform pg_advisory_xact_lock(hashtextextended(p_member::text,61602));
    select count(*) into count_rows from public.studio_collab_members where member_id=p_member;
    if count_rows>=40 then return jsonb_build_object('error','limit'); end if;
    begin
      insert into public.studio_collab_members(project_id,member_id,role) values(p_project,p_member,p_role);
    exception when foreign_key_violation or check_violation then return jsonb_build_object('error','unavailable');
    when unique_violation then return jsonb_build_object('error','duplicate');
    end;
    return jsonb_build_object('ok',true);
  elsif p_action = 'revoke' then
    if p_member is null or p_member=p_actor then return jsonb_build_object('error','invalid'); end if;
    delete from public.studio_collab_members where project_id=p_project and member_id=p_member;
    if not found then return jsonb_build_object('error','unavailable'); end if;
    return jsonb_build_object('ok',true);
  elsif p_action = 'revoke_all' then
    delete from public.studio_collab_members where project_id=p_project;
    return jsonb_build_object('ok',true);
  end if;
  return jsonb_build_object('error','invalid');
end;
$$;
revoke all on function public.studio_collab(uuid,text,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.studio_collab(uuid,text,uuid,uuid,uuid,text,text,jsonb) to service_role;
-- Existing backup and chat tables, storage configuration, and auth untouched.
commit;

-- Phase 17: team workspace access to explicitly linked private shared projects.
-- No project files copied into a team, no direct browser grants, no raw broadcast.
-- Run only after studio_collaboration migration. All changes additive.
begin;
create table public.studio_teams (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60 and btrim(name) <> ''),
  updated_at timestamptz not null default now()
);
create index studio_teams_owner_idx on public.studio_teams(owner_id);
create table public.studio_team_members (
  team_id uuid not null references public.studio_teams(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('viewer','editor')),
  state text not null default 'pending' check (state in ('pending','active')),
  primary key(team_id,member_id)
);
create index studio_team_member_idx on public.studio_team_members(member_id);
create table public.studio_team_projects (
  team_id uuid not null references public.studio_teams(id) on delete cascade,
  project_id uuid not null references public.studio_collab_projects(id) on delete cascade,
  primary key(team_id,project_id),
  unique(project_id)
);
-- Opt-in transient presence. Scope differentiates direct shares from a team;
-- only a verified member can update its own presence. Counts filter membership
-- again every time, so revoked accounts cannot see or contribute presence.
create table public.studio_live_presence (
  scope_key text not null check (char_length(scope_key) between 6 and 41),
  project_id uuid not null references public.studio_collab_projects(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  last_seen timestamptz not null default now(),
  primary key(scope_key,project_id,actor_id)
);
alter table public.studio_teams enable row level security;
alter table public.studio_team_members enable row level security;
alter table public.studio_team_projects enable row level security;
alter table public.studio_live_presence enable row level security;
revoke all on public.studio_teams,public.studio_team_members,public.studio_team_projects,public.studio_live_presence from public,anon,authenticated,service_role;
grant select,insert on public.studio_teams to service_role;
grant update(name,updated_at) on public.studio_teams to service_role;
grant select,insert,delete on public.studio_team_members to service_role;
grant update(state) on public.studio_team_members to service_role;
grant select,insert,delete on public.studio_team_projects to service_role;
grant select,insert,delete on public.studio_live_presence to service_role;
grant update(last_seen) on public.studio_live_presence to service_role;

create function public.studio_team(
 p_actor uuid,p_action text,p_team uuid,p_project uuid,p_revision uuid,p_member uuid,p_role text,p_name text,p_files jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 t public.studio_teams%rowtype;
 m public.studio_team_members%rowtype;
 p public.studio_collab_projects%rowtype;
 access_role text;
 access_state text;
 rows jsonb;
 total integer;
 summary jsonb;
begin
 if p_actor is null or p_action is null then return jsonb_build_object('error','invalid'); end if;
 if p_action='list' then
   select coalesce(jsonb_agg(q.item order by q.changed desc,q.id),'[]'::jsonb) into rows from (
    select s.id,s.updated_at as changed,jsonb_build_object('id',s.id,'owner',s.owner_id,'name',s.name,'role','owner','state','active','updatedAt',s.updated_at) as item
      from public.studio_teams s where s.owner_id=p_actor
    union all
    select s.id,s.updated_at,jsonb_build_object('id',s.id,'owner',s.owner_id,'name',s.name,'role',sm.role,'state',sm.state,'updatedAt',s.updated_at)
      from public.studio_team_members sm join public.studio_teams s on sm.team_id=s.id where sm.member_id=p_actor and s.owner_id<>p_actor
   ) q;
   return jsonb_build_object('teams',rows);
 end if;
 if p_team is null then return jsonb_build_object('error','invalid'); end if;
 if p_action='create' then
   if p_name is null then return jsonb_build_object('error','invalid'); end if;
   perform pg_advisory_xact_lock(hashtextextended(p_actor::text,61701));
   select count(*) into total from public.studio_teams where owner_id=p_actor;
   if total>=3 then return jsonb_build_object('error','limit'); end if;
   begin
    insert into public.studio_teams(id,owner_id,name) values(p_team,p_actor,p_name) returning * into t;
   exception when unique_violation then return jsonb_build_object('error','unavailable');
   when foreign_key_violation or check_violation or not_null_violation then return jsonb_build_object('error','invalid');
   end;
   return jsonb_build_object('team',jsonb_build_object('id',t.id,'owner',t.owner_id,'name',t.name,'role','owner','state','active','updatedAt',t.updated_at));
 end if;
 -- Lock team before project for inherited access, membership and link transitions.
 select * into t from public.studio_teams where id=p_team for update;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 if t.owner_id=p_actor then access_role:='owner';access_state:='active';
 else
  select * into m from public.studio_team_members where team_id=p_team and member_id=p_actor;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  access_role:=m.role;access_state:=m.state;
 end if;
 if p_action='accept' then
  if access_role='owner' or access_state<>'pending' then return jsonb_build_object('error','unavailable'); end if;
  update public.studio_team_members set state='active' where team_id=p_team and member_id=p_actor;
  return jsonb_build_object('ok',true);
 elsif p_action in ('decline','leave') then
  if access_role='owner' or (p_action='decline' and access_state<>'pending') or (p_action='leave' and access_state<>'active') then return jsonb_build_object('error','unavailable'); end if;
  delete from public.studio_team_members where team_id=p_team and member_id=p_actor;
  return jsonb_build_object('ok',true);
 end if;
 if access_state<>'active' then return jsonb_build_object('error','unavailable'); end if;

 if p_action='projects' then
  select coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'team',p_team,'owner',sp.owner_id,'name',sp.name,'revision',sp.revision,'role',access_role,'updatedAt',sp.updated_at) order by sp.updated_at desc,sp.id),'[]'::jsonb) into rows
   from public.studio_team_projects l join public.studio_collab_projects sp on sp.id=l.project_id
   where l.team_id=p_team and sp.owner_id=t.owner_id;
  return jsonb_build_object('projects',rows);
 elsif p_action in ('read','publish') then
  if p_project is null then return jsonb_build_object('error','invalid'); end if;
  if not exists(select 1 from public.studio_team_projects where team_id=p_team and project_id=p_project) then return jsonb_build_object('error','unavailable'); end if;
  select * into p from public.studio_collab_projects where id=p_project and owner_id=t.owner_id for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  if p_action='publish' and access_role not in ('owner','editor') then return jsonb_build_object('error','forbidden'); end if;
  if p_revision is null or p_revision<>p.revision then return jsonb_build_object('error','conflict'); end if;
  if p_action='publish' then
   if p_name is null or p_name<>p.name or p_files is null then return jsonb_build_object('error','invalid'); end if;
   begin
    -- Team edits preserve the shared project name; only direct owner workflow
    -- manages it. Both workflows CAS on the very same revision.
    update public.studio_collab_projects set files=p_files,revision=gen_random_uuid(),updated_at=now()
      where id=p_project and revision=p_revision returning * into p;
    if not found then return jsonb_build_object('error','conflict'); end if;
   exception when check_violation or not_null_violation then return jsonb_build_object('error','invalid'); end;
  end if;
  summary:=jsonb_build_object('id',p.id,'team',p_team,'owner',p.owner_id,'name',p.name,'revision',p.revision,'role',access_role,'updatedAt',p.updated_at);
  if p_action='read' then return jsonb_build_object('project',summary,'files',p.files); end if;
  return jsonb_build_object('project',summary);
 end if;
 if access_role<>'owner' then return jsonb_build_object('error','forbidden'); end if;
 if p_action='members' then
  select coalesce(jsonb_agg(jsonb_build_object('id',member_id,'role',role,'state',state) order by member_id),'[]'::jsonb) into rows from public.studio_team_members where team_id=p_team;
  return jsonb_build_object('members',rows);
 elsif p_action='invite' then
  if p_member is null or p_member=p_actor or p_role is null or p_role not in ('viewer','editor') then return jsonb_build_object('error','invalid'); end if;
  if exists(select 1 from public.studio_team_members where team_id=p_team and member_id=p_member) then return jsonb_build_object('error','duplicate'); end if;
  select count(*) into total from public.studio_team_members where team_id=p_team;
  if total>=8 then return jsonb_build_object('error','limit'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_member::text,61702));
  select count(*) into total from public.studio_team_members where member_id=p_member;
  if total>=20 then return jsonb_build_object('error','limit'); end if;
  begin
   insert into public.studio_team_members(team_id,member_id,role) values(p_team,p_member,p_role);
  exception when foreign_key_violation or check_violation then return jsonb_build_object('error','unavailable');
  when unique_violation then return jsonb_build_object('error','duplicate'); end;
 elsif p_action='revoke' then
  if p_member is null or p_member=p_actor then return jsonb_build_object('error','invalid'); end if;
  delete from public.studio_team_members where team_id=p_team and member_id=p_member;
  if not found then return jsonb_build_object('error','unavailable'); end if;
 elsif p_action='revoke_all' then
  delete from public.studio_team_members where team_id=p_team;
 elsif p_action='link' then
  if p_project is null then return jsonb_build_object('error','invalid'); end if;
  -- Owner explicitly links an already-reviewed shared snapshot. A foreign
  -- direct share, even with editor role, cannot be attached to this team.
  select * into p from public.studio_collab_projects where id=p_project and owner_id=p_actor for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  -- Confirm the exact shared revision selected in the owner's review of
  -- the link. Later explicitly published revisions inherit team access.
  if p_revision is null or p_revision<>p.revision then return jsonb_build_object('error','conflict'); end if;
  select count(*) into total from public.studio_team_projects where team_id=p_team;
  if total>=5 then return jsonb_build_object('error','limit'); end if;
  begin
   insert into public.studio_team_projects(team_id,project_id) values(p_team,p_project);
  exception when unique_violation then return jsonb_build_object('error','duplicate'); end;
 elsif p_action='unlink' then
  if p_project is null then return jsonb_build_object('error','invalid'); end if;
  delete from public.studio_team_projects where team_id=p_team and project_id=p_project;
  if not found then return jsonb_build_object('error','unavailable'); end if;
 elsif p_action='rename' then
  if p_name is null then return jsonb_build_object('error','invalid'); end if;
  begin
   update public.studio_teams set name=p_name,updated_at=now() where id=p_team;
  exception when check_violation then return jsonb_build_object('error','invalid'); end;
 else return jsonb_build_object('error','invalid');
 end if;
 update public.studio_teams set updated_at=now() where id=p_team;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.studio_team(uuid,text,uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.studio_team(uuid,text,uuid,uuid,uuid,uuid,text,text,jsonb) to service_role;

create function public.studio_live(p_actor uuid,p_scope text,p_team uuid,p_project uuid)
 returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 t public.studio_teams%rowtype;
 p public.studio_collab_projects%rowtype;
 access_role text;
 scope_ref text;
 active_count integer;
begin
 if p_actor is null or p_project is null or p_scope is null or p_scope not in ('direct','team') then return jsonb_build_object('error','invalid'); end if;
 if p_scope='team' then
  if p_team is null then return jsonb_build_object('error','invalid'); end if;
  select * into t from public.studio_teams where id=p_team for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  if t.owner_id=p_actor then access_role:='owner';
  else select role into access_role from public.studio_team_members where team_id=p_team and member_id=p_actor and state='active'; end if;
  if access_role is null or not exists(select 1 from public.studio_team_projects where team_id=p_team and project_id=p_project) then return jsonb_build_object('error','unavailable'); end if;
  select * into p from public.studio_collab_projects where id=p_project and owner_id=t.owner_id for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  scope_ref:='team:'||p_team::text;
 else
  if p_team is not null then return jsonb_build_object('error','invalid'); end if;
  select * into p from public.studio_collab_projects where id=p_project for update;
  if not found then return jsonb_build_object('error','unavailable'); end if;
  if p.owner_id=p_actor then access_role:='owner';
  else select role into access_role from public.studio_collab_members where project_id=p_project and member_id=p_actor and state='active'; end if;
  if access_role is null then return jsonb_build_object('error','unavailable'); end if;
  scope_ref:='direct';
 end if;
 -- Presence is transient metadata, not a persistent collaboration history.
 delete from public.studio_live_presence where scope_key=scope_ref and project_id=p_project and last_seen<now()-interval '25 seconds';
 insert into public.studio_live_presence(scope_key,project_id,actor_id) values(scope_ref,p_project,p_actor)
   on conflict(scope_key,project_id,actor_id) do update set last_seen=now();
 if p_scope='team' then
  select count(*) into active_count from public.studio_live_presence l where l.scope_key=scope_ref and l.project_id=p_project and
   (l.actor_id=t.owner_id or exists(select 1 from public.studio_team_members m where m.team_id=p_team and m.member_id=l.actor_id and m.state='active'));
 else
  select count(*) into active_count from public.studio_live_presence l where l.scope_key=scope_ref and l.project_id=p_project and
   (l.actor_id=p.owner_id or exists(select 1 from public.studio_collab_members m where m.project_id=p_project and m.member_id=l.actor_id and m.state='active'));
 end if;
 return jsonb_build_object('projectId',p.id,'teamId',p_team,'scope',p_scope,'revision',p.revision,'role',access_role,'activeCount',active_count);
end $$;
revoke all on function public.studio_live(uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.studio_live(uuid,text,uuid,uuid) to service_role;
commit;

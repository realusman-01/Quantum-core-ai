-- Isolated synthetic accounts and rows. Run as database owner in a disposable
-- local test database, never on the production project. Roll back every row.
begin;
insert into auth.users(id,email) values
 ('c1600000-0000-4000-8000-000000000001','collab-owner@example.invalid'),
 ('c1600000-0000-4000-8000-000000000002','collab-editor@example.invalid'),
 ('c1600000-0000-4000-8000-000000000003','collab-viewer@example.invalid'),
 ('c1600000-0000-4000-8000-000000000004','collab-outsider@example.invalid');
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.studio_collab_projects'::regclass) or not (select relrowsecurity from pg_class where oid='public.studio_collab_members'::regclass) then raise exception 'RLS missing'; end if;
  if has_table_privilege('anon','public.studio_collab_projects','select') or has_table_privilege('authenticated','public.studio_collab_projects','select,insert,update,delete') then raise exception 'client direct project table access'; end if;
  if has_table_privilege('anon','public.studio_collab_members','select') or has_table_privilege('authenticated','public.studio_collab_members','select,insert,update,delete') then raise exception 'client direct member table access'; end if;
  if has_function_privilege('anon','public.studio_collab(uuid,text,uuid,uuid,uuid,text,text,jsonb)','execute') or has_function_privilege('authenticated','public.studio_collab(uuid,text,uuid,uuid,uuid,text,text,jsonb)','execute') then raise exception 'client RPC impersonation path'; end if;
end $$;
set local role authenticated;
do $$
begin
  begin perform public.studio_collab('c1600000-0000-4000-8000-000000000001','list',null,null,null,null,null,null);
    raise exception 'client RPC callable';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.studio_collab_projects;
    raise exception 'direct project table readable';
  exception when insufficient_privilege then null; end;
end $$;
set local role service_role;
do $$
declare
  a uuid:='c1600000-0000-4000-8000-000000000001';
  b uuid:='c1600000-0000-4000-8000-000000000002';
  c uuid:='c1600000-0000-4000-8000-000000000003';
  d uuid:='c1600000-0000-4000-8000-000000000004';
  p uuid:='c1600000-0000-4000-8000-000000000010';
  r uuid; next_r uuid; res jsonb; i integer;
begin
  res:=public.studio_collab(a,'create',p,null,null,null,'Synthetic project','{"index.html":"first"}');
  if res->'project'->>'role' is distinct from 'owner' or res->'project' is null then raise exception 'create failed: %',res; end if;
  r:=(res->'project'->>'revision')::uuid;
  if jsonb_array_length(public.studio_collab(d,'list',null,null,null,null,null,null)->'projects') is distinct from 0 then raise exception 'outsider list leak'; end if;
  if public.studio_collab(d,'read',p,r,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'outsider read leak'; end if;
  if public.studio_collab(d,'accept',p,null,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'uninvited acceptance'; end if;
  if public.studio_collab(a,'invite',p,null,b,'editor',null,null)->>'ok' is distinct from 'true' then raise exception 'editor invite failed'; end if;
  if public.studio_collab(a,'invite',p,null,c,'viewer',null,null)->>'ok' is distinct from 'true' then raise exception 'viewer invite failed'; end if;
  res:=public.studio_collab(b,'list',null,null,null,null,null,null);
  if res->'projects'->0->>'state' is distinct from 'pending' or res->'projects'->0 ? 'files' then raise exception 'pending list unexpected'; end if;
  if public.studio_collab(b,'read',p,r,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'pending leak'; end if;
  if public.studio_collab(b,'publish',p,r,null,null,'Bad','{"a":"bad"}')->>'error' is distinct from 'unavailable' then raise exception 'pending write'; end if;
  if public.studio_collab(d,'accept',p,null,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'recipient confusion'; end if;
  if public.studio_collab(b,'accept',p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'editor accept failed'; end if;
  if public.studio_collab(c,'accept',p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'viewer accept failed'; end if;
  res:=public.studio_collab(b,'read',p,r,null,null,null,null);
  if res->'files'->>'index.html' is distinct from 'first' then raise exception 'editor read failed'; end if;
  if public.studio_collab(c,'publish',p,r,null,null,'Bad','{"a":"bad"}')->>'error' is distinct from 'forbidden' then raise exception 'viewer write'; end if;
  if public.studio_collab(b,'invite',p,null,d,'viewer',null,null)->>'error' is distinct from 'forbidden' then raise exception 'editor invites'; end if;
  if public.studio_collab(b,'revoke',p,null,c,null,null,null)->>'error' is distinct from 'forbidden' then raise exception 'editor revokes'; end if;
  if public.studio_collab(b,'members',p,null,null,null,null,null)->>'error' is distinct from 'forbidden' then raise exception 'editor sees membership'; end if;
  res:=public.studio_collab(b,'publish',p,r,null,null,'Synthetic project','{"index.html":"second"}');
  next_r:=(res->'project'->>'revision')::uuid;
  if next_r is null or next_r=r then raise exception 'editor CAS did not advance'; end if;
  if public.studio_collab(a,'publish',p,r,null,null,'Old','{"index.html":"stale"}')->>'error' is distinct from 'conflict' then raise exception 'stale publish succeeded'; end if;
  if public.studio_collab(c,'read',p,r,null,null,null,null)->>'error' is distinct from 'conflict' then raise exception 'stale read succeeded'; end if;
  if public.studio_collab(a,'publish',p,next_r,null,null,'Malformed','{"index.html":123}')->>'error' is distinct from 'invalid' then raise exception 'non-string payload accepted'; end if;
  if public.studio_collab(a,'publish',p,next_r,null,null,'Oversized',jsonb_build_object('x',repeat('x',750001)))->>'error' is distinct from 'invalid' then raise exception 'oversized payload accepted'; end if;
  res:=public.studio_collab(a,'read',p,next_r,null,null,null,null);
  if res->'files'->>'index.html' is distinct from 'second' then raise exception 'failed writes changed files'; end if;
  if public.studio_collab(a,'revoke',p,null,b,null,null,null)->>'ok' is distinct from 'true' then raise exception 'revoke failed'; end if;
  if public.studio_collab(b,'read',p,next_r,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'revoked user can read'; end if;
  if public.studio_collab(b,'publish',p,next_r,null,null,'Bad','{"a":"bad"}')->>'error' is distinct from 'unavailable' then raise exception 'revoked editor can write'; end if;
  if public.studio_collab(a,'revoke_all',p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'revoke all failed'; end if;
  if public.studio_collab(c,'read',p,next_r,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'revoke all failed to deny'; end if;
  if public.studio_collab(a,'read',p,next_r,null,null,null,null)->'files'->>'index.html' is distinct from 'second' then raise exception 'owner files lost'; end if;
  if public.studio_collab(a,'invite',p,null,b,'viewer',null,null)->>'ok' is distinct from 'true' then raise exception 'reinvite failed'; end if;
  if public.studio_collab(b,'decline',p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'decline failed'; end if;
  if public.studio_collab(b,'accept',p,null,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'declined invite remains'; end if;
  for i in 1..4 loop
    if public.studio_collab(a,'create',gen_random_uuid(),null,null,null,'Synthetic cap','{"index.html":"safe"}')->'project' is null then raise exception 'create under cap failed'; end if;
  end loop;
  if public.studio_collab(a,'create',gen_random_uuid(),null,null,null,'Too many','{"index.html":"safe"}')->>'error' is distinct from 'limit' then raise exception 'owner project cap failed'; end if;
end $$;
reset role;
select 'Synthetic collaboration database privileges, membership, revocation, limits and CAS: PASS' as result;
rollback;

-- Disposable local PostgreSQL/Supabase only. Synthetic account rows roll back.
begin;
insert into auth.users(id,email) values
 ('a1700000-0000-4000-8000-000000000001','team-a@example.invalid'),
 ('b1700000-0000-4000-8000-000000000002','team-b@example.invalid'),
 ('c1700000-0000-4000-8000-000000000003','team-c@example.invalid'),
 ('d1700000-0000-4000-8000-000000000004','team-d@example.invalid');
do $$
declare tab text; role_name text;
begin
 foreach tab in array array['studio_teams','studio_team_members','studio_team_projects','studio_live_presence'] loop
  if not (select relrowsecurity from pg_class where oid=('public.'||tab)::regclass) then raise exception 'RLS missing'; end if;
  foreach role_name in array array['anon','authenticated'] loop
   if has_table_privilege(role_name,'public.'||tab,'select,insert,update,delete') then raise exception 'Direct table privilege: % %',role_name,tab; end if;
  end loop;
 end loop;
 foreach role_name in array array['anon','authenticated'] loop
  if has_function_privilege(role_name,'public.studio_team(uuid,text,uuid,uuid,uuid,uuid,text,text,jsonb)','execute') or has_function_privilege(role_name,'public.studio_live(uuid,text,uuid,uuid)','execute') then raise exception 'Direct RPC privilege'; end if;
 end loop;
end $$;
set local role authenticated;
do $$ begin
 begin perform public.studio_live('a1700000-0000-4000-8000-000000000001','direct',null,'a1700000-0000-4000-8000-000000000010');raise exception 'unauthorized call';exception when insufficient_privilege then null;end;
 begin perform 1 from public.studio_live_presence;raise exception 'presence direct leakage';exception when insufficient_privilege then null;end;
end $$;
set local role service_role;
do $$
declare
 a uuid:='a1700000-0000-4000-8000-000000000001';b uuid:='b1700000-0000-4000-8000-000000000002';c uuid:='c1700000-0000-4000-8000-000000000003';d uuid:='d1700000-0000-4000-8000-000000000004';
 t uuid:='a1700000-0000-4000-8000-000000000020';u uuid:='d1700000-0000-4000-8000-000000000021';
 p uuid:='a1700000-0000-4000-8000-000000000010';q uuid:='d1700000-0000-4000-8000-000000000011';
 rev uuid;newrev uuid;otherrev uuid;res jsonb;
begin
 res:=public.studio_collab(a,'create',p,null,null,null,'Shared A','{"index.html":"old"}');rev:=(res->'project'->>'revision')::uuid;
 res:=public.studio_collab(d,'create',q,null,null,null,'Private D','{"index.html":"D only"}');otherrev:=(res->'project'->>'revision')::uuid;
 if rev is null or otherrev is null then raise exception 'share setup'; end if;
 if public.studio_team(a,'create',t,null,null,null,null,'Team A',null)->'team'->>'role' is distinct from 'owner' then raise exception 'team create'; end if;
 if public.studio_team(d,'create',u,null,null,null,null,'Team D',null)->'team'->>'role' is distinct from 'owner' then raise exception 'foreign create'; end if;
 if public.studio_team(a,'link',t,q,otherrev,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'foreign share linked'; end if;
 if public.studio_team(d,'link',u,q,otherrev,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'foreign link'; end if;
 if public.studio_team(a,'link',t,p,gen_random_uuid(),null,null,null,null)->>'error' is distinct from 'conflict' then raise exception 'stale link accepted'; end if;
 if public.studio_team(a,'link',t,p,rev,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'owner link'; end if;
 if public.studio_team(a,'invite',t,null,null,b,'editor',null,null)->>'ok' is distinct from 'true' then raise exception 'invite'; end if;
 if public.studio_team(a,'invite',t,null,null,c,'viewer',null,null)->>'ok' is distinct from 'true' then raise exception 'invite viewer'; end if;
 if public.studio_team(b,'projects',t,null,null,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'pending sees project metadata'; end if;
 if public.studio_live(b,'team',t,p)->>'error' is distinct from 'unavailable' then raise exception 'pending sees live'; end if;
 if public.studio_team(d,'accept',t,null,null,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'wrong recipient accepts'; end if;
 if public.studio_team(b,'accept',t,null,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'editor accept'; end if;
 if public.studio_team(c,'accept',t,null,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'viewer accept'; end if;
 if public.studio_team(b,'read',u,q,otherrev,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'cross team read'; end if;
 if public.studio_team(b,'read',t,q,otherrev,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'foreign project via valid team'; end if;
 if public.studio_live(b,'team',t,q)->>'error' is distinct from 'unavailable' then raise exception 'foreign project presence'; end if;
 if public.studio_live(b,'direct',null,p)->>'error' is distinct from 'unavailable' then raise exception 'team access leaks to direct'; end if;
 if public.studio_team(b,'members',t,null,null,null,null,null,null)->>'error' is distinct from 'forbidden' then raise exception 'editor lists membership'; end if;
 if public.studio_team(b,'invite',t,null,null,d,'editor',null,null)->>'error' is distinct from 'forbidden' then raise exception 'editor invites'; end if;
 if public.studio_team(c,'publish',t,p,rev,null,null,'Shared A','{"index.html":"bad"}')->>'error' is distinct from 'forbidden' then raise exception 'viewer edits'; end if;
 res:=public.studio_team(b,'read',t,p,rev,null,null,null,null);
 if res->'files'->>'index.html' is distinct from 'old' then raise exception 'team read'; end if;
 if public.studio_live(a,'team',t,p)->>'activeCount' is distinct from '1' then raise exception 'first active count'; end if;
 if public.studio_live(b,'team',t,p)->>'activeCount' is distinct from '2' then raise exception 'second active count'; end if;
 res:=public.studio_team(b,'publish',t,p,rev,null,null,'Shared A','{"index.html":"new"}');newrev:=(res->'project'->>'revision')::uuid;
 if newrev is null or newrev=rev then raise exception 'no new revision'; end if;
 if public.studio_collab(a,'publish',p,rev,null,null,'Shared A','{"index.html":"stale"}')->>'error' is distinct from 'conflict' then raise exception 'direct stale write'; end if;
 if public.studio_team(c,'read',t,p,rev,null,null,null,null)->>'error' is distinct from 'conflict' then raise exception 'stale team read'; end if;
 res:=public.studio_live(a,'team',t,p);
 if res->>'revision' is distinct from newrev::text or res ? 'files' or res ? 'members' then raise exception 'live revision metadata'; end if;
 if public.studio_collab(a,'invite',p,null,b,'viewer',null,null)->>'ok' is distinct from 'true' or public.studio_collab(b,'accept',p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'separate direct grant'; end if;
 if public.studio_team(a,'revoke',t,null,null,b,null,null,null)->>'ok' is distinct from 'true' then raise exception 'team revoke'; end if;
 if public.studio_live(b,'team',t,p)->>'error' is distinct from 'unavailable' or public.studio_team(b,'read',t,p,newrev,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'revoked access retained'; end if;
 if public.studio_live(a,'team',t,p)->>'activeCount' is distinct from '1' then raise exception 'revoked presence retained'; end if;
 if public.studio_collab(b,'read',p,newrev,null,null,null,null)->'files'->>'index.html' is distinct from 'new' then raise exception 'independent grant lost'; end if;
 if public.studio_live(b,'direct',null,p)->>'role' is distinct from 'viewer' then raise exception 'separate direct presence lost'; end if;
 if public.studio_team(a,'unlink',t,p,null,null,null,null,null)->>'ok' is distinct from 'true' then raise exception 'unlink'; end if;
 if public.studio_live(c,'team',t,p)->>'error' is distinct from 'unavailable' then raise exception 'unlinked live access'; end if;
 if public.studio_team(c,'read',t,p,newrev,null,null,null,null)->>'error' is distinct from 'unavailable' then raise exception 'unlinked file access'; end if;
 if public.studio_collab(a,'read',p,newrev,null,null,null,null)->'files'->>'index.html' is distinct from 'new' then raise exception 'unlink damaged private share'; end if;
 if public.studio_team(a,'rename',t,null,null,null,null,'Renamed team',null)->>'ok' is distinct from 'true' then raise exception 'rename'; end if;
end $$;
-- Force a presence entry past its permitted TTL and check count refresh.
update public.studio_live_presence set last_seen=now()-interval '40 seconds' where scope_key='direct';
do $$ begin
 if public.studio_live('a1700000-0000-4000-8000-000000000001','direct',null,'a1700000-0000-4000-8000-000000000010')->>'activeCount' is distinct from '1' then raise exception 'stale presence not expired'; end if;
end $$;
reset role;
select 'Team workspace SQL: private grants, accepted inherited roles, cross-team denial, shared CAS, independent direct grants, live revision/presence and TTL PASS' as result;
rollback;

-- Run as database owner. Isolated synthetic auth users, claims and rows;
-- every operation is rolled back. No real account or project data is queried.
begin;
insert into auth.users(id,email) values
 ('a1000000-0000-4000-8000-000000000010','phase10-a-synthetic@example.invalid'),
 ('b1000000-0000-4000-8000-000000000010','phase10-b-synthetic@example.invalid');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000010","role":"authenticated","is_anonymous":false}',true);
do $$
declare n int;
begin
  insert into public.studio_project_backups(user_id,slot,revision,name,payload) values
  (auth.uid(),1,'11111111-1111-4111-8111-111111111111','synthetic A','{"files":{"index.html":"A"},"buildMemory":[]}');
  select count(*) into n from public.studio_project_backups;
  if n<>1 then raise exception 'own upload/list failed'; end if;
  update public.studio_project_backups set revision='22222222-2222-4222-8222-222222222222',payload='{"files":{"index.html":"A2"},"buildMemory":[{"role":"user","parts":[{"text":"test"}]},{"role":"model","parts":[{"text":"done"}]}]}'
   where user_id=auth.uid() and slot=1 and revision='11111111-1111-4111-8111-111111111111';
  get diagnostics n=row_count;
  if n<>1 then raise exception 'own update failed'; end if;
  update public.studio_project_backups set name='stale' where user_id=auth.uid() and slot=1 and revision='11111111-1111-4111-8111-111111111111';
  get diagnostics n=row_count;
  if n<>0 then raise exception 'stale write unexpectedly succeeded'; end if;
  begin
    insert into public.studio_project_backups(user_id,slot,name,payload) values(auth.uid(),6,'overflow','{"files":{"a":"x"},"buildMemory":[]}');
    raise exception 'slot bound not enforced';
  exception when check_violation then null; end;
  begin
    insert into public.studio_project_backups(user_id,slot,name,payload) values(auth.uid(),2,'oversized',jsonb_build_object('files',jsonb_build_object('a',repeat('x',750001)),'buildMemory','[]'::jsonb));
    raise exception 'size bound not enforced';
  exception when check_violation then null; end;
  begin
    insert into public.studio_project_backups(user_id,slot,name,payload) values(auth.uid(),2,'malformed','{"files":{"a":42},"buildMemory":[]}');
    raise exception 'shape not enforced';
  exception when check_violation then null; end;
  begin
    insert into public.studio_project_backups(user_id,slot,name,payload) values('b1000000-0000-4000-8000-000000000010',1,'forged','{"files":{"a":"x"},"buildMemory":[]}');
    raise exception 'foreign insert unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000010","role":"authenticated","is_anonymous":false}',true);
do $$
declare n int;
begin
  select count(*) into n from public.studio_project_backups;
  if n<>0 then raise exception 'cross-account read'; end if;
  update public.studio_project_backups set name='foreign';
  get diagnostics n=row_count;
  if n<>0 then raise exception 'cross-account update'; end if;
  delete from public.studio_project_backups;
  get diagnostics n=row_count;
  if n<>0 then raise exception 'cross-account delete'; end if;
  insert into public.studio_project_backups(user_id,slot,name,payload) values(auth.uid(),1,'synthetic B','{"files":{"index.html":"B"},"buildMemory":[]}');
  select count(*) into n from public.studio_project_backups;
  if n<>1 then raise exception 'B own upload failed'; end if;
  delete from public.studio_project_backups where user_id=auth.uid() and slot=1;
  get diagnostics n=row_count;
  if n<>1 then raise exception 'own delete failed'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000010","role":"authenticated","is_anonymous":true}',true);
do $$
declare n int;
begin
  select count(*) into n from public.studio_project_backups;
  if n<>0 then raise exception 'anonymous sign-in could read'; end if;
  begin
    insert into public.studio_project_backups(user_id,slot,name,payload) values(auth.uid(),2,'anonymous','{"files":{"a":"x"},"buildMemory":[]}');
    raise exception 'anonymous sign-in could insert';
  exception when insufficient_privilege then null; end;
end $$;
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$
begin
  begin perform 1 from public.studio_project_backups;
    raise exception 'anon could read';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'Phase 10 synthetic isolation, CAS, limits and anonymous denial: PASS' as result;
rollback;

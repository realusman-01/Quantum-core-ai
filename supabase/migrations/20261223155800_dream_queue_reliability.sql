-- Additive queue integrity migration. A duplicate active job causes a clean
-- failure instead of modifying or deleting existing jobs.
begin;
do $$
begin
  if exists (select 1 from public.dream_jobs
    where status in ('pending','processing') group by user_id having count(*)>1)
  then raise exception 'Duplicate active dream jobs exist; review before applying'; end if;
end $$;
create unique index if not exists dream_jobs_one_active_user
  on public.dream_jobs(user_id) where status in ('pending','processing');

create or replace function public.enqueue_dream_job(p_user_id text)
returns void language sql security invoker set search_path = '' as $$
  insert into public.dream_jobs(user_id,status)
  select p_user_id,'pending' where nullif(btrim(p_user_id),'') is not null
  on conflict (user_id) where status in ('pending','processing') do nothing;
$$;

create or replace function public.seed_dream_jobs(p_limit integer default 25)
returns integer language sql security invoker set search_path = '' as $$
  with candidates as (
    select e.user_id, min(e.created_at) as oldest
    from public.conversation_events e
    where e.processed_at is null
      and (e.conversation_id is null or e.conversation_id not like 'studio\_%' escape '\')
      and not exists (
        select 1 from public.dream_jobs j
        where j.user_id=e.user_id and j.status in ('pending','processing'))
      and not exists (
        select 1 from public.dream_jobs j where j.user_id=e.user_id and j.status='failed'
          and coalesce(j.completed_at,j.started_at,j.created_at)>now()-interval '15 minutes')
    group by e.user_id order by oldest limit greatest(1,least(p_limit,50))
  ), inserted as (
    insert into public.dream_jobs(user_id,status)
    select user_id,'pending' from candidates
    on conflict (user_id) where status in ('pending','processing') do nothing
    returning 1
  ) select count(*)::integer from inserted;
$$;
revoke all on function public.enqueue_dream_job(text) from public, anon, authenticated;
revoke all on function public.seed_dream_jobs(integer) from public, anon, authenticated;
grant execute on function public.enqueue_dream_job(text) to service_role;
grant execute on function public.seed_dream_jobs(integer) to service_role;
commit;

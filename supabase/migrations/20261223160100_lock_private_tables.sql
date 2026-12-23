-- Private chat and operational data is handled through authenticated server endpoints.
-- Run only AFTER the secure admin dashboard is deployed and READY.
begin;
drop policy if exists "Allow public read access" on public.conversation_events;
drop policy if exists "Allow public read access" on public.memories;
drop policy if exists "Allow public read access" on public.dream_jobs;
drop policy if exists "Allow public read access" on public.blocked_users;
drop policy if exists "Allow public read access" on public.user_limits;
revoke all privileges on table public.conversation_events,public.memories,public.dream_jobs,public.blocked_users,public.user_limits from anon,authenticated, public;
commit;

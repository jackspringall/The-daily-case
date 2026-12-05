-- Staging follow-up: server-authoritative date and resumable old cases.
-- Scheduling sets status=published and published_at no earlier than London midnight.
-- No scheduler job is required to flip rows at midnight.
alter policy "Players can read published cases" on public.daily_cases
using (
 difficulty in ('rookie','investigator') and status='published'
 and case_date=(statement_timestamp() at time zone 'Europe/London')::date
 and published_at<=statement_timestamp()
);

create or replace function daily_case_internal.case_releases()
returns table(id text,difficulty text,title text,briefing jsonb,evidence jsonb,suspects jsonb,case_date date,resuming boolean)
language sql stable security definer set search_path='' as $$
 with bounds as (
   select statement_timestamp() as as_of,(statement_timestamp() at time zone 'Europe/London')::date as today
 )
 select c.id,c.difficulty,c.title,c.briefing,c.evidence,c.suspects,c.case_date,c.case_date<b.today
 from public.daily_cases c cross join bounds b
 where c.difficulty in ('rookie','investigator') and c.published_at<=b.as_of
 and (
   (c.status='published' and c.case_date=b.today)
   or (
     c.case_date<b.today and c.status in ('published','archived')
     and exists(select from public.case_sessions s where s.case_id=c.id and s.user_id=auth.uid())
     and not exists(select from public.case_attempts a where a.case_id=c.id and a.user_id=auth.uid())
   )
 )
 order by c.case_date desc,case c.difficulty when 'rookie' then 0 else 1 end, c.id
$$;

revoke all on function daily_case_internal.case_releases() from public,anon,authenticated;
grant usage on schema daily_case_internal to anon;
grant execute on function daily_case_internal.case_releases() to anon,authenticated;

create or replace function public.daily_case_releases()
returns table(id text,difficulty text,title text,briefing jsonb,evidence jsonb,suspects jsonb,case_date date,resuming boolean)
language sql stable security invoker set search_path='' as $$
 select * from daily_case_internal.case_releases()
$$;
revoke all on function public.daily_case_releases() from public,anon,authenticated;
grant execute on function public.daily_case_releases() to anon,authenticated;

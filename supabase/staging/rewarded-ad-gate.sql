-- After rewarded-ad-grants.sql. Off by default. Do not enable until an approved
-- provider, consent flow and verified callback have passed end-to-end on the test site.
begin;
set local lock_timeout='5s';

create table daily_case_internal.investigator_gate (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
insert into daily_case_internal.investigator_gate default values;
alter table daily_case_internal.investigator_gate enable row level security;
revoke all on daily_case_internal.investigator_gate from public,anon,authenticated,service_role;

create function daily_case_internal.can_open_investigation(p_case_id text,p_difficulty text)
returns boolean language sql stable security definer set search_path='' as $$
 select p_difficulty is distinct from 'investigator' or
   not coalesce((select enabled from daily_case_internal.investigator_gate where singleton),false) or
   daily_case_internal.can_play_difficulty('master') or
   exists(select from public.case_sessions s where s.user_id=auth.uid() and s.case_id=p_case_id) or
   exists(select from daily_case_internal.rewarded_investigator r
      where r.user_id=auth.uid() and r.case_id=p_case_id and r.rewarded_at is not null)
$$;
revoke all on function daily_case_internal.can_open_investigation(text,text) from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.can_open_investigation(text,text) to anon,authenticated;

-- Restrictive so existing permissive case-table policies cannot override it.
create policy "Investigator details require access"
 on public.daily_cases as restrictive for select to anon,authenticated
 using (daily_case_internal.can_open_investigation(id,difficulty));

create or replace function daily_case_internal.case_releases()
returns table(id text,difficulty text,title text,briefing jsonb,evidence jsonb,suspects jsonb,case_date date,resuming boolean)
language sql stable security definer set search_path='' as $$
 with bounds as (
   select statement_timestamp() as as_of,(statement_timestamp() at time zone 'Europe/London')::date as today
 )
 select c.id,c.difficulty,c.title,c.briefing,c.evidence,c.suspects,c.case_date,c.case_date<b.today
 from public.daily_cases c cross join bounds b
 where daily_case_internal.can_play_difficulty(c.difficulty) and c.published_at<=b.as_of
 and daily_case_internal.can_open_investigation(c.id,c.difficulty)
 and (
   (c.status='published' and c.case_date=b.today)
   or (
     c.case_date<b.today and c.status in ('published','archived')
     and exists(select from public.case_sessions s where s.case_id=c.id and s.user_id=auth.uid()
                and s.started_at < ((c.case_date+1)::timestamp at time zone 'Europe/London'))
     and not exists(select from public.case_attempts a where a.case_id=c.id and a.user_id=auth.uid())
   )
 )
 order by c.case_date desc,case c.difficulty when 'rookie' then 0 when 'investigator' then 1 else 2 end, c.id
$$;

-- Keep the existing play and scoring engine byte-for-byte. Only this checked
-- entry may call it, and we explicitly rebind the public invoker RPC.
alter function daily_case_internal.play_case(text,text,integer,text,text,text[],jsonb)
 rename to play_case_before_investigator_gate;
revoke all on function daily_case_internal.play_case_before_investigator_gate(text,text,integer,text,text,text[],jsonb)
 from public,anon,authenticated,service_role;
create function daily_case_internal.play_case(
 p_case_id text,p_action text,p_level integer,p_accused text,p_support text,
 p_eliminated text[],p_connections jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_difficulty text;
begin
 select c.difficulty into v_difficulty from public.daily_cases c where c.id=p_case_id;
 if not daily_case_internal.can_open_investigation(p_case_id,v_difficulty) then
   raise exception 'Investigator unlock required' using errcode='42501';
 end if;
 return daily_case_internal.play_case_before_investigator_gate(
   p_case_id,p_action,p_level,p_accused,p_support,p_eliminated,p_connections);
end
$$;
revoke all on function daily_case_internal.play_case(text,text,integer,text,text,text[],jsonb) from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.play_case(text,text,integer,text,text,text[],jsonb) to authenticated;
create or replace function public.daily_case_play(
 p_case_id text,p_action text,p_level integer default null,
 p_accused text default null,p_support text default null,
 p_eliminated text[] default '{}',p_connections jsonb default '[]'
) returns jsonb language sql security invoker set search_path='' as $$
 select daily_case_internal.play_case(p_case_id,p_action,p_level,p_accused,p_support,p_eliminated,p_connections)
$$;

-- A locked daily card only needs today's ID and date, not suspects or evidence.
create function daily_case_internal.investigator_offer()
returns table(id text,case_date date)
language sql stable security definer set search_path='' as $$
 select c.id,c.case_date from public.daily_cases c
 where c.difficulty='investigator' and c.status='published'
  and c.published_at<=statement_timestamp()
  and c.case_date=(statement_timestamp() at time zone 'Europe/London')::date
  and not daily_case_internal.can_open_investigation(c.id,c.difficulty)
 order by c.id
$$;
create function public.daily_case_investigator_offer()
returns table(id text,case_date date)
language sql stable security invoker set search_path='' as $$
 select * from daily_case_internal.investigator_offer()
$$;
revoke all on function daily_case_internal.investigator_offer(),public.daily_case_investigator_offer()
 from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.investigator_offer(),public.daily_case_investigator_offer() to anon,authenticated;
commit;

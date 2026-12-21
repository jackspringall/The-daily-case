-- Provider-neutral staging foundation; apply only after Premium and release hardening.
-- No game/RPC is gated by this migration. Never expose service_role to the browser.
-- The caller of record must already have authenticated the provider callback and
-- verified that it reports an earned reward for our inventory. A browser grant
-- event, caller-provided token alone or elapsed time is not verification.
begin;
set local lock_timeout='5s';

create table daily_case_internal.rewarded_investigator (
 user_id uuid not null references auth.users(id) on delete cascade,
 case_id text not null references public.daily_cases(id) on delete cascade,
 ticket uuid not null unique default pg_catalog.gen_random_uuid(),
 expires_at timestamptz not null,
 rewarded_at timestamptz,
 provider text,
 provider_event text,
 primary key (user_id,case_id),
 unique (provider,provider_event),
 check (
   (rewarded_at is null and provider is null and provider_event is null) or
   (rewarded_at is not null and provider is not null and provider_event is not null and rewarded_at<expires_at)
 )
);
create index rewarded_investigator_case_idx on daily_case_internal.rewarded_investigator(case_id);
alter table daily_case_internal.rewarded_investigator enable row level security;
revoke all on daily_case_internal.rewarded_investigator from public,anon,authenticated,service_role;

create function daily_case_internal.investigator_reward_status(p_case_id text)
returns text language sql stable security definer set search_path='' as $$
 select case when auth.uid() is null or not exists (
    select from public.daily_cases c where c.id=p_case_id and c.difficulty='investigator'
      and c.status in ('published','archived') and c.published_at<=statement_timestamp()
      and c.case_date<=(statement_timestamp() at time zone 'Europe/London')::date
 ) then 'unavailable'
 when daily_case_internal.can_play_difficulty('master') then 'premium'
 when exists (select from daily_case_internal.rewarded_investigator r
    where r.user_id=auth.uid() and r.case_id=p_case_id and r.rewarded_at is not null)
      then 'unlocked'
 else 'locked' end
$$;

create function daily_case_internal.investigator_reward_prepare(p_case_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_uid uuid:=auth.uid();
 v_now timestamptz:=statement_timestamp();
 v_day date:=(v_now at time zone 'Europe/London')::date;
 v_end timestamptz:=((v_day+1)::timestamp at time zone 'Europe/London');
 v_status text;
 v_row daily_case_internal.rewarded_investigator%rowtype;
begin
 if v_uid is null or p_case_id is null or length(p_case_id)>100 then
   return jsonb_build_object('status','unavailable');
 end if;
 v_status:=daily_case_internal.investigator_reward_status(p_case_id);
 if v_status<>'locked' then return jsonb_build_object('status',v_status); end if;
 if v_now>=v_end-interval '2 minutes' or not exists (
   select from public.daily_cases c where c.id=p_case_id and c.difficulty='investigator'
     and c.status='published' and c.case_date=v_day and c.published_at<=v_now
 ) then return jsonb_build_object('status','unavailable'); end if;

 insert into daily_case_internal.rewarded_investigator as old (user_id,case_id,expires_at)
 values(v_uid,p_case_id,least(v_now+interval '10 minutes',v_end))
 on conflict (user_id,case_id) do update set
   ticket=case when old.rewarded_at is null and old.expires_at<=v_now then excluded.ticket else old.ticket end,
   expires_at=case when old.rewarded_at is null and old.expires_at<=v_now then excluded.expires_at else old.expires_at end
 returning * into v_row;
 if v_row.rewarded_at is not null then return jsonb_build_object('status','unlocked'); end if;
 return jsonb_build_object('status','pending','ticket',v_row.ticket,'expires_at',v_row.expires_at);
end
$$;

create function daily_case_internal.investigator_reward_record(p_ticket uuid,p_provider text,p_provider_event text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 v_row daily_case_internal.rewarded_investigator%rowtype;
 v_now timestamptz;
begin
 if p_ticket is null or p_provider is null or p_provider !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
    or p_provider_event is null or p_provider_event !~ '^[!-~]{1,200}$' then return false; end if;
 select * into v_row from daily_case_internal.rewarded_investigator r
   where r.ticket=p_ticket for update;
 if not found then return false; end if;
 if v_row.rewarded_at is not null then
   return v_row.provider=p_provider and v_row.provider_event=p_provider_event;
 end if;
 v_now:=clock_timestamp();
 if v_row.expires_at<=v_now or not exists (
   select from public.daily_cases c where c.id=v_row.case_id and c.difficulty='investigator'
     and c.status='published' and c.case_date=(v_now at time zone 'Europe/London')::date
     and c.published_at<=v_now
 ) then return false; end if;

 update daily_case_internal.rewarded_investigator
    set rewarded_at=v_now,provider=p_provider,provider_event=p_provider_event where ticket=p_ticket;
 return true;
exception when unique_violation then
 -- A provider event is only usable once, including concurrent callbacks.
 return false;
end
$$;

create function public.daily_case_investigator_reward_status(p_case_id text)
returns text language sql stable security invoker set search_path='' as $$
 select daily_case_internal.investigator_reward_status(p_case_id)
$$;
create function public.daily_case_investigator_reward_prepare(p_case_id text)
returns jsonb language sql security invoker set search_path='' as $$
 select daily_case_internal.investigator_reward_prepare(p_case_id)
$$;
create function public.daily_case_investigator_reward_record(p_ticket uuid,p_provider text,p_provider_event text)
returns boolean language sql security definer set search_path='' as $$
 select daily_case_internal.investigator_reward_record(p_ticket,p_provider,p_provider_event)
$$;

revoke all on function daily_case_internal.investigator_reward_status(text),
 daily_case_internal.investigator_reward_prepare(text),daily_case_internal.investigator_reward_record(uuid,text,text),
 public.daily_case_investigator_reward_status(text),public.daily_case_investigator_reward_prepare(text),
 public.daily_case_investigator_reward_record(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.investigator_reward_status(text),
 daily_case_internal.investigator_reward_prepare(text),public.daily_case_investigator_reward_status(text),
 public.daily_case_investigator_reward_prepare(text) to authenticated;
grant execute on function public.daily_case_investigator_reward_record(uuid,text,text) to service_role;

commit;

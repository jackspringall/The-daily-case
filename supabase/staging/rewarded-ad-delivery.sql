-- Staging follow-up. No ads or gate are enabled by applying this migration.
-- A playback reservation and its callback grace are distinct from the initial
-- temporary ticket. Only the trusted provider adapter may confirm the reward.
begin;
set local lock_timeout='5s';
alter table daily_case_internal.rewarded_investigator add column playback_at timestamptz;

create or replace function daily_case_internal.investigator_reward_status(p_case_id text)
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
 when exists (select from daily_case_internal.rewarded_investigator r
    where r.user_id=auth.uid() and r.case_id=p_case_id and r.playback_at is not null
      and r.expires_at>statement_timestamp()) then 'verifying'
 else 'locked' end
$$;

create or replace function daily_case_internal.investigator_reward_prepare(p_case_id text)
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
   expires_at=case when old.rewarded_at is null and (old.playback_at is null or old.expires_at<=v_now)
     then greatest(old.expires_at,excluded.expires_at) else old.expires_at end,
   playback_at=case when old.rewarded_at is null and old.expires_at<=v_now then null else old.playback_at end
 returning * into v_row;
 if v_row.rewarded_at is not null then return jsonb_build_object('status','unlocked'); end if;
 if v_row.playback_at is not null then return jsonb_build_object('status','verifying'); end if;
 return jsonb_build_object('status','pending','ticket',v_row.ticket,'expires_at',v_row.expires_at);
end
$$;

-- Call immediately before displaying an available ad, after the player's opt-in.
-- Update under a row lock so two tabs cannot display two ads for one ticket.
create function daily_case_internal.investigator_reward_begin(p_ticket uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
 v_row daily_case_internal.rewarded_investigator%rowtype;
 v_now timestamptz;
 v_day date;
 v_cutoff timestamptz;
begin
 select * into v_row from daily_case_internal.rewarded_investigator r
 where r.ticket=p_ticket and r.user_id=auth.uid() for update;
 if not found then return 'unavailable'; end if;
 if v_row.rewarded_at is not null then return 'unlocked'; end if;
 v_now:=clock_timestamp();
 v_day:=(v_now at time zone 'Europe/London')::date;
 v_cutoff:=((v_day+1)::timestamp at time zone 'Europe/London');
 if v_row.playback_at is not null and v_row.expires_at>v_now then return 'verifying'; end if;
 if v_row.playback_at is not null or v_row.expires_at<=v_now or v_now>=v_cutoff-interval '2 minutes'
 or not exists(select from public.daily_cases c where c.id=v_row.case_id and c.case_date=v_day
   and c.difficulty='investigator' and c.status='published' and c.published_at<=v_now) then return 'unavailable'; end if;
 if daily_case_internal.can_play_difficulty('master') then return 'premium'; end if;
 update daily_case_internal.rewarded_investigator set playback_at=v_now,expires_at=v_now+interval '15 minutes'
 where ticket=p_ticket;
 return 'ready';
end
$$;

create function public.daily_case_investigator_reward_begin(p_ticket uuid)
returns text language sql security invoker set search_path='' as $$
 select daily_case_internal.investigator_reward_begin(p_ticket)
$$;
revoke all on function daily_case_internal.investigator_reward_begin(uuid),public.daily_case_investigator_reward_begin(uuid)
 from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.investigator_reward_begin(uuid),public.daily_case_investigator_reward_begin(uuid)
 to authenticated;

create or replace function daily_case_internal.investigator_reward_record(p_ticket uuid,p_provider text,p_provider_event text)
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
 if v_row.playback_at is null or v_row.expires_at<=v_now or not exists (
   select from public.daily_cases c where c.id=v_row.case_id and c.difficulty='investigator'
     and c.status in ('published','archived') and c.case_date=(v_row.playback_at at time zone 'Europe/London')::date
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

commit;

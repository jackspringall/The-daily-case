-- Candidate staging follow-up. No emails, account IDs or private attempts in results.
alter table public.profiles add column if not exists leaderboard_alias text;
alter table public.profiles add column if not exists leaderboard_opt_in boolean not null default false;

create or replace function daily_case_internal.set_leaderboard_profile(p_alias text,p_opt_in boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_alias text:=nullif(btrim(p_alias),'');
begin
 if v_user is null then raise exception 'Sign in first'; end if;
 if p_opt_in is null then raise exception 'Choose whether to appear on rankings'; end if;
 if v_alias is not null and v_alias !~ '^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$' then
   raise exception 'Use 2 to 24 letters, numbers, spaces, underscores or hyphens';
 end if;
 if p_opt_in and v_alias is null then raise exception 'Choose a public detective name'; end if;
 insert into public.profiles(user_id,leaderboard_alias,leaderboard_opt_in)
 values(v_user,v_alias,p_opt_in) on conflict(user_id) do update
 set leaderboard_alias=excluded.leaderboard_alias,leaderboard_opt_in=excluded.leaderboard_opt_in;
 return jsonb_build_object('alias',v_alias,'opt_in',p_opt_in);
end
$$;

create or replace function daily_case_internal.leaderboard(p_scope text,p_case_id text,p_limit integer)
returns table(place bigint,alias text,points bigint,cases_completed bigint,is_you boolean)
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_today date:=(now() at time zone 'Europe/London')::date;
 v_week date:=date_trunc('week',now() at time zone 'Europe/London')::date;
begin
 if v_user is null then raise exception 'Sign in first'; end if;
 if p_scope is null or p_scope not in ('daily','weekly','all') then raise exception 'Unknown ranking'; end if;
 if p_scope='daily' and p_case_id is null then return; end if;
 return query
 with totals as (
   select a.user_id, sum(a.score)::bigint as pts,count(*) as completed
   from public.case_attempts as a
   join public.daily_cases as c on c.id=a.case_id
   where c.status in ('published','archived') and c.published_at<=now() and
     case p_scope when 'daily' then c.id=p_case_id and c.case_date=v_today
                  when 'weekly' then c.case_date between v_week and v_today
                  else c.case_date<=v_today end
   group by a.user_id
 ), named as (
   select t.*, p.leaderboard_alias from totals t join public.profiles p on p.user_id=t.user_id
   where p.leaderboard_opt_in and p.leaderboard_alias is not null
 ), ranked as (
   select rank() over(order by pts desc,completed desc) as standing,named.* from named
 )
 select standing,leaderboard_alias,pts,completed,user_id=v_user
 from ranked order by standing,leaderboard_alias,user_id
 limit least(100,greatest(1,coalesce(p_limit,25)));
end
$$;

create or replace function daily_case_internal.player_ranked_profile()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_today date:=(now() at time zone 'Europe/London')::date;
 v_profile public.profiles%rowtype;
 v_total bigint;
 v_count bigint;
 v_best integer;
 v_perfect bigint;
 v_streak bigint;
begin
 if v_user is null then raise exception 'Sign in first'; end if;
 select * into v_profile from public.profiles where user_id=v_user;
 select coalesce(sum(a.score),0), count(*), max(a.score),count(*) filter(where a.score=50)
 into v_total,v_count,v_best,v_perfect from public.case_attempts a join public.daily_cases c on c.id=a.case_id
 where a.user_id=v_user and c.status in ('published','archived') and c.published_at<=now() and c.case_date<=v_today;
 with days as (
   select distinct c.case_date from public.case_attempts a join public.daily_cases c on c.id=a.case_id
   where a.user_id=v_user and c.status in ('published','archived') and c.published_at<=now() and c.case_date<=v_today
 ), day_seq as (
   select case_date,row_number() over(order by case_date desc)::int - 1 as step from days
 ), head as (
   select max(case_date) as recent from days
 )
 select count(*) into v_streak from day_seq cross join head
 where head.recent>=v_today-1 and day_seq.case_date=head.recent-day_seq.step;
 return jsonb_build_object('alias',v_profile.leaderboard_alias,'opt_in',coalesce(v_profile.leaderboard_opt_in,false),
 'points',v_total,'completed',v_count,'best',v_best,'perfect',v_perfect,'streak',v_streak);
end
$$;

revoke all on function daily_case_internal.set_leaderboard_profile(text,boolean),
 daily_case_internal.leaderboard(text,text,integer),daily_case_internal.player_ranked_profile()
 from public,anon,authenticated;
grant execute on function daily_case_internal.set_leaderboard_profile(text,boolean),
 daily_case_internal.leaderboard(text,text,integer),daily_case_internal.player_ranked_profile() to authenticated;

create or replace function public.daily_case_leaderboard(p_scope text,p_case_id text default null,p_limit integer default 25)
returns table(place bigint,alias text,points bigint,cases_completed bigint,is_you boolean)
language sql security invoker set search_path='' as $$
 select * from daily_case_internal.leaderboard(p_scope,p_case_id,p_limit)
$$;
create or replace function public.daily_case_ranked_profile()
returns jsonb language sql security invoker set search_path='' as $$
 select daily_case_internal.player_ranked_profile()
$$;
create or replace function public.daily_case_set_leaderboard_profile(p_alias text,p_opt_in boolean)
returns jsonb language sql security invoker set search_path='' as $$
 select daily_case_internal.set_leaderboard_profile(p_alias,p_opt_in)
$$;
revoke all on function public.daily_case_leaderboard(text,text,integer),
 public.daily_case_ranked_profile(),public.daily_case_set_leaderboard_profile(text,boolean)
 from public,anon,authenticated;
grant execute on function public.daily_case_leaderboard(text,text,integer),
 public.daily_case_ranked_profile(),public.daily_case_set_leaderboard_profile(text,boolean) to authenticated;

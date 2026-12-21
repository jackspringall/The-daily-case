-- Apply after premium-archive.sql. This extends the existing private profile
-- response without changing the score, eligibility or any public leaderboard.
create or replace function daily_case_internal.player_ranked_profile()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_now timestamptz:=now();
 v_today date:=(v_now at time zone 'Europe/London')::date;
 v_result jsonb;
begin
 if v_user is null then raise exception 'Sign in first'; end if;

 with ranked as (
   select a.score,c.case_date
   from public.case_attempts as a join public.daily_cases as c on c.id=a.case_id
   where a.user_id=v_user and not a.is_archive and c.status in ('published','archived')
     and c.published_at<=v_now and c.case_date<=v_today
 ), totals as (
   select coalesce(sum(score),0) as points,count(*) as completed,
     max(score) as best,count(*) filter(where score=50) as perfect
   from ranked
 ), days as (
   select distinct case_date from ranked
 ), series as (
   select case_date,case_date-row_number() over(order by case_date)::int as series_id
   from days
 ), runs as (
   select max(case_date) as last_day,count(*) as length from series group by series_id
 ), streaks as (
   select coalesce(max(length) filter(where last_day>=v_today-1),0) as current_streak,
     coalesce(max(length),0) as longest_streak from runs
 )
 select jsonb_build_object(
   'alias',p.leaderboard_alias,'opt_in',coalesce(p.leaderboard_opt_in,false),
   'points',t.points,'completed',t.completed,'best',t.best,'perfect',t.perfect,
   'streak',s.current_streak,'longest_streak',s.longest_streak
 )
 into v_result
 from totals t cross join streaks s left join public.profiles p on p.user_id=v_user;

 return v_result;
end
$$;

revoke all on function daily_case_internal.player_ranked_profile() from public,anon,authenticated;
grant execute on function daily_case_internal.player_ranked_profile() to authenticated;

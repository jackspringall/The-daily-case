-- After rewarded-ad-recovery.sql. Reconnect across devices or after midnight.
-- Does not expose playback tickets or enable ads.
begin;
create function daily_case_internal.investigator_pending()
returns table(id text)
language sql stable security definer set search_path='' as $$
 select r.case_id from daily_case_internal.rewarded_investigator r
 join public.daily_cases c on c.id=r.case_id
 where r.user_id=auth.uid() and r.playback_at is not null
   and r.rewarded_at is null and r.expires_at>statement_timestamp()
   and c.difficulty='investigator' and c.status in ('published','archived')
 order by r.playback_at desc limit 5
$$;
create function public.daily_case_investigator_pending()
returns table(id text)
language sql stable security invoker set search_path='' as $$
 select * from daily_case_internal.investigator_pending()
$$;
revoke all on function daily_case_internal.investigator_pending(),public.daily_case_investigator_pending()
 from public,anon,authenticated,service_role;
grant execute on function daily_case_internal.investigator_pending(),public.daily_case_investigator_pending() to authenticated;
commit;

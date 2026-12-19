-- Stage after premium.sql. This changes privileges, not saved data.
begin;
set local lock_timeout='5s';

-- Only public case reads and private own-progress reads are needed via the
-- table API. Scoring and profile operations already use dedicated RPCs.
revoke all on public.case_attempts,public.case_sessions,public.case_solutions,public.profiles
 from public,anon,authenticated;
revoke all on public.case_progress from public,anon,authenticated;
grant select on public.case_progress to authenticated;
revoke insert,update,delete,truncate,references,trigger on public.daily_cases from public,anon,authenticated;
revoke execute on function public.submit_first_attempt(text,text,integer),public.start_case_session(text)
 from public,anon,authenticated;

-- Existing demo clients still call this RPC. A ranked save requires an
-- actual case session; clients cannot create arbitrary save slots.
create or replace function public.save_case_progress(p_case_id text,p_progress jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
 if v_user is null then raise exception 'You must be logged in'; end if;
 if p_case_id is null or p_case_id !~ '^[a-z0-9][a-z0-9-]{0,99}$' then
   raise exception 'Invalid case ID';
 end if;
 if p_progress is null or jsonb_typeof(p_progress)<>'object' or octet_length(p_progress::text)>16384 then
   raise exception 'Invalid progress data';
 end if;
 if p_case_id not in ('demo-museum-ledger-rookie','demo-museum-ledger-investigator','demo-museum-ledger-master')
   and not exists(select from public.case_sessions where user_id=v_user and case_id=p_case_id) then
   raise exception 'Start the case before saving';
 end if;
 insert into public.case_progress(user_id,case_id,progress,updated_at)
 values(v_user,p_case_id,p_progress,statement_timestamp())
 on conflict(user_id,case_id) do update
 set progress=excluded.progress,updated_at=excluded.updated_at;
end
$$;
revoke all on function public.save_case_progress(text,jsonb) from public,anon,authenticated;
grant execute on function public.save_case_progress(text,jsonb) to authenticated;
commit;

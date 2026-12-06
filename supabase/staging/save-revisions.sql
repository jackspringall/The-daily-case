-- After release-hardening.sql. Add versions without altering progress content.
begin;
set local lock_timeout='5s';
alter table public.case_progress add column save_revision integer not null default 1 check(save_revision>0);

create function daily_case_internal.advance_save_revision()
returns trigger language plpgsql set search_path='' as $$
begin
 new.save_revision:=old.save_revision+1;
 return new;
end
$$;
revoke all on function daily_case_internal.advance_save_revision() from public,anon,authenticated;
create trigger progress_save_revision before update on public.case_progress
 for each row execute function daily_case_internal.advance_save_revision();

create function public.daily_case_save_versioned(p_case_id text,p_progress jsonb,p_expected integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid();
 v_latest public.case_progress%rowtype;
 v_revision integer;
begin
 if v_user is null then raise exception 'You must be logged in'; end if;
 if p_case_id is null or p_case_id !~ '^[a-z0-9][a-z0-9-]{0,99}$'
    or p_expected is null or p_expected<0 then raise exception 'Invalid save revision'; end if;
 if p_progress is null or jsonb_typeof(p_progress)<>'object' or octet_length(p_progress::text)>16384 then
   raise exception 'Invalid progress data';
 end if;
 if p_case_id not in ('demo-museum-ledger-rookie','demo-museum-ledger-investigator','demo-museum-ledger-master')
    and not exists(select from public.case_sessions where user_id=v_user and case_id=p_case_id) then
   raise exception 'Start the case before saving';
 end if;
 if p_expected=0 then
   insert into public.case_progress(user_id,case_id,progress,updated_at)
   values(v_user,p_case_id,p_progress,statement_timestamp())
   on conflict(user_id,case_id) do nothing returning save_revision into v_revision;
 else
   update public.case_progress set progress=p_progress,updated_at=statement_timestamp()
    where user_id=v_user and case_id=p_case_id and save_revision=p_expected
    returning save_revision into v_revision;
 end if;
 if v_revision is not null then return jsonb_build_object('saved',true,'revision',v_revision); end if;
 select * into v_latest from public.case_progress where user_id=v_user and case_id=p_case_id;
 if not found then return jsonb_build_object('saved',false,'revision',0,'progress',null); end if;
 if v_latest.progress=p_progress then
   return jsonb_build_object('saved',true,'revision',v_latest.save_revision);
 end if;
 return jsonb_build_object('saved',false,'revision',v_latest.save_revision,'progress',v_latest.progress);
end
$$;
revoke all on function public.daily_case_save_versioned(text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.daily_case_save_versioned(text,jsonb,integer) to authenticated;
commit;

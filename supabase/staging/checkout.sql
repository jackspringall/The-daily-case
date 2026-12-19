-- Isolated test environment only, after billing.sql.
begin;
create table daily_case_internal.checkout_intents (
 user_id uuid primary key references auth.users(id) on delete cascade,
 id uuid not null default gen_random_uuid(),
 created_at timestamptz not null default statement_timestamp(),
 session_id text unique
);
alter table daily_case_internal.checkout_intents enable row level security;
revoke all on daily_case_internal.checkout_intents from public,anon,authenticated,service_role;

create function public.daily_case_checkout_reserve(p_user uuid,p_replace uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_intent daily_case_internal.checkout_intents%rowtype;
begin
 perform from auth.users where id=p_user for no key update;
 if not found then raise exception 'Unknown player'; end if;
 if exists(select from daily_case_internal.master_entitlements
   where user_id=p_user and status='active' and access_until>statement_timestamp()) then
   return jsonb_build_object('state','active');
 end if;
 select * into v_intent from daily_case_internal.checkout_intents where user_id=p_user;
 if not found then
   insert into daily_case_internal.checkout_intents(user_id) values(p_user) returning * into v_intent;
 elsif p_replace=v_intent.id and v_intent.session_id is not null then
   update daily_case_internal.checkout_intents set id=gen_random_uuid(),created_at=statement_timestamp(),session_id=null
    where user_id=p_user returning * into v_intent;
 end if;
 return jsonb_build_object('state','intent','id',v_intent.id,'session_id',v_intent.session_id,
   'can_retry_create',v_intent.created_at>statement_timestamp()-interval '23 hours');
end
$$;
create function public.daily_case_checkout_bind(p_user uuid,p_intent uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_session is null or p_session !~ '^cs_test_[[:alnum:]]{1,200}$' then raise exception 'Invalid test session'; end if;
 update daily_case_internal.checkout_intents set session_id=p_session
  where user_id=p_user and id=p_intent and (session_id is null or session_id=p_session);
 return found;
end
$$;
revoke all on function public.daily_case_checkout_reserve(uuid,uuid),public.daily_case_checkout_bind(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.daily_case_checkout_reserve(uuid,uuid),public.daily_case_checkout_bind(uuid,uuid,text) to service_role;
-- Return only the current signed-in player's access, never billing data.
create function public.daily_case_test_master_active()
returns boolean language sql stable security invoker set search_path='' as $$
 select daily_case_internal.can_play_difficulty('master')
$$;
revoke all on function public.daily_case_test_master_active() from public,anon,authenticated;
grant execute on function public.daily_case_test_master_active() to authenticated;
commit;

-- Isolated test environment only, after checkout.sql.
begin;
create function public.daily_case_test_portal_checkout(p_user uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('session_id',session_id,'id',id)
 from daily_case_internal.checkout_intents
 where user_id=p_user and session_id is not null
$$;
revoke all on function public.daily_case_test_portal_checkout(uuid) from public,anon,authenticated,service_role;
grant execute on function public.daily_case_test_portal_checkout(uuid) to service_role;
commit;

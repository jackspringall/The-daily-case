-- Test billing candidate. Use only an isolated database, never production.
begin;
create sequence daily_case_internal.billing_observation;
create table daily_case_internal.billing_subscriptions (
 subscription_id text primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 access_until timestamptz,
 observation bigint not null
);
create index on daily_case_internal.billing_subscriptions(user_id);
create table daily_case_internal.billing_events (
 event_id text primary key,
 processed_at timestamptz not null default statement_timestamp()
);
alter table daily_case_internal.billing_subscriptions enable row level security;
alter table daily_case_internal.billing_events enable row level security;
revoke all on daily_case_internal.billing_subscriptions,daily_case_internal.billing_events from public,anon,authenticated,service_role;
revoke all on sequence daily_case_internal.billing_observation from public,anon,authenticated,service_role;

create function public.daily_case_billing_observe()
returns text language sql security definer set search_path='' as $$
 select nextval('daily_case_internal.billing_observation')::text
$$;

create function public.daily_case_billing_reconcile(
 p_event text,p_subscription text,p_user uuid,p_access_until timestamptz,p_observation text
) returns text language plpgsql security definer set search_path='' as $$
declare
 v_observation bigint;
 v_existing daily_case_internal.billing_subscriptions%rowtype;
 v_until timestamptz;
begin
 if p_event is null or p_event !~ '^evt_[[:alnum:]]{1,100}$'
    or p_subscription is null or p_subscription !~ '^sub_[[:alnum:]]{1,100}$'
    or p_user is null or p_observation is null or p_observation !~ '^[1-9][0-9]{0,17}$'
    or (p_access_until is not null and not isfinite(p_access_until)) then
   raise exception 'Invalid billing observation';
 end if;
 v_observation:=p_observation::bigint;
 if exists(select from daily_case_internal.billing_events where event_id=p_event) then return 'duplicate'; end if;
 -- Serialise subscription aggregates per account. Lock the subscription key
 -- too so a second account can never claim the same Stripe record.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_subscription,58357224));
 select * into v_existing from daily_case_internal.billing_subscriptions where subscription_id=p_subscription;
 if found and v_existing.user_id<>p_user then raise exception 'Billing owner mismatch'; end if;
 perform from auth.users where id=p_user for no key update;
 if not found then return 'ignored'; end if;
 if exists(select from daily_case_internal.billing_events where event_id=p_event) then return 'duplicate'; end if;
 if v_existing.observation>=v_observation then return 'retry'; end if;
 insert into daily_case_internal.billing_events(event_id) values(p_event) on conflict do nothing;
 if not found then return 'duplicate'; end if;
 insert into daily_case_internal.billing_subscriptions values(p_subscription,p_user,p_access_until,v_observation)
 on conflict(subscription_id) do update set access_until=excluded.access_until,observation=excluded.observation;
 select max(access_until) into v_until from daily_case_internal.billing_subscriptions where user_id=p_user;
 insert into daily_case_internal.master_entitlements(user_id,status,access_until)
 values(p_user,case when v_until>statement_timestamp() then 'active' else 'inactive' end,coalesce(v_until,statement_timestamp()))
 on conflict(user_id) do update set status=excluded.status,access_until=excluded.access_until;
 return 'applied';
end
$$;
revoke all on function public.daily_case_billing_observe(), public.daily_case_billing_reconcile(text,text,uuid,timestamptz,text)
 from public,anon,authenticated,service_role;
grant execute on function public.daily_case_billing_observe(), public.daily_case_billing_reconcile(text,text,uuid,timestamptz,text)
 to service_role;
commit;

-- Honor a delayed ad reward for exactly the case promised, without awarding
-- retroactive leaderboard points or granting access to the general archive.
-- Apply after rewarded-ad-gate.sql and rewarded-ad-delivery.sql.
begin;
set local lock_timeout='5s';

create function daily_case_internal.has_earned_investigator(p_case_id text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from daily_case_internal.rewarded_investigator r
 where r.user_id=auth.uid() and r.case_id=p_case_id and r.rewarded_at is not null)
$$;
revoke all on function daily_case_internal.has_earned_investigator(text) from public,anon,authenticated,service_role;

create or replace function daily_case_internal.play_case_before_investigator_gate(
 p_case_id text, p_action text, p_level integer, p_accused text, p_support text,
 p_eliminated text[], p_connections jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_user uuid := auth.uid();
 v_case public.daily_cases%rowtype;
 v_solution public.case_solutions%rowtype;
 v_session public.case_sessions%rowtype;
 v_attempt public.case_attempts%rowtype;
 v_hints jsonb;
 v_revealed jsonb;
 v_pair jsonb;
 v_key jsonb;
 v_connections jsonb := '[]'::jsonb;
 v_suspects text[];
 v_evidence text[];
 v_eliminated text[];
 v_matches integer;
 v_correct_count integer;
 v_accuracy integer;
 v_elimination integer;
 v_independence integer;
 v_speed integer;
 v_elapsed integer;
 v_benchmark integer;
begin
 if v_user is null then raise exception 'Sign in to investigate'; end if;
 if p_case_id is null or length(p_case_id)>100 or p_action is null or p_action not in ('start','hint','submit') then
   raise exception 'Invalid case action';
 end if;

 select * into v_case from public.daily_cases c where c.id=p_case_id and daily_case_internal.can_play_difficulty(c.difficulty)
 and c.published_at<=statement_timestamp() and (
   (c.status='published' and c.case_date=(statement_timestamp() at time zone 'Europe/London')::date)
   or (c.status in ('published','archived') and c.case_date<(statement_timestamp() at time zone 'Europe/London')::date
       and (daily_case_internal.can_play_difficulty('master')
            or daily_case_internal.has_earned_investigator(c.id)
            or exists(select from public.case_sessions s where s.user_id=v_user and s.case_id=c.id
                       and s.started_at < ((c.case_date+1)::timestamp at time zone 'Europe/London'))))
 );
 if not found then raise exception 'Case not available'; end if;
 select * into v_solution from public.case_solutions where case_id=v_case.id;
 if not found then raise exception 'Case not ready'; end if;
 v_hints := v_solution.scoring_rules->'hints';
 if jsonb_typeof(v_hints) is distinct from 'array' then raise exception 'Case not ready'; end if;
 if jsonb_array_length(v_hints)<>3 then raise exception 'Case not ready'; end if;

 if p_action='start' then
   insert into public.case_sessions(user_id,case_id,started_at,hints_used)
   values(v_user,p_case_id,statement_timestamp(),0) on conflict(user_id,case_id) do nothing;
 end if;
 -- Serialize hints and submissions for the same attempt.
 select * into v_session from public.case_sessions where user_id=v_user and case_id=p_case_id for update;
 if not found then raise exception 'Start the case first'; end if;
 select * into v_attempt from public.case_attempts where user_id=v_user and case_id=p_case_id;
 if found then
   return jsonb_build_object('locked',true,'accepted',false,'archive',v_attempt.is_archive,'score',v_attempt.score,
      'breakdown',jsonb_build_object('accuracy',v_attempt.accuracy_score,'elimination',v_attempt.elimination_score,
      'hint_independence',v_attempt.hint_independence_score,'speed',v_attempt.speed_score));
 end if;

 if p_action='hint' then
   if p_level is null or p_level<1 or p_level>3 or p_level>v_session.hints_used+1 then
     raise exception 'Reveal the earlier hint first';
   end if;
   if p_level>v_session.hints_used then
     update public.case_sessions set hints_used=p_level where user_id=v_user and case_id=p_case_id
       returning * into v_session;
   end if;
 end if;
 if p_action in ('start','hint') then
   select coalesce(jsonb_agg(h.hint order by h.n),'[]'::jsonb) into v_revealed
   from jsonb_array_elements_text(v_hints) with ordinality h(hint,n)
   where h.n<=v_session.hints_used;
   return jsonb_build_object('locked',false,'archive',v_session.started_at >= ((v_case.case_date+1)::timestamp at time zone 'Europe/London'),'started_at',v_session.started_at,'hints',v_revealed);
 end if;

 select array_agg(s->>'id') into v_suspects from jsonb_array_elements(v_case.suspects) s;
 select array_agg(e->>'id') into v_evidence from jsonb_array_elements(v_case.evidence) e;
 if p_accused is null or not coalesce(p_accused=any(v_suspects),false)
    or p_support is null or not coalesce(p_support=any(v_evidence),false)
    or not coalesce(v_solution.culprit_id=any(v_suspects),false)
    or cardinality(v_suspects)<2 then raise exception 'Invalid accusation'; end if;
 if coalesce(cardinality(p_eliminated),0)>cardinality(v_suspects)
    or exists(select 1 from unnest(p_eliminated) e where e is null or not(e=any(v_suspects)) or e=p_accused)
    then raise exception 'Invalid eliminations'; end if;
 select array(select distinct e from unnest(p_eliminated) e) into v_eliminated;

 if jsonb_typeof(p_connections) is distinct from 'array' then raise exception 'Invalid board'; end if;
 if jsonb_array_length(p_connections)>45 then raise exception 'Too many connections'; end if;
 for v_pair in select value from jsonb_array_elements(p_connections) loop
   if jsonb_typeof(v_pair)<>'array' then raise exception 'Invalid connection'; end if;
   if jsonb_array_length(v_pair)<>2 or v_pair->>0 is null or v_pair->>1 is null
      or v_pair->>0=v_pair->>1 or not ((v_pair->>0)=any(v_evidence)) or not ((v_pair->>1)=any(v_evidence))
      then raise exception 'Invalid connection'; end if;
   v_key:=jsonb_build_array(least(v_pair->>0,v_pair->>1),greatest(v_pair->>0,v_pair->>1));
   if not (v_connections @> jsonb_build_array(v_key)) then v_connections:=v_connections||jsonb_build_array(v_key); end if;
 end loop;
 -- A fixed evidence rubric: culprit 10, key evidence 5, valid board links 5.
 -- Incorrect extra links reduce the board component; duplicates give no benefit.
 select count(*) into v_matches from jsonb_array_elements(v_connections) p
 where v_solution.correct_connections @> jsonb_build_array(p);
 v_correct_count:=jsonb_array_length(v_solution.correct_connections);
 v_accuracy:=case when p_accused=v_solution.culprit_id then 10 else 0 end
   +case when (v_solution.scoring_rules->'supporting_evidence') ? p_support then 5 else 0 end
   +case when v_correct_count=0 then 0 else greatest(0,least(5,
      round(5.0*(2*v_matches-jsonb_array_length(v_connections))/v_correct_count)::integer)) end;
 select count(*) into v_matches from unnest(v_eliminated) e where e<>v_solution.culprit_id;
 v_elimination:=greatest(0,least(10,round(10.0*(v_matches-case when v_solution.culprit_id=any(v_eliminated) then 1 else 0 end)
   /(cardinality(v_suspects)-1))::integer));
 v_independence:=greatest(0,10-2*v_session.hints_used);
 v_elapsed:=greatest(0,least(2147483647,floor(extract(epoch from clock_timestamp()-v_session.started_at))))::integer;
 v_benchmark:=case v_case.difficulty when 'rookie' then 300 when 'investigator' then 600 else 1200 end;
 v_speed:=greatest(0,least(10,round(10.0-v_elapsed*5.0/v_benchmark)::integer));

 insert into public.case_attempts(user_id,case_id,difficulty,score,submitted_at,accuracy_score,
   elimination_score,hint_independence_score,speed_score,elapsed_seconds,hints_used,attempt_details,is_archive)
 values(v_user,p_case_id,v_case.difficulty,v_accuracy+v_elimination+v_independence+v_speed,now(),
   v_accuracy,v_elimination,v_independence,v_speed,v_elapsed,v_session.hints_used,
   jsonb_build_object('culprit_correct',p_accused=v_solution.culprit_id),
   v_session.started_at >= ((v_case.case_date+1)::timestamp at time zone 'Europe/London'));
 return jsonb_build_object('locked',true,'accepted',true,'archive',v_session.started_at >= ((v_case.case_date+1)::timestamp at time zone 'Europe/London'),'score',v_accuracy+v_elimination+v_independence+v_speed,
   'breakdown',jsonb_build_object('accuracy',v_accuracy,'elimination',v_elimination,'hint_independence',v_independence,'speed',v_speed));
end
$$;

create or replace function daily_case_internal.case_releases()
returns table(id text,difficulty text,title text,briefing jsonb,evidence jsonb,suspects jsonb,case_date date,resuming boolean)
language sql stable security definer set search_path='' as $$
 with bounds as (
   select statement_timestamp() as as_of,(statement_timestamp() at time zone 'Europe/London')::date as today
 )
 select c.id,c.difficulty,c.title,c.briefing,c.evidence,c.suspects,c.case_date,c.case_date<b.today
 from public.daily_cases c cross join bounds b
 where daily_case_internal.can_play_difficulty(c.difficulty) and c.published_at<=b.as_of
 and daily_case_internal.can_open_investigation(c.id,c.difficulty)
 and (
   (c.status='published' and c.case_date=b.today)
   or (
     c.case_date<b.today and c.status in ('published','archived')
     and (daily_case_internal.has_earned_investigator(c.id)
          or exists(select from public.case_sessions s where s.case_id=c.id and s.user_id=auth.uid()
                    and s.started_at < ((c.case_date+1)::timestamp at time zone 'Europe/London')))
     and not exists(select from public.case_attempts a where a.case_id=c.id and a.user_id=auth.uid())
   )
 )
 order by c.case_date desc,case c.difficulty when 'rookie' then 0 when 'investigator' then 1 else 2 end, c.id
$$;

create or replace function daily_case_internal.can_save_investigation(p_case_id text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
   select from public.case_sessions s join public.daily_cases c on c.id=s.case_id
   where s.user_id=auth.uid() and s.case_id=p_case_id and c.status in ('published','archived')
   and c.published_at<=statement_timestamp() and daily_case_internal.can_play_difficulty(c.difficulty)
   and (daily_case_internal.can_play_difficulty('master')
        or daily_case_internal.has_earned_investigator(c.id)
        or s.started_at < ((c.case_date+1)::timestamp at time zone 'Europe/London'))
 )
$$;
revoke all on function daily_case_internal.can_save_investigation(text) from public,anon,authenticated;

create or replace function daily_case_internal.case_reveal(p_case_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_case public.daily_cases%rowtype;
 v_solution public.case_solutions%rowtype;
 v_reveal jsonb;
 v_culprit text;
 v_clues jsonb;
 v_user uuid:=auth.uid();
begin
 if v_user is null or p_case_id is null or length(p_case_id)>100 then return null; end if;

 select c.* into v_case
 from public.daily_cases c
 join public.case_attempts a on a.case_id=c.id and a.user_id=v_user
 join public.case_sessions p on p.case_id=c.id and p.user_id=a.user_id
 where c.id=p_case_id and c.status in ('published','archived')
   and c.published_at<=statement_timestamp()
   and c.case_date<=(statement_timestamp() at time zone 'Europe/London')::date
   and a.submitted_at>=p.started_at and a.accuracy_score is not null
   and a.elimination_score is not null and a.hint_independence_score is not null and a.speed_score is not null
   and daily_case_internal.can_play_difficulty(c.difficulty)
   and (not a.is_archive or daily_case_internal.can_play_difficulty('master')
        or daily_case_internal.has_earned_investigator(c.id));
 if not found then return null; end if;

 select * into v_solution from public.case_solutions where case_id=v_case.id;
 v_reveal:=v_solution.scoring_rules->'explanation';
 if jsonb_typeof(v_reveal->'clues') is distinct from 'array' then return null; end if;
 if jsonb_array_length(v_reveal->'clues')<>2 or v_reveal->'clues'->>0=v_reveal->'clues'->>1
    or jsonb_typeof(v_reveal->'deduction') is distinct from 'string'
    or jsonb_typeof(v_reveal->'red_herring') is distinct from 'string'
    or length(btrim(v_reveal->>'deduction')) not between 1 and 800
    or length(btrim(v_reveal->>'red_herring')) not between 1 and 500
 then return null; end if;

 select s->>'name' into v_culprit from jsonb_array_elements(v_case.suspects) s where s->>'id'=v_solution.culprit_id;
 select jsonb_agg(e->>'name' order by x.position) into v_clues
 from jsonb_array_elements_text(v_reveal->'clues') with ordinality x(id,position)
 join jsonb_array_elements(v_case.evidence) e on e->>'id'=x.id and coalesce(e->>'name','')<>'';
 if v_culprit is null or v_clues is null or jsonb_array_length(v_clues)<>2 then return null; end if;
 return jsonb_build_object('culprit',v_culprit,'clues',v_clues,
   'deduction',v_reveal->>'deduction','red_herring',v_reveal->>'red_herring');
end
$$;
commit;

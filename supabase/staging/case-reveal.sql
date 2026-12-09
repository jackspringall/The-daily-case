-- After premium-archive.sql. All explanation text stays in case_solutions.
begin;
create function daily_case_internal.case_reveal(p_case_id text)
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
   and (not a.is_archive or daily_case_internal.can_play_difficulty('master'));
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
revoke all on function daily_case_internal.case_reveal(text) from public,anon,authenticated;
grant execute on function daily_case_internal.case_reveal(text) to authenticated;

create function public.daily_case_reveal(p_case_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select daily_case_internal.case_reveal(p_case_id);
$$;
revoke all on function public.daily_case_reveal(text) from public,anon,authenticated;
grant execute on function public.daily_case_reveal(text) to authenticated;
commit;

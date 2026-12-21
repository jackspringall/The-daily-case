-- Read-only release checks. Every row should pass after the candidate SQL.
with expected_rls(table_name) as (
 values ('daily_cases'),('case_solutions'),('case_sessions'),('case_attempts'),('case_progress'),('profiles')
), table_access(role_name,object_name,privilege_name,expected) as (
 values
 ('anon','daily_cases','SELECT',true),('authenticated','daily_cases','SELECT',true),
 ('authenticated','case_progress','SELECT',true),('anon','case_progress','SELECT',false),
 ('authenticated','case_progress','INSERT',false),('authenticated','case_progress','UPDATE',false),
 ('authenticated','case_progress','TRUNCATE',false),('authenticated','case_attempts','SELECT',false),
 ('authenticated','case_sessions','SELECT',false),('authenticated','case_solutions','SELECT',false),
 ('authenticated','profiles','SELECT',false),('anon','daily_cases','UPDATE',false)
), protected_columns(role_name,object_name,privilege_name) as (
 select role_name,object_name,privilege_name
 from (values ('anon'),('authenticated')) roles(role_name)
 cross join (values ('case_solutions'),('case_attempts'),('case_sessions'),('profiles')) rels(object_name)
 cross join (values ('SELECT')) privileges(privilege_name)
 union all
 select role_name,object_name,privilege_name
 from (values ('anon'),('authenticated')) roles(role_name)
 cross join (values ('case_solutions'),('case_attempts'),('case_sessions'),('case_progress')) rels(object_name)
 cross join (values ('INSERT'),('UPDATE')) privileges(privilege_name)
), function_access(role_name,signature,expected) as (
 values
 ('anon','public.daily_case_releases()',true),
 ('anon','public.daily_case_play(text,text,integer,text,text,text[],jsonb)',false),
 ('authenticated','public.daily_case_play(text,text,integer,text,text,text[],jsonb)',true),
 ('authenticated','public.save_case_progress(text,jsonb)',true),
 ('authenticated','public.daily_case_save_versioned(text,jsonb,integer)',true),
 ('anon','public.daily_case_save_versioned(text,jsonb,integer)',false),
 ('anon','public.save_case_progress(text,jsonb)',false),
 ('authenticated','public.daily_case_ranked_profile()',true),
 ('authenticated','public.daily_case_leaderboard(text,text,integer)',true),
 ('authenticated','public.start_case_session(text)',false),
 ('authenticated','public.submit_first_attempt(text,text,integer)',false)
)
select 'RLS: '||e.table_name as check_name,coalesce(c.relrowsecurity,false) as passed
 from expected_rls e left join pg_class c on c.oid=to_regclass('public.'||e.table_name)
union all
select role_name||' '||privilege_name||' public.'||object_name,
 coalesce(has_table_privilege(role_name,to_regclass('public.'||object_name),privilege_name)=expected,false)
 from table_access
union all
select role_name||' cannot '||privilege_name||' any column in public.'||object_name,
 coalesce(not has_any_column_privilege(role_name,to_regclass('public.'||object_name),privilege_name),false)
 from protected_columns
union all
select role_name||' EXECUTE '||signature,
 coalesce(has_function_privilege(role_name,to_regprocedure(signature),'EXECUTE')=expected,false)
 from function_access
order by check_name;

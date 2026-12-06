grant usage on schema auth to authenticated;
create table public.case_progress(user_id uuid not null references auth.users on delete cascade,case_id text not null,progress jsonb not null,updated_at timestamptz not null default now(),primary key(user_id,case_id));
alter table public.case_progress enable row level security;
create policy "Players can view own progress" on public.case_progress for select to authenticated using (auth.uid()=user_id);
create policy "Players can save own progress" on public.case_progress for insert to authenticated with check (auth.uid()=user_id);
create policy "Players can update own progress" on public.case_progress for update to authenticated using (auth.uid()=user_id);
grant select,insert,update on public.case_progress to authenticated;
create function public.save_case_progress(p_case_id text,p_progress jsonb)
returns void language plpgsql set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'You must be logged in'; end if;
 if p_case_id is null or length(trim(p_case_id))=0 then raise exception 'Invalid case ID'; end if;
 if p_progress is null or jsonb_typeof(p_progress)<>'object' then raise exception 'Invalid progress data'; end if;
 insert into public.case_progress (user_id,case_id,progress,updated_at)
 values (auth.uid(),p_case_id,p_progress,now())
 on conflict (user_id,case_id) do update set progress=excluded.progress,updated_at=now();
end
$$;
revoke execute on function public.save_case_progress(text,jsonb) from public,anon;
grant execute on function public.save_case_progress(text,jsonb) to authenticated;

create table public.daily_cases(id text primary key,difficulty text,status text,published_at timestamptz,suspects jsonb,evidence jsonb,case_date date,title text,briefing jsonb);
alter table public.daily_cases enable row level security;
create policy "Players can read published cases" on public.daily_cases for select to anon, authenticated using (true);
grant select on public.daily_cases to anon,authenticated;
create table public.case_sessions(user_id uuid,case_id text,started_at timestamptz,hints_used integer,primary key(user_id,case_id));
create table public.case_solutions(case_id text primary key,culprit_id text,correct_connections jsonb,scoring_rules jsonb);
create table public.case_attempts(user_id uuid,case_id text,difficulty text,score integer,submitted_at timestamptz,
 accuracy_score integer,elimination_score integer,hint_independence_score integer,speed_score integer,elapsed_seconds integer,
 hints_used integer,attempt_details jsonb,unique(user_id,case_id));
create function public.start_case_session(text) returns void language plpgsql as $$ begin end; $$;
create table public.profiles(user_id uuid primary key,display_name text);

-- Model the remaining legacy RPC shape, already inaccessible in production.
create function public.submit_first_attempt(text,text,integer) returns json language sql as $$select '{}'::json$$;
revoke execute on function public.submit_first_attempt(text,text,integer) from public,anon,authenticated;
alter table public.case_attempts enable row level security;
alter table public.case_sessions enable row level security;
alter table public.case_solutions enable row level security;
alter table public.profiles enable row level security;

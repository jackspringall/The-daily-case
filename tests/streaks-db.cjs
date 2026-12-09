const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {PGlite}=require("@electric-sql/pglite");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const owner="00000000-0000-0000-0000-000000000001";
const other="00000000-0000-0000-0000-000000000002";
(async()=>{
 const db=new PGlite();
 try {
  await db.exec(read("tests/auth/base.sql"));
  await db.exec(`
   create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   grant usage on schema auth to authenticated;
   create table auth.users(id uuid primary key);
   create table public.profiles(user_id uuid primary key,display_name text);
   create table public.daily_cases(id text primary key,difficulty text,status text,published_at timestamptz,
     case_date date,title text,briefing jsonb,suspects jsonb,evidence jsonb,unique(case_date,difficulty));
   alter table daily_cases enable row level security;
   create policy "Players can read published cases" on daily_cases for select to anon,authenticated using (true);
   grant select on daily_cases to anon,authenticated;
   create table public.case_sessions(user_id uuid,case_id text,started_at timestamptz,hints_used integer,primary key(user_id,case_id));
   create table public.case_solutions(case_id text primary key,culprit_id text,correct_connections jsonb,scoring_rules jsonb);
   create table public.case_progress(user_id uuid,case_id text,progress jsonb,updated_at timestamptz,primary key(user_id,case_id));
   create table public.case_attempts(user_id uuid,case_id text,difficulty text,score integer,submitted_at timestamptz,
      accuracy_score integer,elimination_score integer,hint_independence_score integer,speed_score integer,elapsed_seconds integer,hints_used integer,
      attempt_details jsonb,unique(user_id,case_id));
   create function public.start_case_session(text) returns void language plpgsql as $$ begin end; $$;
   create function public.submit_first_attempt(text,text,integer) returns void language sql as 'select';
  `);
  const apply=file=>db.exec(read("supabase/staging/"+file+".sql"));
  for(const migration of ["scored-cases","rankings","rotation","premium","release-hardening","save-revisions","premium-archive","case-reveal"])await apply(migration);
  const role=async(name,user="")=>{
   await db.exec("reset role; set role "+name);
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  };
  await db.query("insert into auth.users values($1),($2)",[owner,other]);
  for(const [id,dif,offset,status] of [
    ["rookie","rookie",0,"published"],["inv","investigator",0,"published"],["d1","rookie",-1,"published"],
    ["d2","rookie",-2,"archived"],["archive-only","rookie",-3,"archived"],["d4","rookie",-4,"archived"],
    ["d5","rookie",-5,"archived"],["d6","rookie",-6,"archived"],["d7","rookie",-7,"archived"],
    ["draft","master",0,"draft"],["future","rookie",1,"published"]
  ]){
   await db.query(`insert into public.daily_cases(id,difficulty,case_date,status,published_at,title,briefing,suspects,evidence)
      values($1,$2,(now() at time zone 'Europe/London')::date+$3::integer,$4,now()-interval '1 minute',$1,'"Fixture"',
      '[{"id":"a"},{"id":"b"},{"id":"c"}]','[{"id":"e1"},{"id":"e2"}]')`,[id,dif,offset,status]);
   await db.query(`insert into public.case_solutions values($1,'a','[["e1","e2"]]',
      '{"hints":["One","Two","Three"],"supporting_evidence":["e1"]}')`,[id]);
  }
  for(const id of ["d1","d2","d4","d5","d6","d7","draft","future","archive-only"]){
    await db.query(`insert into public.case_attempts(user_id,case_id,difficulty,score,submitted_at,is_archive)
      select $1,id,difficulty,40,now(),id='archive-only' from public.daily_cases where id=$2`,[owner,id]);
  }
  const profile=async()=> (await db.query("select public.daily_case_ranked_profile() as result")).rows[0].result;
  const standings=async()=> (await db.query("select * from public.daily_case_leaderboard('all')")).rows;
  await role("authenticated",owner);
  await db.query("select public.daily_case_set_leaderboard_profile('Tester',true)");
  const previous=await profile(), beforeRanks=await standings();
  assert.equal(previous.streak,2); // Yesterday's run holds through today; late completions credit the original daily case.
  assert.equal(previous.completed,6);
  await db.exec("reset role"); await apply("streaks"); await apply("streaks");
  await role("anon");
  await assert.rejects(profile(),/permission denied/);
  await role("authenticated",other);
  assert.deepEqual(await profile(),{alias:null,opt_in:false,points:0,completed:0,best:null,perfect:0,streak:0,longest_streak:0});
  await assert.rejects(db.query("select * from public.case_attempts"),/permission denied/);
  await role("authenticated",owner);
  assert.deepEqual(await profile(),{...previous,longest_streak:4});
  assert.deepEqual(await standings(),beforeRanks);
  const play=async(id,action)=>(await db.query("select public.daily_case_play($1,$2,1,'a','e1',array['b','c'],'[[\"e1\",\"e2\"]]') result",[id,action])).rows[0].result;
  for(const id of ["rookie","inv"]){
    assert.equal((await play(id,"start")).locked,false);
    assert.equal((await play(id,"submit")).accepted,true);
    assert.equal((await play(id,"submit")).accepted,false);
    assert.equal((await profile()).streak,3);
  }
  assert.equal((await profile()).longest_streak,4);
  assert.equal((await profile()).completed,8);
  await db.exec("reset role");
  await db.query("delete from public.case_attempts where case_id in ('rookie','inv','d1')");
  await role("authenticated",owner);
  assert.equal((await profile()).streak,0); // A date gap breaks current without erasing best.
  assert.equal((await profile()).longest_streak,4);
  // Explicit UK local-day boundaries: summer uses UTC+1; winter uses UTC.
  const dates=(await db.query(`select array[
   (timestamptz '2026-07-05 22:59+00' at time zone 'Europe/London')::date::text,
   (timestamptz '2026-07-05 23:00+00' at time zone 'Europe/London')::date::text,
   (timestamptz '2026-01-05 23:59+00' at time zone 'Europe/London')::date::text,
   (timestamptz '2026-01-06 00:00+00' at time zone 'Europe/London')::date::text] as dates`)).rows[0].dates;
  assert.deepEqual(dates,["2026-07-05","2026-07-06","2026-01-05","2026-01-06"]);
  console.log("PASS private current and best streaks, per-day deduplication, real RPC replay, London boundaries, archive/draft/future exclusion and unchanged leaderboard.");
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

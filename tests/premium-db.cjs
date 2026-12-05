const {PGlite}=require("@electric-sql/pglite");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
(async()=>{
 const db=new PGlite();
 try {
  const owner="00000000-0000-0000-0000-000000000001";
  const guest="00000000-0000-0000-0000-000000000002";
  await db.exec(`
 create role anon; create role authenticated; create schema auth;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated;
 create table daily_cases(id text primary key,difficulty text,status text,published_at timestamptz,suspects jsonb,evidence jsonb);
 alter table daily_cases enable row level security;
 create policy "Players can read published cases" on daily_cases for select to anon, authenticated using (true);
 grant select on daily_cases to anon,authenticated;
 create table case_sessions(user_id uuid,case_id text,started_at timestamptz,hints_used integer,primary key(user_id,case_id));
 create table case_solutions(case_id text primary key,culprit_id text,correct_connections jsonb,scoring_rules jsonb);
 create table case_attempts(user_id uuid,case_id text,difficulty text,score integer,submitted_at timestamptz,
   accuracy_score integer,elimination_score integer,hint_independence_score integer,speed_score integer,elapsed_seconds integer,
   hints_used integer,attempt_details jsonb,unique(user_id,case_id));
 create function public.start_case_session(text) returns void language plpgsql as $$ begin end; $$;
 `);
  await db.exec(`
   create role service_role bypassrls;
   create table auth.users(id uuid primary key);
   create table public.profiles(user_id uuid primary key,display_name text);
   alter table public.daily_cases add column case_date date,add column title text,add column briefing jsonb;
   grant select on public.case_attempts to authenticated;
  `);
  for(const name of ["scored-cases.sql","rankings.sql","rotation.sql","premium.sql"])await db.exec(fs.readFileSync(path.join(__dirname,"..","supabase","staging",name),"utf8"));
  await db.query("insert into auth.users values($1),($2)",[owner,guest]);
  for(const [id,dif,day] of [["rookie","rookie",0],["master","master",0],["master-old","master",-1],["master-future","master",1]]){
   await db.query(`
      insert into daily_cases(id,difficulty,status,published_at,case_date,title,briefing,suspects,evidence)
      values($1,$2,'published',now(),(now() at time zone 'Europe/London')::date+$3::int,$1,'""',$4,$5)
   `,[id,dif,day,JSON.stringify([{id:"a"},{id:"b"},{id:"c"}]),JSON.stringify([{id:"1"},{id:"2"}])]);
   await db.query("insert into case_solutions values($1,'a','[[\"1\",\"2\"]]', $2)",
    [id,JSON.stringify({hints:["One","Two","Three"],supporting_evidence:["1"]})]);
  }
  const role=async (role,id="")=>{
   await db.exec("reset role; set role "+role);
   return db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  };
  const ids=async(sql)=>(await db.query(sql)).rows.map(x=>x.id);
  const catalogue=()=>ids("select id from public.daily_case_releases()");
  const direct=()=>ids("select id from public.daily_cases order by id");
  const play=async(id,action)=>(await db.query("select public.daily_case_play($1,$2,1,'a','1',array['b','c'],'[[\"1\",\"2\"]]') as result",[id,action])).rows[0].result;
  const entitlement=async(id,status,period)=>{
    await db.exec("reset role");
    await db.query("insert into daily_case_internal.master_entitlements values($1,$2,now()+$3::interval) on conflict(user_id) do update set status=excluded.status,access_until=excluded.access_until",[id,status,period]);
  };
  await role("anon");
  assert.deepEqual(await catalogue(),["rookie"]);
  assert.deepEqual(await direct(),["rookie"]);
  await assert.rejects(play("master","start"),/permission denied/);
  await role("authenticated",owner);
  for(const action of ["start","hint","submit"])await assert.rejects(play("master",action),/not available/);
  assert.deepEqual(await catalogue(),["rookie"]);
  await assert.rejects(db.query("select * from daily_case_internal.master_entitlements"),/permission denied/);
  await assert.rejects(db.query("insert into daily_case_internal.master_entitlements values($1,'active',now()+interval '1 day')",[owner]),/permission denied/);
  assert.equal((await play("rookie","start")).locked,false);
  await entitlement(owner,"active","1 day");
  await role("authenticated",owner);
  assert.deepEqual(await catalogue(),["rookie","master"]);
  assert.deepEqual(await direct(),["master","rookie"]);
  await assert.rejects(play("master-future","start"),/not available/);
  await assert.rejects(play("master-old","start"),/not available/);
  await play("master","start");
  assert.deepEqual((await play("master","hint")).hints,["One"]);
  const result=await play("master","submit");
  assert.equal(result.score,48);
  assert.equal((await play("master","submit")).accepted,false);
  await db.query("select public.daily_case_set_leaderboard_profile('Tester',true)");
  assert.equal((await db.query("select * from public.daily_case_leaderboard('daily','master')")).rows[0].points,48);
  await assert.rejects(db.query("select * from public.case_attempts"),/permission denied/);
  await role("authenticated",guest);
  assert.deepEqual(await catalogue(),["rookie"]);
  assert.deepEqual((await db.query("select * from public.daily_case_leaderboard('daily','master')")).rows,[]);
  for(const [status,period] of [["active","-1 day"],["inactive","1 day"]]){
   await entitlement(owner,status,period);
   await role("authenticated",owner);
   assert.deepEqual(await catalogue(),["rookie"]);
   assert.deepEqual(await direct(),["rookie"]);
   for(const action of ["start","hint","submit"])await assert.rejects(play("master",action),/not available/);
   assert.equal((await db.query("select public.daily_case_ranked_profile()->>'points' as points")).rows[0].points,"48");
  }
  console.log("PASS premium gates: catalogue, direct case reads, gameplay and case rankings follow entitlement; expiry and cancellation deny immediately, prior score stays recorded, free play unaffected.");
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

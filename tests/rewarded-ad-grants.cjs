// Run from the repo with @electric-sql/pglite available: node tests/rewarded-ad-grants.cjs
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {PGlite}=require("@electric-sql/pglite");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const players=Array.from({length:6},(_,i)=>"00000000-0000-0000-0000-00000000000"+(i+1));
const [first,second,paid,expiring,resuming,delayed]=players;
const today="inv-today";
const fixture="simulated-provider";
const id="demo-reward-1";
(async()=>{
 const db=new PGlite();
 try{
  const base=read("tests/premium-db.cjs").split("await db.exec(`")[1].split("`);")[0];
  await db.exec(base);
  await db.exec(`
    create role service_role bypassrls;
    create table auth.users(id uuid primary key);
    create table public.profiles(user_id uuid primary key,display_name text);
    alter table public.daily_cases add column case_date date,add column title text,add column briefing jsonb,add unique(case_date,difficulty);
    create table public.case_progress(user_id uuid,case_id text,progress jsonb,updated_at timestamptz,primary key(user_id,case_id));
    create function public.submit_first_attempt(text,text,integer) returns void language sql as 'select';
  `);
  for(const file of ["scored-cases","rankings","rotation","premium","release-hardening","save-revisions","premium-archive","case-reveal","rewarded-ad-grants","rewarded-ad-gate","rewarded-ad-delivery","rewarded-ad-recovery","rewarded-ad-pending"]){
   await db.exec(read("supabase/staging/"+file+".sql"));
  }
  for(const p of players)await db.query("insert into auth.users values($1)",[p]);
  await db.query("insert into daily_case_internal.master_entitlements values($1,'active',now()+interval '1 day')",[paid]);
  for(const row of [[today,"investigator","published",0],["inv-yesterday","investigator","published",-1],["inv-tomorrow","investigator","published",1],["rookie","rookie","published",0],["master","master","draft",0]]) {
   await db.query(`
    insert into public.daily_cases(id,difficulty,status,case_date,published_at,title)
     values($1,$2,$3,(now() at time zone 'Europe/London')::date+$4::int,now()-interval '1 minute',$1)
   `,row);
  }
  for(const c of [today,"rookie"]){
   await db.query(`update public.daily_cases set briefing='"Test case"',
      suspects='[{"id":"a","name":"A"},{"id":"b","name":"B"},{"id":"c","name":"C"}]',
      evidence='[{"id":"e1","name":"Clue one"},{"id":"e2","name":"Clue two"}]' where id=$1`,[c]);
   await db.query(`insert into public.case_solutions(case_id,culprit_id,correct_connections,scoring_rules)
     values($1,'a','[["e1","e2"]]', '{"hints":["One","Two","Three"],"supporting_evidence":["e1"],"explanation":{"clues":["e1","e2"],"deduction":"Fixture.","red_herring":"Also a fixture."}}')`,[c]);
  }
  const role=async(name,user="")=>{
   await db.exec("reset role; set role "+name);
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  };
  const invoke=async(name,args)=> (await db.query("select public.daily_case_investigator_reward_"+name+
   "("+args.map((_,i)=>"$"+(i+1)).join(",")+") result",args)).rows[0].result;
  const prepare=c=>invoke("prepare",[c]);
  const begin=ticket=>invoke("begin",[ticket]);
  const status=c=>invoke("status",[c]);
  const record=(ticket,event=id)=>invoke("record",[ticket,fixture,event]);

  const rows=async(query,args=[])=>(await db.query(query,args)).rows;
  const catalogue=async c=>(await rows("select id from public.daily_case_releases() where id=$1",[c])).length;
  const details=async c=>(await rows("select evidence from public.daily_cases where id=$1",[c])).length;
  const offers=()=>rows("select * from public.daily_case_investigator_offer()");
  const pending=()=>rows("select * from public.daily_case_investigator_pending()");
  const play=async(c,action)=>(await rows(
   "select public.daily_case_play($1,$2,1,'a','e1',array['b','c'],'[[\"e1\",\"e2\"]]') result",[c,action]))[0].result;
  const save=async c=>(await rows("select public.daily_case_save_versioned($1,'{}',0) result",[c]))[0].result;
  const flag=async enabled=>{
   await db.exec("reset role");
   await db.query("update daily_case_internal.investigator_gate set enabled=$1",[enabled]);
  };
  await role("authenticated",resuming);
  assert.deepEqual(await offers(),[]);
  assert.equal((await play(today,"start")).locked,false);
  await role("anon");
  await assert.rejects(status(today),/permission denied/);
  await assert.rejects(prepare(today),/permission denied/);
  await assert.rejects(begin("00000000-0000-0000-0000-000000000099"),/permission denied/);
  await role("authenticated",first);
  assert.equal(await status(today),"locked");
  for(const c of ["inv-yesterday","inv-tomorrow","rookie","master","missing"]){
   assert.deepEqual(await prepare(c),{status:"unavailable"});
  }
  // The migration leaves the ordinary beta experience unchanged.
  assert.equal((await db.query("select id from public.daily_case_releases() where id=$1",[today])).rowCount,1);
  const ticket=(await prepare(today)).ticket;
  assert.match(ticket,/^[0-9a-f-]{36}$/);
  assert.equal((await prepare(today)).ticket,ticket);
  await assert.rejects(record(ticket),/permission denied/);
  await assert.rejects(db.exec("select * from daily_case_internal.rewarded_investigator"),/permission denied/);
  await role("authenticated",second);
  const other=(await prepare(today)).ticket;
  assert.notEqual(other,ticket);
  assert.equal(await begin(ticket),"unavailable");
  await role("authenticated",paid);
  assert.equal(await status(today),"premium");
  assert.deepEqual(await prepare(today),{status:"premium"});
  await role("authenticated",expiring);
  const old=(await prepare(today)).ticket;
  await db.exec("reset role");
  await db.query("update daily_case_internal.rewarded_investigator set expires_at=now()-interval '1 second' where ticket=$1",[old]);
  await flag(true);
  await role("anon");
  assert.equal(await catalogue(today),0);
  assert.equal(await details(today),0);
  assert.deepEqual(Object.keys((await offers())[0]).sort(),["case_date","id"]);
  assert.equal(await catalogue("rookie"),1);
  await role("authenticated",second);
  assert.equal(await catalogue(today),0);
  assert.equal(await details(today),0);
  assert.equal((await offers())[0].id,today);
  for(const a of ["start","hint","submit"])await assert.rejects(play(today,a),/unlock required/);
  await assert.rejects(save(today),/Start the case before saving/);
  await assert.rejects(db.query("select daily_case_internal.play_case_before_investigator_gate($1,'start',null,null,null,null,null)",[today]),/permission denied/);
  assert.equal((await play("rookie","start")).locked,false);
  await role("authenticated",paid);
  assert.equal(await catalogue(today),1);
  assert.deepEqual(await offers(),[]);
  assert.equal((await play(today,"start")).locked,false);
  await role("authenticated",resuming);
  assert.equal(await catalogue(today),1);
  assert.equal((await save(today)).saved,true);
  assert.equal((await play(today,"hint")).locked,false);
  await role("service_role");
  assert.equal(await record(old),false);
  assert.equal(await record("00000000-0000-0000-0000-000000000099"),false);
  assert.equal(await record(ticket,"invalid event spaces"),false);
  assert.equal(await record(ticket),false,"provider cannot grant before the signed-in owner reserves playback");
  await db.exec("reset role");
  await db.query("update daily_case_internal.rewarded_investigator set expires_at=now()+interval '3 seconds' where ticket=$1",[ticket]);
  await role("authenticated",first);
  const refreshed=await prepare(today);
  assert.equal(refreshed.ticket,ticket,"preflight refresh must not discard a valid ticket");
  assert.ok(Date.parse(refreshed.expires_at)-Date.now()>2*60*1000);
  assert.equal(await begin(ticket),"ready");
  assert.equal(await begin(ticket),"verifying","starting twice must not show a second ad");
  assert.deepEqual(await pending(),[{id:today}]);
  await role("authenticated",second);
  assert.deepEqual(await pending(),[]);
  await role("authenticated",first);
  assert.equal(await status(today),"verifying");
  assert.deepEqual(await prepare(today),{status:"verifying"});
  await role("service_role");
  assert.equal(await record(ticket),true);
  assert.equal(await record(ticket),true);
  assert.equal(await record(ticket,"different-reward"),false);
  assert.equal(await record(other),false);
  await assert.rejects(db.exec("select * from daily_case_internal.rewarded_investigator"),/permission denied/);
  await role("authenticated",first);
  assert.equal(await status(today),"unlocked");
  assert.deepEqual(await prepare(today),{status:"unlocked"});
  assert.equal(await catalogue(today),1);
  assert.equal(await details(today),1);
  assert.deepEqual(await offers(),[]);
  assert.equal((await play(today,"start")).locked,false);
  assert.equal((await save(today)).saved,true);
  assert.equal((await play(today,"hint")).locked,false);
  const firstResult=await play(today,"submit");
  assert.ok(Number.isInteger(firstResult.score));
  const replay=await play(today,"submit");
  assert.equal(replay.accepted,false);
  assert.equal(replay.score,firstResult.score);
  await role("authenticated",second);
  assert.equal(await status(today),"locked");
  await flag(false);
  await role("authenticated",second);
  assert.equal(await catalogue(today),1);
  assert.equal(await details(today),1);
  assert.deepEqual(await offers(),[]);
  await flag(true);
  await role("authenticated",expiring);
  const replacement=(await prepare(today)).ticket;
  assert.notEqual(replacement,old);
  assert.equal(await begin(replacement),"ready");
  await role("service_role");
  assert.equal(await record(old,"different-reward"),false);
  assert.equal(await record(replacement,"different-reward"),true);
  await db.exec("reset role");
  await role("authenticated",delayed);
  const late=(await prepare(today)).ticket;
  assert.equal(await begin(late),"ready");
  await db.exec("reset role");
  // Timestamped fixture: ad began on the case day and the callback arrives after
  // that London day changed, still within its synthetic callback window.
  await db.query("update public.daily_cases set case_date=case_date-2 where id=$1",[today]);
  await db.query("update daily_case_internal.rewarded_investigator set playback_at=playback_at-interval '2 days' where ticket=$1",[late]);
  await role("authenticated",delayed);
  assert.equal(await status(today),"verifying");
  assert.deepEqual(await prepare(today),{status:"verifying"});
  await role("service_role");
  assert.equal(await record(late,"delayed-after-rollover"),true);
  assert.equal(await record(late,"delayed-after-rollover"),true);
  await role("authenticated",delayed);
  assert.deepEqual(await pending(),[]);
  assert.equal(await status(today),"unlocked","reconnect recovers the original case grant without another ad");
  assert.equal(await status("inv-tomorrow"),"unavailable");
  assert.equal(await catalogue(today),1);
  assert.equal((await play(today,"start")).archive,true,"new starts after London midnight are practice only");
  assert.equal((await save(today)).saved,true);
  const lateResult=await play(today,"submit");
  assert.deepEqual([lateResult.archive,lateResult.accepted],[true,true]);
  assert.equal((await rows("select public.daily_case_reveal($1) as show",[today]))[0].show.culprit,"A");
  assert.deepEqual(await rows("select * from public.daily_case_archive()"),[],"earned case is not full Premium access");
  const lateProfile=(await rows("select public.daily_case_ranked_profile() as profile"))[0].profile;
  assert.equal(lateProfile.points,0,"late case cannot change ranked points");
  assert.equal(lateProfile.completed,0,"late case cannot change ranked completions");
  await role("authenticated",second);
  assert.equal(await catalogue(today),0);
  await assert.rejects(play(today,"start"),/unlock required/);
  await db.exec("reset role");
  await db.query("update public.case_sessions set started_at=started_at-interval '2 days' where user_id=$1 and case_id=$2",[resuming,today]);
  await role("authenticated",resuming);
  assert.equal(await catalogue(today),1);
  assert.equal((await play(today,"start")).archive,false);
  await role("authenticated",first);
  assert.equal(await status(today),"unlocked");
  await role("authenticated",second);
  assert.deepEqual(await prepare(today),{status:"unavailable"});
  await role("service_role");
  assert.equal(await record(other,"third-reward"),false);
  console.log("PASS provider-neutral rewarded grant: private tickets, role isolation, Premium bypass, expiry and rollover, callback replay and event uniqueness; feature flag, hidden details, start/save/score gates, Premium bypass, old-case resume, near-expiry refresh, one playback claim and delayed reward recovery.");
 }finally{await db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1});

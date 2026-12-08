// Run from the repo with @electric-sql/pglite available: node tests/rewarded-ad-grants.cjs
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {PGlite}=require("@electric-sql/pglite");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
const players=Array.from({length:4},(_,i)=>"00000000-0000-0000-0000-00000000000"+(i+1));
const [first,second,paid,expiring]=players;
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
  for(const file of ["scored-cases","rankings","rotation","premium","release-hardening","save-revisions","premium-archive","case-reveal","rewarded-ad-grants"]){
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
  const role=async(name,user="")=>{
   await db.exec("reset role; set role "+name);
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  };
  const invoke=async(name,args)=> (await db.query("select public.daily_case_investigator_reward_"+name+
   "("+args.map((_,i)=>"$"+(i+1)).join(",")+") result",args)).rows[0].result;
  const prepare=c=>invoke("prepare",[c]);
  const status=c=>invoke("status",[c]);
  const record=(ticket,event=id)=>invoke("record",[ticket,fixture,event]);

  await role("anon");
  await assert.rejects(status(today),/permission denied/);
  await assert.rejects(prepare(today),/permission denied/);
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
  await role("authenticated",paid);
  assert.equal(await status(today),"premium");
  assert.deepEqual(await prepare(today),{status:"premium"});
  await role("authenticated",expiring);
  const old=(await prepare(today)).ticket;
  await db.exec("reset role");
  await db.query("update daily_case_internal.rewarded_investigator set expires_at=now()-interval '1 second' where ticket=$1",[old]);
  await role("service_role");
  assert.equal(await record(old),false);
  assert.equal(await record("00000000-0000-0000-0000-000000000099"),false);
  assert.equal(await record(ticket,"invalid event spaces"),false);
  assert.equal(await record(ticket),true);
  assert.equal(await record(ticket),true);
  assert.equal(await record(ticket,"different-reward"),false);
  assert.equal(await record(other),false);
  await assert.rejects(db.exec("select * from daily_case_internal.rewarded_investigator"),/permission denied/);
  await role("authenticated",first);
  assert.equal(await status(today),"unlocked");
  assert.deepEqual(await prepare(today),{status:"unlocked"});
  await role("authenticated",second);
  assert.equal(await status(today),"locked");
  await role("authenticated",expiring);
  const replacement=(await prepare(today)).ticket;
  assert.notEqual(replacement,old);
  await role("service_role");
  assert.equal(await record(old,"different-reward"),false);
  assert.equal(await record(replacement,"different-reward"),true);
  await db.exec("reset role");
  await db.query("update public.daily_cases set case_date=case_date-2 where id=$1",[today]);
  await role("authenticated",first);
  assert.equal(await status(today),"unlocked");
  await role("authenticated",second);
  assert.deepEqual(await prepare(today),{status:"unavailable"});
  await role("service_role");
  assert.equal(await record(other,"third-reward"),false);
  console.log("PASS provider-neutral rewarded grant: private tickets, role isolation, Premium bypass, expiry and rollover, callback replay and event uniqueness; normal beta catalogue unchanged.");
 }finally{await db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1});

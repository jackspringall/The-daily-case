// Run: node tests/queue-plan.cjs (requires Python 3 and @electric-sql/pglite).
// An optional private pack list is accepted; neither SQL nor answers are printed.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const {PGlite}=require("@electric-sql/pglite");
const root=path.resolve(__dirname,"..");
const work=fs.mkdtempSync(path.join(os.tmpdir(),"daily-case-queue-"));
const example=path.join(work,"synthetic.json");
const tiers=["rookie","investigator","master"];
fs.writeFileSync(example,JSON.stringify(tiers.map(tier=>({
 id:"test-"+tier,difficulty:tier,title:"O'Clock",briefing:"Literal \\ and '",
 suspects:[1,2,3].map(n=>({id:"s"+n,name:"Suspect "+n,role:"Staff",description:"Example"})),
 evidence:[1,2,3,4].map(n=>({id:"e"+n,name:"Evidence "+n,description:"Example"})),
 solution:{culprit_id:"s1",supporting_evidence:["e1"],correct_connections:[["e1","e2"]],
  hints:["One","Two","Three"],explanation:{clues:["e1","e2"],deduction:"The record agrees.",red_herring:"An unrelated key."}}
}))),{mode:0o600});
const packs=process.argv.length>2?process.argv.slice(2).map(p=>path.resolve(p)):[example];
const run=(...args)=>spawnSync("python3",[path.join(root,"scripts/queue-cases.py"),...args],{encoding:"utf8",maxBuffer:4000000});
const future=new Date(Date.now()+86400e3*3).toISOString().slice(0,10);
function plan(layout,release=false){
 const got=run("--solution-layout",layout,"--require-explanations",...(release?["--release-free"]:[]),future,...packs);
 assert.equal(got.status,0,"Case plan generation failed");
 return got.stdout;
}
const read=f=>fs.readFileSync(path.join(root,f),"utf8");
async function verify(layout){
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
  if(layout==="legacy"){
   await db.exec("alter table public.case_solutions add column correct_deductions jsonb not null default '[]', add column created_at timestamptz not null default now();");
  }
  for(const name of ["scored-cases","rankings","rotation","premium","release-hardening","save-revisions","premium-archive","case-reveal"]){
   await db.exec(read("supabase/staging/"+name+".sql"));
  }
  const count=async()=>(await db.query("select count(*)::int n from public.daily_cases")).rows[0].n;
  const denied=async(sql,message)=>{
   await assert.rejects(db.exec(sql),message);
   await db.exec("rollback");
   assert.equal(await count(),0);
  };
  const wrong=layout==="legacy"?"current":"legacy";
  await denied(plan(wrong),/layout does not match/);
  await db.exec("grant select(culprit_id) on public.case_solutions to authenticated");
  await denied(plan(layout),/must not be readable/);
  await db.exec("revoke select(culprit_id) on public.case_solutions from authenticated");
  await db.exec("alter function public.daily_case_reveal(text) rename to queue_reveal_fixture");
  await denied(plan(layout),/Install the case reveal migration/);
  await db.exec("alter function public.queue_reveal_fixture(text) rename to daily_case_reveal");
  await denied(plan(layout,true).replace(future,"2000-01-01"),/no longer scheduled/);
  await db.exec(plan(layout,true));
  assert.equal(await count(),packs.length*tiers.length);
  const {rows:[{matched,drafts,pending}]}=await db.query(`
    select count(*) filter(where scoring_rules ? 'explanation')::int matched,
    count(*) filter(where status='draft' and difficulty='master' and published_at is null)::int drafts,
    count(*) filter(where status='published' and difficulty in ('rookie','investigator')
      and published_at=(case_date::timestamp at time zone 'Europe/London')
      and published_at>now())::int pending
    from public.daily_cases c join public.case_solutions s on s.case_id=c.id
  `);
  assert.equal(matched,packs.length*3);
  assert.equal(drafts,packs.length);
  assert.equal(pending,packs.length*2);
  await db.exec("set role anon");
  assert.deepEqual((await db.query("select * from public.daily_case_releases()")).rows,[]);
  await assert.rejects(db.query("select culprit_id from public.case_solutions"),/permission denied/);
 }finally{await db.close();}
}
(async()=>{
 assert.notEqual(run(future,example).status,0,"A plan must explicitly name its schema");
 await verify("current");
 await verify("legacy");
 console.log("PASS both case layouts; wrong layout, exposed solutions and stale plans blocked; scheduled releases private before London midnight.");
})().catch(err=>{console.error(err.message);process.exitCode=1;}).finally(()=>fs.rmSync(work,{force:true,recursive:true}));

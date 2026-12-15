import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
import {spawn,execFileSync} from "node:child_process";
import pg from "pg";
import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {SMTPServer} from "smtp-server";
import {once} from "node:events";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
const require=createRequire(import.meta.url);
const local=port=>"http://127.0.0.1:"+port;
const port={pg:54622,auth:54623,rest:54624,web:54625,smtp:54626};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const fixtures=path.join(root,"tests/auth");
for(const name of ["AUTH_BINARY","AUTH_MIGRATIONS","POSTGREST_BINARY","CHROMIUM_PATH","PG_NATIVE_DIR"])
 if(!process.env[name])throw new Error("Set "+name+" to a local test dependency");
const native=path.resolve(process.env.PG_NATIVE_DIR);
const pgUrl=(who)=>"postgres://"+who+":local_test_only@127.0.0.1:"+port.pg+"/postgres";
const state=fs.mkdtempSync(path.join(os.tmpdir(),"daily-case-auth-"));
const jwt=randomBytes(48).toString("hex");
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
const children=[];
function start(cmd,args,env,name){
 const log=fs.openSync(state+"/"+name+".log","w");
 const child=spawn(cmd,args,{env:{...process.env,...env},stdio:["ignore",log,log]});
 children.push(child);return child;
}
async function wait(fn){
 let last;
 for(let i=0;i<90;i++){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(250);}
 throw last||new Error("Timed out");
}
const read=p=>fs.readFileSync(p,"utf8");
const password="Local-Test-Password-563!";
const apiKey="local_only_no_gateway_key";
const inbox=new Map();
const smtp=new SMTPServer({disabledCommands:["AUTH","STARTTLS"],hideSTARTTLS:true,authOptional:true,
 onData(stream,session,callback){
  let body="";
  stream.on("data",b=>body+=b.toString());
  stream.once("end",()=>{for(const x of session.envelope.rcptTo)inbox.set(x.address,body);callback();});
 }});
let web,browser,sql;
try {
 fs.writeFileSync(state+"/pw","local_test_only\n",{mode:0o600});
 const lib={LD_LIBRARY_PATH:native+"/lib"};
 execFileSync(native+"/bin/initdb",["-D",state+"/pg","-U","postgres","--pwfile="+state+"/pw","--auth=scram-sha-256","--no-locale"],{env:{...process.env,...lib}});
 start(native+"/bin/postgres",["-D",state+"/pg","-h","127.0.0.1","-p",String(port.pg),"-c","unix_socket_directories="],lib,"postgres");
 sql=new pg.Pool({connectionString:pgUrl("postgres"),connectionTimeoutMillis:1500});
 await wait(async()=>{await sql.query("select 1");return true});
 await sql.query(read(path.join(fixtures,"base.sql")));
 await new Promise(resolve=>smtp.listen(port.smtp,"127.0.0.1",resolve));
 const env={
  DATABASE_URL:pgUrl("postgres")+"?options=-csearch_path%3Dauth%2Cpublic",GOTRUE_DB_DRIVER:"postgres",GOTRUE_DB_NAMESPACE:"auth",
  GOTRUE_API_HOST:"127.0.0.1",GOTRUE_API_PORT:String(port.auth),PORT:String(port.auth),
  API_EXTERNAL_URL:local(port.web),GOTRUE_SITE_URL:local(port.web),
  GOTRUE_JWT_SECRET:jwt,GOTRUE_JWT_EXP:"3600",GOTRUE_JWT_DEFAULT_GROUP_NAME:"authenticated",GOTRUE_JWT_AUD:"authenticated",
  GOTRUE_EXTERNAL_EMAIL_ENABLED:"true",GOTRUE_DISABLE_SIGNUP:"false",GOTRUE_MAILER_AUTOCONFIRM:"false",
  GOTRUE_SMTP_HOST:"127.0.0.1",GOTRUE_SMTP_PORT:String(port.smtp),GOTRUE_SMTP_ADMIN_EMAIL:"dailycase@example.test",
  GOTRUE_SMTP_SENDER_NAME:"Local Daily Case",GOTRUE_SMTP_MAX_FREQUENCY:"1s",GOTRUE_MAILER_URLPATHS_CONFIRMATION:"/auth/v1/verify",GOTRUE_MAILER_URLPATHS_RECOVERY:"/auth/v1/verify",
 };
 execFileSync(process.env.AUTH_BINARY,["migrate"],{env:{...process.env,...env,GOTRUE_DB_MIGRATIONS_PATH:process.env.AUTH_MIGRATIONS},stdio:"pipe"});
 start(process.env.AUTH_BINARY,["serve"],env,"gotrue");
 await wait(async()=> (await fetch(local(port.auth)+"/health")).ok);
 await sql.query(read(path.join(fixtures,"progress.sql")));
 for(const name of ["scored-cases.sql","rankings.sql","rotation.sql","premium.sql","release-hardening.sql","save-revisions.sql","premium-archive.sql","case-reveal.sql"])await sql.query(read(path.join(root,"supabase/staging",name)));
 const gate=(await sql.query(read(path.join(root,"supabase/staging/verify-free-beta.sql")))).rows;
 assert.deepEqual(gate.filter(row=>!row.passed),[]);
 const source={
   id:"auth-fixture",title:"Synthetic browser test",briefing:"This is a test fixture.",
   suspects:[{id:"suspect-one",name:"Test One",description:"Fixture",role:"Staff"},{id:"suspect-two",name:"Test Two",description:"Fixture",role:"Staff"}],
   evidence:[{id:"clue-first",name:"First sample clue",description:"Fixture"},{id:"clue-second",name:"Second sample clue",description:"Fixture"}],
   solution:{culprit_id:"suspect-one",correct_connections:[["clue-first","clue-second"]],hints:["Hint 1","Hint 2","Hint 3"],supporting_evidence:["clue-first"]}
 };
 await sql.query(`insert into daily_cases(id,difficulty,status,published_at,suspects,evidence,case_date,title,briefing)
 values($1,'rookie','published',now(),$2,$3,(now() at time zone 'Europe/London')::date,$4,$5)`,
 [source.id,JSON.stringify(source.suspects),JSON.stringify(source.evidence),source.title,JSON.stringify(source.briefing)]);
 await sql.query("insert into case_solutions values($1,$2,$3,$4)",[source.id,source.solution.culprit_id,JSON.stringify(source.solution.correct_connections),JSON.stringify({hints:source.solution.hints,supporting_evidence:source.solution.supporting_evidence,explanation:{clues:["clue-second","clue-first"],deduction:"The two records agree on the order of events.",red_herring:"The unused badge was signed back in."}})]);
 await sql.query(`insert into daily_cases(id,difficulty,status,published_at,suspects,evidence,case_date,title,briefing)
   select 'archive-fixture-'||n,case when n=2 then 'master' else 'rookie' end,'archived',
          now()-interval '2 days',suspects,evidence, ((now() at time zone 'Europe/London')::date-1),
          'Archive sample '||n,briefing from daily_cases cross join generate_series(1,26) n where id=$1`,[source.id]);
 await sql.query(`insert into case_solutions(case_id,culprit_id,correct_connections,scoring_rules)
   select 'archive-fixture-'||n,culprit_id,correct_connections,scoring_rules
   from case_solutions cross join generate_series(1,26) n where case_id=$1`,[source.id]);
 await sql.query(`insert into daily_cases(id,difficulty,status,published_at,suspects,evidence,case_date,title,briefing)
   select 'unreleased-archive-fixture','rookie','published',now()+interval '1 day',suspects,evidence,
          ((now() at time zone 'Europe/London')::date+1),'Unreleased fixture',briefing from daily_cases where id=$1`,[source.id]);
 start(process.env.POSTGREST_BINARY,[],{PGRST_DB_URI:pgUrl("authenticator"),PGRST_DB_SCHEMAS:"public",PGRST_DB_ANON_ROLE:"anon",
    PGRST_JWT_SECRET:jwt,PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:String(port.rest)},"postgrest");
 await wait(async()=> (await fetch(local(port.rest)+"/daily_cases")).ok);
 const html=read(path.join(root,"index.html")).replace("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0","/supabase.js")
  .replace(/const SUPABASE_URL = ".*?";/,'const SUPABASE_URL = "'+local(port.web)+'";')
  .replace(/const SUPABASE_KEY = ".*?";/,'const SUPABASE_KEY = "'+apiKey+'";');
 const libjs=read(path.join(root,"node_modules/@supabase/supabase-js/dist/umd/supabase.js"));
 web=createServer(async(req,res)=>{
  if(req.url==="/supabase.js"){res.writeHead(200,{"Content-Type":"application/javascript"});return res.end(libjs);}
  if(!/^\/(auth|rest)\/v1\//.test(req.url)){res.writeHead(200,{"Content-Type":"text/html"});return res.end(html);}
  const isAuth=req.url.startsWith("/auth/");
  const target=local(isAuth?port.auth:port.rest)+req.url.replace(/^\/(auth|rest)\/v1/,"");
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!["host","content-length","connection","accept-encoding"].includes(k)));
  // The local stand-in for the Supabase gateway strips the public project key for guests.
  if(headers.authorization==="Bearer "+apiKey)delete headers.authorization;
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const upstream=await fetch(target,{method:req.method,headers,redirect:"manual",
    ...(chunks.length?{body:Buffer.concat(chunks)}:{})});
   for(const [k,v] of upstream.headers)if(!["content-length","content-encoding","transfer-encoding"].includes(k))res.setHeader(k,v);
   res.writeHead(upstream.status);res.end(Buffer.from(await upstream.arrayBuffer()));
  }catch{res.writeHead(502);res.end("Unavailable");}
 });
 web.listen(port.web,"127.0.0.1");await once(web,"listening");
 const chromium=require("playwright").chromium;
 const executablePath=process.env.CHROMIUM_PATH;
 browser=await chromium.launch({executablePath,headless:true});
 const newPage=async()=>{const ctx=await browser.newContext({viewport:{width:390,height:844}});const page=await ctx.newPage();await page.goto(local(port.web));return page;};
 const enter=async(page,email)=>{await page.fill("#account-email",email);await page.fill("#account-password",password);};
 const checkText=async(page,sel,txt)=>page.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[sel,txt]);
 const mailLink=async(email)=>{
   const body=await wait(()=>inbox.get(email));
   const text=body.replace(/=\r?\n/g,"").replace(/=3D/g,"=").replace(/&amp;/g,"&");
   const match=text.match(/http:\/\/127\.0\.0\.1:\d+\/auth\/v1\/verify\?[^\s"<>]+/);
   if(!match)throw new Error("No local confirmation link");
   return match[0];
 };
 const confirm=async email=>{
   const link=await mailLink(email);
   assert.equal(new URL(link).searchParams.get("redirect_to"),local(port.web)+"/");
   const response=await fetch(link,{redirect:"manual"});
   assert.equal(response.status,303);
   assert.equal(new URL(response.headers.get("location")).origin,local(port.web));
 };
 const email="player-one@example.test";
 const a=await newPage();await enter(a,email);await a.click("#account-signup");
 await checkText(a,"#account-status","check your inbox");
 await a.click("#account-login");
 await checkText(a,"#account-status","Confirm your email before logging in.");
 await sleep(1100);
 inbox.delete(email);
 await a.getByRole("button",{name:"Resend confirmation"}).click();
 await checkText(a,"#account-status","check your inbox");
 assert.equal(new URL(await mailLink(email)).searchParams.get("redirect_to"),local(port.web)+"/");
 const fromEmail=await newPage();
 await fromEmail.goto(await mailLink(email));
 await checkText(fromEmail,"#account-status","Logged in as");
 assert.equal(new URL(fromEmail.url()).hash,"");
 await a.click("#account-login");
 await checkText(a,"#account-status","Logged in as");
 const startCase=page=>page.getByRole("button",{name:/Rookie: /}).click();
 await startCase(a);
 await checkText(a,"#game [role=status]","Progress will save");
 await a.locator('button[onclick="inspectEvidence(\'clue-first\')"]').click();
 await a.locator('button[onclick="collectEvidence(\'clue-first\')"]').click();
 await a.getByRole("tab",{name:"Hints",exact:true}).click();
 await a.getByRole("button",{name:"Reveal hint"}).first().click();
 await checkText(a,"#hintStatus","1 of 3");
 await a.getByRole("tab",{name:"Accusation",exact:true}).click();
 await a.locator("#accused").selectOption("suspect-one");
 await a.locator("#supportingEvidence").selectOption("clue-first");
 await checkText(a,"#game [role=status]","Progress saved");
 const b=await newPage();
 await enter(b,email);await b.click("#account-login");await checkText(b,"#account-status","Logged in as");
 await startCase(b);await checkText(b,"#game [role=status]","Saved investigation restored");
 assert.equal(await b.locator("#accused").inputValue(),"suspect-one");
 assert.equal(await b.locator("#supportingEvidence").inputValue(),"clue-first");
 await b.getByRole("tab",{name:"Hints",exact:true}).click();await checkText(b,"#hintStatus","1 of 3");
 await b.getByRole("button",{name:"Reveal hint"}).nth(1).click();
 await checkText(b,"#hintStatus","2 of 3");
 // Same account, two simultaneous browsers. An older revision cannot overwrite a save.
 await checkText(b,"#game [role=status]","Progress saved");
 await a.locator("#accused").selectOption("suspect-two");
 await checkText(a,"#game [role=status]","different save");
 const remote=(await b.evaluate(async()=>window.db.from("case_progress").select("progress").eq("case_id","auth-fixture").single())).data;
 assert.equal(remote.progress.accused,"suspect-one");
 await a.getByRole("button",{name:"Load the other save"}).click();
 await checkText(a,"#game [role=status]","Saved investigation restored");
 await a.getByRole("tab",{name:"Hints",exact:true}).click();
 await checkText(a,"#hintStatus","2 of 3");
 await a.getByRole("tab",{name:"Accusation",exact:true}).click();
 await a.locator("#accused").selectOption("suspect-two");
 await checkText(a,"#game [role=status]","Progress saved");
 await b.getByRole("tab",{name:"Accusation",exact:true}).click();
 await b.locator("#accused").selectOption("suspect-one");
 await checkText(b,"#game [role=status]","different save");
 await b.getByRole("button",{name:"Replace it with this tab’s progress"}).click();
 await checkText(b,"#game [role=status]","Progress saved");
 const replaced=(await a.evaluate(async()=>window.db.from("case_progress").select("progress").eq("case_id","auth-fixture").single())).data;
 assert.equal(replaced.progress.accused,"suspect-one");
 const other="player-two@example.test";
 const c=await newPage();await enter(c,other);await c.click("#account-signup");
 await checkText(c,"#account-status","check your inbox");await confirm(other);
 await c.click("#account-login");await checkText(c,"#account-status","Logged in as");
 await startCase(c);await checkText(c,"#game [role=status]","Progress will save");
 assert.equal(await c.locator("#accused").inputValue(),"");
 const rows= await c.evaluate(async()=>window.db.from("case_progress").select("case_id"));
 assert.deepEqual(rows.data,[]);
 const closedWrites=await c.evaluate(async()=>{
   const insert=await window.db.from("case_progress").insert({case_id:"unauthorized-slot",progress:{}});
   const unknown=await window.db.rpc("save_case_progress",{p_case_id:"unauthorized-slot",p_progress:{}});
   const big=await window.db.rpc("save_case_progress",{p_case_id:"demo-museum-ledger-rookie",p_progress:{note:"x".repeat(16385)}});
   const demo=await window.db.rpc("save_case_progress",{p_case_id:"demo-museum-ledger-rookie",p_progress:{inspected:[]}});
   const priv=await window.db.from("case_solutions").select("case_id");
   return {insert:!!insert.error,unknown:!!unknown.error,big:!!big.error,demo:!demo.error,priv:!!priv.error};
 });
 assert.deepEqual(closedWrites,{insert:true,unknown:true,big:true,demo:true,priv:true});
 await b.click("#account-logout");await checkText(b,"#account-status","Create an account");
 assert.equal(await b.locator("#game").isVisible(),false);
 // Request recovery through the browser. The only mail destination is test SMTP.
 const requester=await newPage();
 const generic="If that email has an account";
 const unknown="not-registered@example.test";
 await requester.fill("#account-email",unknown);
 await requester.click("#account-reset");
 await checkText(requester,"#account-status",generic);
 assert.equal(inbox.has(unknown),false);
 inbox.delete(email);
 await requester.fill("#account-email",email);
 await requester.click("#account-reset");
 await checkText(requester,"#account-status",generic);
 const resetLink=await mailLink(email);
 const recovered=await newPage();
 await recovered.goto(resetLink);
 await recovered.locator("#account-recovery").waitFor({state:"visible"});
 await checkText(recovered,"#account-status","Choose a new password");
 assert.equal(new URL(recovered.url()).hash,"");
 const newPassword="Test-Recovered-Password-32!";
 await recovered.fill("#account-new-password",newPassword);
 await recovered.getByRole("button",{name:"Save new password"}).click();
 await checkText(recovered,"#account-status","Password changed");
 assert.equal(await recovered.locator("#account-recovery").isVisible(),false);
 await enter(recovered,email);
 await recovered.click("#account-login");
 await checkText(recovered,"#account-status","That email or password didn’t match.");
 await recovered.fill("#account-password",newPassword);
 await recovered.click("#account-login");
 await checkText(recovered,"#account-status","Logged in as");
 await startCase(recovered);await checkText(recovered,"#game [role=status]","Saved investigation restored");
 assert.equal(await recovered.locator("#accused").inputValue(),"suspect-one");
 const reused=await newPage();
 await reused.goto(resetLink);
 assert.equal(await reused.locator("#account-recovery").isVisible(),false);
 // Complete a ranked attempt before the archive flow when rehearsing a restore.
 if(process.env.PG_CLIENT_DIR){
  await recovered.getByRole("button",{name:"Review accusation"}).click();
  await recovered.getByRole("button",{name:"Submit final accusation"}).click();
  await checkText(recovered,"#game > p[role=status]","Ranked attempt closed");
 }
 assert.equal(await recovered.locator("#archivePanel").isVisible(),false);
 await sql.query(`insert into daily_case_internal.master_entitlements
  select id,'active',now()+interval '1 day' from auth.users where email=$1`,[email]);
 await recovered.reload();await checkText(recovered,"#account-status","Logged in as");
 await recovered.locator("#archivePanel").waitFor({state:"visible"});
 assert.equal(await recovered.locator("#archiveList button").count(),24);
 await recovered.getByRole("button",{name:"Show older cases"}).click();
 await recovered.waitForFunction(()=>document.querySelectorAll("#archiveList button").length===26);
 assert.equal(await recovered.getByText("Unreleased fixture").count(),0);
 const rankedBefore=await recovered.evaluate(async()=>(await window.db.rpc("daily_case_ranked_profile")).data);
 await recovered.getByRole("button",{name:/Rookie: Archive sample 1 \(/}).click();
 await checkText(recovered,"#caseNotice","Your score is private");
 await checkText(recovered,"#game > p[role=status]","Progress will save");
 await recovered.getByRole("button",{name:"Inspect evidence"}).first().click();
 await recovered.getByRole("button",{name:"Collect",exact:true}).first().click();
 await recovered.getByRole("tab",{name:"Accusation"}).click();
 await recovered.locator("#accused").selectOption("suspect-one");
 await recovered.locator("#supportingEvidence").selectOption("clue-first");
 await checkText(recovered,"#game > p[role=status]","Progress saved");
 const reveal=async(page,id)=>await page.evaluate(async p_case_id=>{
   const {data,error}=await window.db.rpc("daily_case_reveal",{p_case_id});
   return {data,error:!!error};
 },id);
 assert.equal(await recovered.locator("#caseReveal").isVisible(),false);
 assert.deepEqual(await reveal(recovered,"archive-fixture-1"),{data:null,error:false});
 await recovered.getByRole("button",{name:"Review accusation"}).click();
 assert.equal(await recovered.locator("#caseReveal").isVisible(),false);
 await recovered.getByRole("button",{name:"Submit final accusation"}).click();
 await checkText(recovered,"#game > p[role=status]","Archive case closed");
 await checkText(recovered,"#caseRevealBody","Culprit: Test One");
 assert.equal(await recovered.locator("#caseReveal").getAttribute("open"),"");
 assert.deepEqual(await recovered.locator("#caseRevealBody li").allTextContents(),["Second sample clue","First sample clue"]);
 await checkText(recovered,"#caseRevealBody","The two records agree on the order of events.");
 await checkText(recovered,"#caseRevealBody","The unused badge was signed back in.");
 assert.deepEqual(await reveal(c,"archive-fixture-1"),{data:null,error:false});
 await checkText(recovered,"#officialResult","/50");
 const rankedAfter=await recovered.evaluate(async()=>(await window.db.rpc("daily_case_ranked_profile")).data);
 assert.deepEqual(rankedAfter,rankedBefore);
 await recovered.getByRole("button",{name:/All cases/}).click();
 await recovered.getByRole("button",{name:/Rookie: Archive sample 1 \(/}).click();
 await recovered.getByRole("tab",{name:"Accusation"}).click();
 await checkText(recovered,"#caseNotice","Practice replay");
 assert.equal(await recovered.locator("#caseReveal").getAttribute("open"),null);
 await recovered.getByText("How the case was solved",{exact:true}).click();
 await checkText(recovered,"#caseRevealBody","Culprit: Test One");
 await recovered.getByRole("button",{name:/All cases/}).click();
 await recovered.getByRole("button",{name:/Master Detective: Archive sample 2 \(/}).click();
 await checkText(recovered,"#game > p[role=status]","Progress will save");
 await recovered.getByRole("tab",{name:"Hints"}).click();
 await recovered.getByRole("button",{name:"Reveal hint"}).first().click();
 await checkText(recovered,"#hintStatus","1 of 3");
 await sql.query(`update daily_case_internal.master_entitlements set access_until=now()-interval '1 second'
   where user_id=(select id from auth.users where email=$1)`,[email]);
 const denied=await recovered.evaluate(async()=>{
   const list=await window.db.rpc("daily_case_archive");
   const hint=await window.db.rpc("daily_case_play",{p_case_id:"archive-fixture-2",p_action:"hint",p_level:2});
   const pastFree=await window.db.rpc("daily_case_play",{p_case_id:"archive-fixture-1",p_action:"start"});
   const detail=await window.db.rpc("daily_case_archive_case",{p_case_id:"archive-fixture-2"});
   const save=await window.db.rpc("daily_case_save_versioned",{p_case_id:"archive-fixture-2",p_progress:{},p_expected:0});
   const today=await window.db.rpc("daily_case_releases");
   return {empty:list.data?.length===0,hintDenied:!!hint.error,freePastDenied:!!pastFree.error,detailEmpty:detail.data?.length===0,saveDenied:!!save.error,today:today.data?.some(x=>x.id==="auth-fixture")};
 });
 assert.deepEqual(denied,{empty:true,hintDenied:true,freePastDenied:true,detailEmpty:true,saveDenied:true,today:true});
 await sql.query(`insert into public.case_sessions(user_id,case_id,started_at,hints_used)
  select u.id,c.id,((c.case_date::timestamp + interval '20 hours') at time zone 'Europe/London'),0
  from auth.users u cross join public.daily_cases c where u.email=$1 and c.id='archive-fixture-3'`,[other]);
 await c.reload();await checkText(c,"#account-status","Logged in as");
 const carryover=await c.evaluate(async()=>{
   const list=await window.db.rpc("daily_case_releases");
   const started=await window.db.rpc("daily_case_play",{p_case_id:"archive-fixture-3",p_action:"start"});
   const finished=await window.db.rpc("daily_case_play",{p_case_id:"archive-fixture-3",p_action:"submit",
     p_accused:"suspect-one",p_support:"clue-first",p_eliminated:[],p_connections:[]});
   const stats=await window.db.rpc("daily_case_ranked_profile");
   return {visible:list.data?.some(x=>x.id==="archive-fixture-3"&&x.resuming),started:started.data?.archive,
      finish:finished.data?.archive,count:stats.data?.completed};
 });
 assert.deepEqual(carryover,{visible:true,started:false,finish:false,count:1});
 assert.deepEqual(await reveal(recovered,"archive-fixture-1"),{data:null,error:false});
 // Optional logical backup drill. Source and restore target are synthetic local databases.
 if(process.env.PG_CLIENT_DIR){
  const clientDir=path.resolve(process.env.PG_CLIENT_DIR);
  const pgTool=(name,args)=>execFileSync(path.join(clientDir,name),args,{env:{...process.env,PGPASSWORD:"local_test_only"},stdio:"pipe",timeout:30000});
  const stateRows=async db=>(await db.query(`
    select 'saves' part,coalesce(jsonb_agg(to_jsonb(p) order by p.user_id,p.case_id),'[]') payload from public.case_progress p
    union all select 'scores',coalesce(jsonb_agg(to_jsonb(a) order by a.user_id,a.case_id),'[]') from public.case_attempts a
    union all select 'solutions',coalesce(jsonb_agg(to_jsonb(s) order by s.case_id),'[]') from public.case_solutions s
    union all select 'access',coalesce(jsonb_agg(to_jsonb(e) order by e.user_id),'[]') from daily_case_internal.master_entitlements e
    union all select 'players',coalesce(jsonb_agg(jsonb_build_object('id',id,'confirmed',email_confirmed_at is not null) order by id),'[]') from auth.users
    order by part`)).rows;
  const original=await stateRows(sql);
  assert.ok(original.find(row=>row.part==="saves").payload.length>=1);
  const attempts=original.find(row=>row.part==="scores").payload;
  assert.equal(attempts.filter(a=>!a.is_archive).length,2);
  assert.equal(attempts.filter(a=>a.is_archive).length,1);
  assert.equal(original.find(row=>row.part==="players").payload.length,2);
  const archive=path.join(state,"synthetic-backup.dump");
  const common=["--host=127.0.0.1","--port="+port.pg,"--username=postgres","--no-password"];
  try{
   pgTool("pg_dump",[...common,"--format=custom","--file="+archive,"--dbname=postgres"]);
   fs.chmodSync(archive,0o600);
   await sql.query("create database restored_case_test template template0");
   pgTool("pg_restore",[...common,"--exit-on-error","--single-transaction","--dbname=restored_case_test",archive]);
   const restored=new pg.Client({connectionString:pgUrl("postgres").replace(/\/postgres$/, "/restored_case_test")});
   await restored.connect();
   try{
    assert.deepEqual(await stateRows(restored),original);
    const checks=(await restored.query(read(path.join(root,"supabase/staging/verify-free-beta.sql")))).rows;
    assert.ok(checks.length>=20);
    assert.deepEqual(checks.filter(row=>!row.passed),[]);
    const playerIds=(await restored.query("select id,email from auth.users")).rows;
    const identify=async address=>{
     const id=playerIds.find(player=>player.email===address).id;
     await restored.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)",[id,JSON.stringify({sub:id,role:"authenticated"})]);
    };
    const expectedReveal={culprit:"Test One",clues:["Second sample clue","First sample clue"],deduction:"The two records agree on the order of events.",red_herring:"The unused badge was signed back in."};
    const getReveal=async id=>(await restored.query("select public.daily_case_reveal($1) result",[id])).rows[0].result;
    const getArchive=async()=>(await restored.query("select * from public.daily_case_archive()")).rows;
    await restored.query("begin");
    try{
     await restored.query("set local role authenticated");
     await identify(email);
     const owned=(await restored.query("select progress,save_revision from public.case_progress where case_id=$1",[source.id])).rows;
     assert.equal(owned.length,1);
     assert.equal(owned[0].progress.accused,"suspect-one");
     assert.ok(owned[0].save_revision>=1);
     const replay=(await restored.query("select public.daily_case_play($1,'start') result",[source.id])).rows[0].result;
     assert.equal(replay.locked,true);
     assert.equal(replay.score,attempts.find(a=>a.case_id===source.id).score);
     assert.deepEqual(await getReveal(source.id),expectedReveal);
     assert.equal(await getReveal("archive-fixture-1"),null,"Archived reveal remains locked after Premium expiry");
     assert.deepEqual(await getArchive(),[],"Expired archive stays locked after restore");
     await identify(other);
     assert.equal(await getReveal(source.id),null,"A different account must not see the ranked reveal");
     assert.equal(await getReveal("archive-fixture-1"),null);
     assert.deepEqual(await getReveal("archive-fixture-3"),expectedReveal);
     assert.equal((await restored.query("select 1 from public.case_progress where case_id=$1",[source.id])).rowCount,0);
    }finally{await restored.query("rollback");}
    await restored.query("begin");
    try{
     await restored.query(`update daily_case_internal.master_entitlements set access_until=now()+interval '1 hour'
       where user_id=(select id from auth.users where email=$1)`,[email]);
     await restored.query("set local role authenticated");
     await identify(email);
     assert.deepEqual(await getReveal("archive-fixture-1"),expectedReveal);
     assert.ok((await getArchive()).length>0);
     assert.equal(await getReveal("archive-fixture-2"),null,"Playing but not submitting must never unlock the reveal");
     assert.equal(await getReveal("unreleased-archive-fixture"),null);
    }finally{await restored.query("rollback");}
   }finally{await restored.end();}
  }finally{fs.rmSync(archive,{force:true});}
  console.log("PASS local PostgreSQL logical restore: saved progress and revisions, confirmed identities, first score and replay lock, private case reveals, archive membership and expiry, release permissions and player isolation.");
 }
 console.log("PASS case reveal: hidden before submit, visible after submit, opt-in on replay, private across accounts and protected after expiry.");
 console.log("PASS Premium archive: 26 released cases accessible across pages, no ranked-profile points, second case and hints, no future cases, expiry protection and today’s free case unaffected.");
 console.log("PASS real local Auth + PostgREST/Postgres + two independent browser sessions: email signup/confirmation, verified sign-in, autosave/restore, other-account isolation, version-conflict resolution, blocked arbitrary writes and compatible demo saves, logout, and password recovery preserving the saved case.");
}finally{
 if(sql)await sql.end();
 if(browser)await browser.close();
 web?.close();smtp.close();
 for(const child of children.toReversed())child.kill("SIGTERM");
 console.log("Local diagnostic logs:",state);
}

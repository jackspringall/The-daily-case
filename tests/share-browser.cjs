const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const origin="https://daily-case.test";
const row={id:"rookie-closed-case",case_date:"2026-12-09",difficulty:"rookie",title:"The Blank Key",briefing:"Fixture",suspects:[{id:"keeper",name:"Private culprit",description:"Description",role:"Manager"}],evidence:[{id:"key",name:"Private clue",description:"Description"}]};
const html=fs.readFileSync(new URL("../index.html","file://"+__filename),"utf8").replace('const SUPABASE_KEY = "unconfigured";','const SUPABASE_KEY = "sb_publishable_fixture";');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
 try{
  async function open({account=true,accept=true,rollover=false,noRookie=false,path="/"}={}){
   const page=await b.newPage({viewport:{width:375,height:820},isMobile:true});
   const captures=[];
   const browserErrors=[];
   page.on("pageerror",e=>browserErrors.push(e.message));
   await page.exposeFunction("capture",x=>captures.push(x));
   await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async x=>capture(x)}});
    Object.defineProperty(navigator,"share",{configurable:true,value:async x=>capture(x)});
    Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
   });
   const wanted=rollover?{...row,id:"today-rookie",case_date:"2026-12-10",title:"The Next Case"}:row;
   const result={accepted:accept,locked:true,score:42,breakdown:{accuracy:20,elimination:8,hint_independence:9,speed:5}};
   const sdk=`window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:${account?'({user:{id:"private-user",email:"private@example.test"}})':"null"}}}),onAuthStateChange(){}},from:()=>({select(){return this},eq(){return this},maybeSingle(){return {data:null}}}),rpc:(name,p)=>{if(name==="daily_case_releases")return {data:${JSON.stringify(noRookie?[]:[wanted])}};if(name==="daily_case_play"){if(p.p_action==="submit"||!${accept})return {data:${JSON.stringify(result)}};return {data:{locked:false,hints:[]}};}if(name==="daily_case_ranked_profile")return {data:{completed:4,points:120,perfect:0,best:42,streak:1,longest_streak:3,opt_in:false}};if(name==="daily_case_save_versioned")return {data:{saved:true,revision:1}};return {data:[]};}})};`;
   await page.route("**/*",route=>route.request().resourceType()==="document"&&route.request().url().startsWith(origin+"/")?route.fulfill({contentType:"text/html",body:html}):route.request().url().endsWith("/supabase-js@2.120.0")?route.fulfill({contentType:"text/javascript",body:sdk}):route.abort());
   await page.goto(origin+path);
   return {page,captures,browserErrors};
  }
  const a=await open(), p=a.page;
  await p.locator("#rankingStats").getByText("Current streak",{exact:false}).waitFor();
  assert.match(await p.locator("#rankingStats").innerText(),/Current streak\s+1 day/);
  assert.match(await p.locator("#rankingStats").innerText(),/Longest streak\s+3 days/);
  await p.getByRole("button",{name:"Rookie: The Blank Key"}).click();
  await p.getByText("Progress will save as you play.").waitFor();
  await p.getByRole("button",{name:"Inspect evidence"}).click();
  await p.getByRole("button",{name:"Collect",exact:true}).click();
  await p.getByRole("tab",{name:"Accusation"}).click();
  await p.locator("#accused").selectOption("keeper");
  await p.locator("#supportingEvidence").selectOption("key");
  await p.getByRole("button",{name:"Review accusation"}).click();
  await p.getByRole("button",{name:"Submit final accusation"}).click();
  await p.getByRole("button",{name:"Copy challenge"}).click();
  await p.getByText("Challenge copied.").waitFor();
  const copied=a.captures[0];
  assert.match(copied,/42\/50/);assert.match(copied,/9 December 2026/);
  assert.doesNotMatch(copied,/Private culprit|Private clue|private-user|private@example/);
  const u=new URL(copied.split("\n")[1]);
  assert.deepEqual([...u.searchParams.entries()],[["rookie",row.id],["date",row.case_date]]);
  await p.getByRole("button",{name:"Share score",exact:true}).click();
  await p.waitForTimeout(120);
  assert.equal(a.captures[1].url,u.href);
  const same=await open({account:false,path:u.pathname+u.search});
  await same.page.getByText(/Sign in to play for a ranked score/).waitFor();
  await same.page.getByRole("button",{name:"Open the Rookie case"}).click();
  await same.page.getByText(/Log in to start a ranked case/).waitFor();
  const next=await open({account:false,rollover:true,path:u.pathname+u.search});
  await next.page.getByText(/isn’t open for daily play/).waitFor();
  assert.equal(await next.page.getByRole("button",{name:"Open the Rookie case"}).count(),0);
  await next.page.getByRole("button",{name:"Play the practice case"}).click();
  await next.page.getByText("PRACTICE · UNRANKED",{exact:true}).waitFor();
  assert.equal(await next.page.getByRole("button",{name:"Copy challenge"}).count(),0);

  const noRookie=await open({account:false,noRookie:true,path:u.pathname+u.search});
  await noRookie.page.getByText(/No Rookie case is open today/).waitFor();
  assert.doesNotMatch(await noRookie.page.locator("#shareInviteText").innerText(),/below/);
  assert.equal(await noRookie.page.getByRole("link",{name:"Try guest practice instead"}).isVisible(),true);
  const replay=await open({accept:false});
  await replay.page.getByRole("button",{name:"Rookie: The Blank Key"}).click();
  await replay.page.getByText(/Replay is unranked/).waitFor();
  assert.equal(await replay.page.getByRole("button",{name:"Copy challenge"}).count(),0);
  assert.deepEqual([a,same,next,noRookie,replay].flatMap(x=>x.browserErrors),[]);
  console.log("PASS first-score share, copy and native controls, no spoilers or identities, sign-in and expiry fallback, practice and replay excluded");
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

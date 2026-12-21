// Run with Playwright and a local Chromium. No advertiser, network or live data.
const {chromium}=require("playwright");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const source=fs.readFileSync(path.join(__dirname,"../rewarded-investigator.mjs"),"utf8");
const url="https://rewarded.fixture";
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
 let user=null,mode="locked",nextClaim="ready",supply="full",providerLoads=0,shows=0,opened=0,caseOffered=true;
 const context=await browser.newContext({viewport:{width:360,height:780},isMobile:true});
 const page=await context.newPage();
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 try{
  await page.exposeFunction("sessionFixture",()=>user);
  await page.exposeFunction("adFixture",kind=>{
   if(kind==="load")return ++providerLoads>0&&supply==="full";
   if(kind==="show"){shows++;return "client-claimed-reward";}
   if(kind==="unlock"){opened++;return true;}
  });
  await page.exposeFunction("rpcFixture",(name,args={})=>{
   const id="inv-case-test";
   let data;
   if(name==="offer")data=caseOffered&&[null,"A","B"].includes(user)&&mode!=="unlocked"?[{id}]:[];
   if(name==="pending")data=user==="A"&&mode==="verifying"?[{id}]:[];
   if(name==="reward_status")data=user==="A"?mode:"locked";
   if(name==="reward_prepare")data={status:mode==="verifying"?"verifying":"pending",ticket:"00000000-0000-0000-0000-000000000123"};
   if(name==="reward_begin"){
    assert.match(args.p_ticket,/^[0-9-]{36}$/);
    data=nextClaim;
    if(data==="ready")mode="verifying";
   }
   return {data};
  });
  await page.route("**/*",r=>{
   const address=r.request().url();
   if(address===url+"/rewarded.mjs")return r.fulfill({contentType:"text/javascript",body:source});
   if(address!==url+"/")return r.abort();
   return r.fulfill({contentType:"text/html",body:`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
     <button id="rookie">Play Rookie</button><section id="account-panel" tabindex="-1"></section><section hidden id="reward"></section>
     <script type=module>
      import {mountRewardedInvestigator} from "/rewarded.mjs";
      const db={auth:{getSession:async()=>{const id=await sessionFixture();return {data:{session:id?{user:{id}}:null}}}},
       rpc:(name,args)=>rpcFixture(name.replace("daily_case_investigator_",""),args)};
      const provider={load:async()=>await adFixture("load")?{show:()=>adFixture("show"),dispose(){}}:null};
      const root=document.querySelector("#reward");
      // Keep the automatic timer out of this manual-check scenario: it could
      // consume the verified reward just before Playwright clicks Check unlock.
      const ui=mountRewardedInvestigator({db,provider,root,onUnlocked:()=>adFixture("unlock"),pollMs:60000,pollLimit:1});
      window.refreshReward=ui.refresh; void ui.refresh();
     </script>`});
  });
  const button=n=>page.getByRole("button",{name:n,exact:true});
  const status=s=>page.getByRole("status").getByText(s,{exact:false}).waitFor();
  const refresh=()=>page.evaluate(()=>window.refreshReward());
  await page.goto(url+"/");await status("Log in");
  await button("Player account").click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),"account-panel");
  assert.equal(providerLoads,0);
  user="A";await refresh();await button("Unlock Investigator").click();await button("No thanks").click();
  assert.equal(providerLoads,0);
  assert.equal(await button("Play Rookie").isEnabled(),true);
  supply="empty";await button("Unlock Investigator").click();await button("Watch ad").click();
  await status("No ad is available");assert.equal(shows,0);
  supply="full";nextClaim="unavailable";await button("Try again").click();await button("Watch ad").click();
  await status("No ad is available");assert.equal(shows,0);
  nextClaim="ready";await button("Try again").click();await button("Watch ad").click();
  await status("Checking your unlock");assert.equal(shows,1);
  await button("Check unlock").click();assert.equal(opened,0,"browser-only signal must not unlock");
  caseOffered=false;
  await page.reload();await status("Checking your unlock");
  assert.equal(shows,1);
  user="B";await refresh();assert.equal(await page.locator("#reward").isVisible(),false);
  user="A";await refresh();await status("Checking your unlock");
  mode="unlocked";await button("Check unlock").click();await status("Investigator unlocked");
  assert.equal(opened,1);
  assert.equal(shows,1,"reconnect must not require a second ad");
  user="paid";await refresh();assert.equal(await page.locator("#reward").isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log("PASS Chromium reward opt-in, no-fill, expired pre-play ticket, one playback, no browser grants, original-account reconnect and no Premium prompt.");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

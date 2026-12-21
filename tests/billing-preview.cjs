const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
(async()=>{
 const root=path.resolve(__dirname,"..");
 const state=fs.mkdtempSync(path.join(os.tmpdir(),"dc-preview-"));
 const origin="https://preview.example.test";
 const db="https://fixture.supabase.co";
 const production="https://the-daily-case.pages.dev";
 let browser;
 try{
 const build=(dir,site,backend,key="sb_publishable_fixture")=>spawnSync(process.execPath,[
   path.join(root,"scripts/configure-test-preview.mjs"),path.join(root,"index.html"),dir,site,backend,key
 ],{encoding:"utf8"});
 const out=path.join(state,"preview");
 assert.notEqual(build(out,production,db).status,0);
 assert.notEqual(build(out,origin,"https://axyxaplbftvryuemkdkm.supabase.co").status,0);
 assert.notEqual(build(out,origin,db,"sb_secret_never").status,0);
 const result=build(out,origin,db);
 assert.equal(result.status,0,result.stderr);
 const generated=fs.readFileSync(path.join(out,"index.html"),"utf8");
 const app=fs.readFileSync(path.join(root,"index.html"),"utf8");
 assert.match(generated,/sb_publishable_fixture/);
 assert.doesNotMatch(generated,/axyxaplbftvryuemkdkm\.supabase\.co/);
 const ui=fs.readFileSync(path.join(out,"billing-preview.js"),"utf8");
 const sdk=`window.supabase={createClient:()=>({
   auth:{getSession:async()=>({data:{session:await session()}}),onAuthStateChange(cb){window.changeAuth=cb;}},
   rpc:(n)=>testRpc(n),functions:{invoke:(n,o)=>testCheckout(n,o)}
 })};`;
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
 let active=false, auth=true, destination="https://other.example.test/checkout", calls=0, invokeGate=null, responseCode=null;
 const current={user:{id:"test-user",email:"test@example.test"},access_token:"test-player-token"};
 const other={user:{id:"other-user",email:"other@example.test"},access_token:"other-player-token"};
 let player=current;
 const controls=page=>["Checkout","Portal","Refresh"].map(n=>page.locator("#billingTest"+n));
 const waitStatus=(page,copy)=>page.locator("#billingTestStatus").getByText(copy,{exact:false}).waitFor();
 const open=async (which,html,suffix="")=>{
   const ctx=await browser.newContext({viewport:{width:390,height:844}});
   const page=await ctx.newPage();const errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   await page.exposeFunction("session",()=>auth?player:null);
   await page.exposeFunction("testRpc",name=>{
      if(name==="daily_case_test_master_active")return {data:active};
      if(name==="daily_case_releases")return {data:active?[{id:"test",difficulty:"master",title:"Fixture",briefing:"Synthetic",evidence:[{id:"clue",name:"Test",description:"Test"}],
       suspects:[{id:"suspect",name:"Test",description:"Test",role:"Test"}]}]:[]};
      if(name==="daily_case_ranked_profile")return {data:{completed:0,opt_in:false}};
      return {data:[]};
   });
   await page.exposeFunction("testCheckout",async (name,opts)=>{
     assert.ok(["stripe-test-checkout","stripe-test-portal"].includes(name));
     assert.equal(opts.headers.Authorization,"Bearer "+player.access_token);
     assert.deepEqual(opts.body,{});
     calls++;
     if(invokeGate)await invokeGate;
     if(responseCode)return {error:{context:{status:responseCode}}};
     return {data:{url:destination}};
   });
   await page.route("**/supabase-js@2.120.0",r=>r.fulfill({contentType:"application/javascript",body:sdk}));
   await page.route("**/billing-preview.js",r=>r.fulfill({contentType:"application/javascript",body:ui}));
   await page.route("https://billing.stripe.com/**",r=>r.fulfill({contentType:"text/html",body:"Fake portal response"}));
   await page.route("https://checkout.stripe.com/**",r=>r.fulfill({contentType:"text/html",body:"Fake checkout response"}));
   await page.route(which+"/**",r=>r.fulfill({contentType:"text/html",body:html}));
   // Register script after app route, so the script wins on matching URL.
   await page.route(which+"/billing-preview.js",r=>r.fulfill({contentType:"application/javascript",body:ui}));
   await page.goto(which+"/"+suffix);
   return {page,errors};
 };
 const prod=await open(production,app,"?billing=returned");
 assert.equal(await prod.page.locator("#billingTestPanel").isVisible(),false);
 auth=false;
 const guest=await open(origin,generated);
 await guest.page.waitForFunction(()=>document.querySelector("#billingTestStatus").textContent.includes("Log in"));
 assert.equal(await guest.page.locator("#billingTestCheckout").isEnabled(),false);
 auth=true;
 const p=await open(origin,generated);
 await p.page.locator("#billingTestCheckout").click();
 await p.page.waitForFunction(()=>document.querySelector("#billingTestStatus").textContent.includes("Couldn’t open"));
 destination="https://checkout.stripe.com/c/pay/cs_test_Fixture";
 await p.page.locator("#billingTestCheckout").click();
 await p.page.waitForURL("https://checkout.stripe.com/**");
 assert.equal(calls,2);
 const returned=await open(origin,generated,"?billing=returned");
 await returned.page.waitForFunction(()=>document.querySelector("#billingTestStatus").textContent.includes("Waiting"));
 assert.equal(await returned.page.locator("#billingTestCheckout").isEnabled(),false);
 assert.equal(await returned.page.getByRole("button",{name:/Master Detective: Fixture/}).count(),0);
 active=true;
 await returned.page.getByRole("button",{name:/Master Detective: Fixture/}).waitFor();
 assert.match(await returned.page.locator("#billingTestStatus").textContent(),/Test access is active/);
 assert.equal(new URL(returned.page.url()).searchParams.has("billing"),false);
 destination="https://checkout.stripe.com/c/pay/cs_test_Fixture";
 await returned.page.locator("#billingTestPortal").click();
 await returned.page.waitForFunction(()=>document.querySelector("#billingTestStatus").textContent.includes("Couldn’t open test cancellation"));
 destination="https://billing.stripe.com/p/session?secret=fixture";
 await returned.page.locator("#billingTestPortal").click();
 await returned.page.waitForURL("https://billing.stripe.com/**");
 active=false;
 responseCode=503;
 const cancelled=await open(origin,generated,"?billing=cancelled");
 await waitStatus(cancelled.page,"Checkout was cancelled");
 assert.equal(new URL(cancelled.page.url()).searchParams.has("billing"),false);
 const [retry,manage,refresh]=controls(cancelled.page);
 let release;
 invokeGate=new Promise(resolve=>{release=resolve;});
 const before=calls;
 await retry.click();
 await waitStatus(cancelled.page,"Opening Stripe test checkout");
 await cancelled.page.waitForFunction(()=>["Checkout","Portal","Refresh"].every(n=>document.getElementById("billingTest"+n).disabled));
 // No second request or access refresh can clobber an in-flight checkout.
 await cancelled.page.evaluate(()=>{
   document.getElementById("billingTestCheckout").onclick();
   document.getElementById("billingTestRefresh").onclick();
 });
 assert.equal(calls,before+1);
 release();invokeGate=null;
 await waitStatus(cancelled.page,"Test checkout is unavailable");
 assert.equal(await retry.isEnabled(),true);
 assert.equal(await refresh.isEnabled(),true);
 assert.equal(await manage.isEnabled(),true);
 // Pending/duplicate response triggers a fresh authoritative status check,
 // not a second Checkout Session or premature unlock.
 responseCode=409;
 await retry.click();
 await waitStatus(cancelled.page,"Waiting for Stripe");
 assert.equal(await retry.isEnabled(),false);
 assert.equal(await cancelled.page.getByRole("button",{name:/Master Detective: Fixture/}).count(),0);
 active=true;
 await waitStatus(cancelled.page,"Test access is active");
 assert.equal(await retry.isEnabled(),false);
 // A different account can start over without the prior account's in-flight
 // status or Stripe link affecting the new one.
 active=false;
 responseCode=null;
 const switched=await open(origin,generated);
 invokeGate=new Promise(resolve=>{release=resolve;});
 const [startNew]=controls(switched.page);
 await startNew.click();
 await waitStatus(switched.page,"Opening Stripe test checkout");
 player=other;
 await switched.page.evaluate(s=>window.changeAuth("SIGNED_IN",s),other);
 await waitStatus(switched.page,"Use Stripe test payment details");
 assert.equal(await startNew.isEnabled(),true);
 release();invokeGate=null;
 await switched.page.waitForTimeout(200);
 assert.equal(new URL(switched.page.url()).origin,origin);
 assert.equal(await startNew.isEnabled(),true);
 assert.deepEqual([...prod.errors,...guest.errors,...p.errors,...returned.errors,...cancelled.errors,...switched.errors],[]);
 console.log("PASS mobile checkout: sandbox-only, one request at a time, cancellable/retryable, pending reconciliation, account-switch isolation, and unlock only after backend confirmation.");
 }finally{if(browser)await browser.close();fs.rmSync(state,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});

const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {chromium}=require("playwright");
const raw=readFileSync(new URL("../index.html","file://"+__filename),"utf8");
const html=raw.replace('const SUPABASE_KEY = "unconfigured";','const SUPABASE_KEY = "sb_publishable_fixture";');
const cases=new Map();
const writes=[];
const session={user:{id:"test-user",email:"detective@example.test"}};
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
 async function open(signedIn=true,width=390){
  const context=await browser.newContext({isMobile:true,viewport:{width,height:844}});
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.exposeFunction("testSession",()=>signedIn?session:null);
  await page.exposeFunction("testLoad",id=>id===failLoad?{error:{message:"Temporary load error"}}:{data:cases.has(id)?{progress:cases.get(id),save_revision:writes.filter(caseId=>caseId===id).length}:null});
  await page.exposeFunction("testWrite",(id,value)=>{writes.push(id);cases.set(id,value);return {data:{saved:true,revision:writes.filter(caseId=>caseId===id).length}};});
  await page.route("**/supabase-js@2.120.0",route=>route.fulfill({contentType:"application/javascript",body:`
  window.supabase={createClient:()=>({
    auth:{getSession:async()=>({data:{session:await testSession()}}),onAuthStateChange:()=>{}},
    from:()=>{let id;return {select(){return this},eq(key,value){if(key==="case_id") id=value;return this},maybeSingle(){return testLoad(id)}}},
    rpc:(name,p)=>{if(name==="daily_case_releases") return {data:[]}; if(name==="daily_case_ranked_profile"||name==="daily_case_leaderboard") return {data:[]}; if(name!=="daily_case_save_versioned") throw Error("Unexpected RPC");return testWrite(p.p_case_id,p.p_progress)}
  })};`}));
  await page.route("https://daily-case.test/",route=>route.fulfill({contentType:"text/html",body:html}));
  await page.goto("https://daily-case.test/");
  return {page,errors};
 }
 let failLoad=null;
 const incident="demo-museum-ledger-rookie";
 try{
  const a=await open();
  await a.page.getByRole("heading",{name:"Today’s investigations"}).waitFor();
  assert.equal(await a.page.getByRole("button",{name:"Play the practice case"}).count(),1);
  assert.equal(await a.page.getByRole("button",{name:/Get started with a shorter investigation/}).count(),0);
  await a.page.getByRole("button",{name:"Play the practice case"}).click();
  await a.page.getByText("PRACTICE · UNRANKED",{exact:true}).waitFor();
  await a.page.waitForFunction(()=>document.querySelector("#game > p[role=status]").textContent==="Progress will save as you play.");
  await a.page.getByRole("button",{name:"Inspect evidence"}).first().click();
  await a.page.getByRole("button",{name:"Collect",exact:true}).first().click();
  await a.page.getByRole("tab",{name:"Hints",exact:true}).click();
  await a.page.getByRole("button",{name:"Reveal hint"}).nth(1).click();
  assert.match(await a.page.locator("#hintReveal").innerText(),/earlier hint first/);
  await a.page.getByRole("button",{name:"Reveal hint"}).first().click();
  await a.page.getByRole("tab",{name:"Accusation",exact:true}).click();
  await a.page.locator("#accused").selectOption("s1");
  await a.page.locator("#supportingEvidence").selectOption("e1");
  await a.page.waitForFunction(()=>document.querySelector("#game > p[role=status]").textContent==="Progress saved.");
  assert.equal(cases.get(incident).supportingEvidence,"e1");
  const b=await open();
  await b.page.evaluate(()=>startCase("rookie"));
  assert.equal(await b.page.locator("#accused").inputValue(),"s1");
  assert.equal(await b.page.locator("#supportingEvidence").inputValue(),"e1");
  assert.equal(await b.page.locator("#accuse").isVisible(),true);
  await b.page.getByRole("button",{name:"Review accusation"}).click();
  assert.match(await b.page.locator("#accusationResult").innerText(),/No attempt has been submitted/);
  await b.page.getByRole("tab",{name:"Hints",exact:true}).click();
  assert.match(await b.page.locator("#hintStatus").innerText(),/1 of 3/);
  assert.match(await b.page.locator("#hintReveal").innerText(),/Hint 1/i);
  await b.page.getByRole("tab",{name:"Suspects",exact:true}).click();
  await b.page.getByRole("button",{name:"Eliminate suspect"}).first().click();
  await b.page.getByRole("tab",{name:"Accusation",exact:true}).click();
  assert.notEqual(await b.page.locator("#accused").inputValue(),"s1");
  await b.page.evaluate(()=>startCase("investigator"));
  assert.equal(await b.page.locator("#supportingEvidence").inputValue(),"");
  assert.deepEqual(cases.get(incident).eliminated,["s1"]);
  assert.equal(cases.has("demo-museum-ledger-investigator"),false);
  failLoad=incident;
  const c=await open();
  await c.page.evaluate(()=>startCase("rookie"));
  assert.match(await c.page.locator("#game > p[role=status]").innerText(),/Saving is off/);
  const n=writes.length;
  await c.page.getByRole("button",{name:"Inspect evidence"}).first().click();
  await c.page.evaluate(()=>goHome());
  assert.equal(writes.length,n);
  const d=await open(false,320);
  assert.equal(await d.page.getByLabel("Email address").count(),1);
  assert.equal(await d.page.getByLabel("Password",{exact:true}).count(),1);
  await d.page.evaluate(()=>startCase("rookie"));
  assert.match(await d.page.locator("#game > p[role=status]").innerText(),/Log in/);
  const section=d.page.getByRole("tablist",{name:"Investigation sections"});
  const evidence=section.getByRole("tab",{name:"Evidence",exact:true});
  const accusation=section.getByRole("tab",{name:"Accusation",exact:true});
  await evidence.focus();
  await d.page.keyboard.press("ArrowLeft");
  assert.equal(await accusation.evaluate(el=>el===document.activeElement),true);
  assert.equal(await evidence.getAttribute("aria-selected"),"true");
  await d.page.keyboard.press("Enter");
  assert.equal(await accusation.getAttribute("aria-selected"),"true");
  assert.equal(await d.page.getByRole("tabpanel",{name:"Accusation",exact:true}).isVisible(),true);
  await d.page.keyboard.press("Tab");
  assert.equal(await d.page.locator("#accuse").evaluate(el=>el===document.activeElement),true);
  assert.equal(await d.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const ends=await section.evaluate(el=>[...el.children].every(tab=>tab.getBoundingClientRect().right<=el.getBoundingClientRect().right));
  assert.equal(ends,true);
  await accusation.focus();
  await d.page.keyboard.press("Home");
  await d.page.keyboard.press("Space");
  assert.equal(await evidence.getAttribute("aria-selected"),"true");
  const keyboard=await open(false,320);
  const k=keyboard.page;
  async function active(target){
   assert.equal(await target.evaluate(el=>el===document.activeElement),true);
  }
  await k.getByRole("button",{name:"Play the practice case"}).press("Enter");
  await k.locator("#game").waitFor();
  await active(k.locator("#caseTitle"));
  const files=k.locator("#evidenceList .item");
  async function inspect(i){
   const folder=files.nth(i);
   await folder.getByRole("button",{name:"Inspect evidence"}).press("Enter");
   await active(folder.getByRole("button",{name:"Review file"}));
   await k.keyboard.press("Tab");
   await active(folder.getByRole("button",{name:"Collect",exact:true}));
   await k.keyboard.press("Space");
   await active(folder.getByRole("button",{name:"Review file"}));
  }
  await inspect(0);
  const first=files.first();
  await first.getByRole("button",{name:"Remove from board"}).press("Enter");
  await active(first.getByRole("button",{name:"Collect",exact:true}));
  await k.keyboard.press("Enter");
  await inspect(1);
  await k.getByRole("tab",{name:"Suspects",exact:true}).press("Enter");
  const suspect=k.locator("#suspectList .item").first();
  await suspect.getByRole("button",{name:"Eliminate suspect"}).press("Space");
  await active(suspect.getByRole("button",{name:"Restore suspect"}));
  await k.keyboard.press("Enter");
  await active(suspect.getByRole("button",{name:"Eliminate suspect"}));
  await k.getByRole("tab",{name:"Board",exact:true}).press("Enter");
  const boardFiles=k.locator("#boardList .item");
  for(let i=0;i<2;i++){
   await boardFiles.nth(i).getByRole("button",{name:"Select for connection"}).press("Enter");
   await active(boardFiles.nth(i).getByRole("button",{name:"Deselect",exact:true}));
  }
  await k.locator("#connectButton").press("Enter");
  await active(k.getByRole("tabpanel",{name:"Board",exact:true}));
  assert.match(await k.locator("#connectionMessage").innerText(),/Connection recorded/);
  await k.getByRole("button",{name:/All cases/}).press("Enter");
  await k.locator("#home").waitFor();
  await active(k.locator("#homeTitle"));
  assert.deepEqual([a,b,c,d,keyboard].flatMap(x=>x.errors),[]);
  console.log("PASS mobile Chromium: progress save, second browser restore, hint order, accusation preview and elimination, case isolation, failed load protection, guest access, and keyboard focus through clue collection, suspect elimination, connecting evidence and returning home.");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

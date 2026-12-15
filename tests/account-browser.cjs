const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {chromium} = require("playwright");

const html = readFileSync(new URL("../index.html","file://"+__filename),"utf8")
  .replace('const SUPABASE_KEY = "unconfigured";','const SUPABASE_KEY = "sb_publishable_fixture";');

(async()=>{
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    for(const width of [360,1280]){
      const context=await browser.newContext({isMobile:width===360,viewport:{width,height:820}});
      try{
        const page=await context.newPage();
        const errors=[];
        page.on("pageerror",error=>errors.push(error.message));
        await page.route("**/*",route=>route.abort());
        await page.route("https://daily-case.test/",route=>route.fulfill({contentType:"text/html",body:html}));
        await page.route("**/supabase-js@2.120.0",route=>route.fulfill({contentType:"text/javascript",body:`
          window.supabase={createClient:()=>{
            const user={id:"test-player",email:"detective@example.test"};
            let session=null;
            const listeners=[];
            const notify=event=>listeners.forEach(listener=>listener(event,session));
            window.loginCalls=0;
            window.logoutCalls=0;
            return {
              auth:{
                getSession:async()=>({data:{session}}),
                onAuthStateChange:handler=>listeners.push(handler),
                signInWithPassword:async()=>{
                  switch(++window.loginCalls){
                    case 1:
                      await new Promise(resolve=>setTimeout(resolve,450));
                      throw Error("Simulated lost connection");
                    case 2: return {error:{code:"invalid_credentials",message:"Raw service error"}};
                    case 3: return {error:{code:"email_not_confirmed",message:"Raw service error"}};
                    default: session={user};notify("SIGNED_IN");return {data:{user}};
                  }
                },
                signOut:async()=>{
                  if(++window.logoutCalls===1)throw Error("Simulated lost connection");
                  session=null;notify("SIGNED_OUT");return {error:null};
                }
              },
              rpc:async()=>({data:[]})
            };
          }};
        `}));
        await page.goto("https://daily-case.test/");
        const email=page.getByLabel("Email address");
        const password=page.getByLabel("Password",{exact:true});
        const login=page.getByRole("button",{name:"Log in",exact:true});
        const logout=page.getByRole("button",{name:"Log out",exact:true});
        const status=message=>page.locator("#account-status").getByText(message,{exact:true}).waitFor();
        await status("Create an account or log in.");
        await login.click();
        await status("Enter a valid email address.");
        assert.equal(await page.evaluate(()=>loginCalls),0);
        await email.fill("detective@example.test");
        await password.fill("synthetic-fixture");
        await login.click();
        await status("Logging in…");
        assert.equal(await login.isDisabled(),true);
        await login.evaluate(button=>button.click());
        await status("Couldn’t reach the account service. Please try again.");
        assert.equal(await page.evaluate(()=>loginCalls),1);
        assert.equal(await login.isEnabled(),true);
        await login.click();
        await status("That email or password didn’t match. You can try again or reset your password.");
        await login.click();
        await status("Confirm your email before logging in.");
        assert.equal(await page.getByRole("button",{name:"Resend confirmation"}).isVisible(),true);
        await login.click();
        await status("Logged in as detective@example.test");
        assert.equal(await password.inputValue(),"");
        await logout.click();
        await status("Couldn’t log out right now. Please try again.");
        assert.equal(await logout.isVisible(),true);
        assert.equal(await logout.isEnabled(),true);
        await logout.click();
        await status("Create an account or log in.");
        assert.equal(await login.isVisible(),true);
        assert.deepEqual(errors,[]);
      }finally{await context.close();}
    }
    console.log("PASS mobile and desktop account validation, connection failure and retry, duplicate-click protection, confirmation prompt and safe logout retry.");
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

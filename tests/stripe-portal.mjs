import {PGlite} from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createPortal} from "../supabase/functions/stripe-test-portal/portal.mjs";
import {BILLING_SOURCE} from "../supabase/functions/stripe-test-webhook/webhook.mjs";
const db=new PGlite();
const ro=f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
const origin="https://staging.example.test";
const actor="00000000-0000-0000-0000-000000000001";
const other="00000000-0000-0000-0000-000000000002";
const priceId="price_Test";
const configuration="bpc_Test";
try{
 await db.exec(ro("./premium-db.cjs").split("await db.exec(`")[1].split("`);")[0]);
 await db.exec(`create role service_role bypassrls;create table auth.users(id uuid primary key);
   create table public.profiles(user_id uuid primary key,display_name text);
   alter table public.daily_cases add column case_date date,add column title text,add column briefing jsonb;`);
 for(const name of ["scored-cases","rankings","rotation","premium","billing","checkout","portal"])
   await db.exec(ro("../supabase/staging/"+name+".sql"));
 await db.query("insert into auth.users values($1),($2)",[actor,other]);
 const intent=(await db.query("select daily_case_checkout_reserve($1,null) as d",[actor])).rows[0].d.id;
 await db.query("select daily_case_checkout_bind($1,$2,'cs_test_One')",[actor,intent]);
 const checkout={id:"cs_test_One",client_reference_id:intent,livemode:false,mode:"subscription",status:"complete",customer:"cus_Test",
  subscription:{id:"sub_Test",customer:"cus_Test",livemode:false,status:"active",
    metadata:{daily_case_user:actor,daily_case_source:BILLING_SOURCE},
    items:{has_more:false,data:[{price:{id:priceId}}]}}};
 const config={id:configuration,active:true,livemode:false,features:{subscription_cancel:{enabled:true,mode:"at_period_end"},
  subscription_update:{enabled:false},customer_update:{enabled:false},payment_method_update:{enabled:false}}};
 let created=0, invalidUrl=false;
 const stripe={checkout:{sessions:{retrieve:async id=>{assert.equal(id,"cs_test_One");return checkout;}}},
  billingPortal:{configurations:{retrieve:async id=>{assert.equal(id,configuration);return config;}},
   sessions:{create:async input=>{
    created++;
    assert.deepEqual(input,{customer:"cus_Test",configuration,return_url:origin+"/?billing=managed",
      flow_data:{type:"subscription_cancel",subscription_cancel:{subscription:"sub_Test"},
        after_completion:{type:"redirect",redirect:{return_url:origin+"/?billing=managed"}}}});
    return {livemode:false,customer:"cus_Test",configuration,url:invalidUrl?"https://wrong.test/":"https://billing.stripe.com/p/session?secret=fixture"};
   }}}};
 const lookup=async id=>(await db.query("select daily_case_test_portal_checkout($1) as data",[id])).rows[0].data;
 const authenticate=async token=>token==="mock-caller-one"?{id:actor,email_confirmed_at:"fixture"}:
   token==="mock-caller-two"?{id:other,email_confirmed_at:"fixture"}:null;
 const handler=createPortal({origin,stripe,priceId,configuration,authenticate,lookup});
 const call=(token="mock-caller-one",from=origin)=>handler(new Request(origin+"/",{method:"POST",
   body:JSON.stringify({customer:"cus_Another",subscription:"sub_Another",return_url:"https://wrong.test"}),
   headers:{Origin:from,Authorization:"Bearer "+token}}));
 assert.equal((await call("mock-caller-one","https://wrong.test")).status,403);
 assert.equal((await call("mock-caller-invalid")).status,401);
 assert.equal((await call("mock-caller-two")).status,404);
 checkout.subscription.metadata.daily_case_user=other;
 assert.equal((await call()).status,503);
 checkout.subscription.metadata.daily_case_user=actor;
 config.features.subscription_cancel.mode="immediately";
 assert.equal((await call()).status,503);
 config.features.subscription_cancel.mode="at_period_end";
 checkout.subscription.cancel_at_period_end=true;
 assert.equal((await call()).status,409);
 checkout.subscription.cancel_at_period_end=false;
 assert.equal(created,0);
 invalidUrl=true;
 assert.equal((await call()).status,503);
 invalidUrl=false;
 assert.match((await (await call()).json()).url,/^https:\/\/billing\.stripe\.com/);
 await db.exec("set role authenticated");
 await assert.rejects(lookup(actor),/permission denied/);
 await db.exec("reset role;set role service_role");
 assert.equal((await lookup(actor)).id,intent);
 console.log("PASS test portal: verifies player, Checkout ownership, Stripe test mode, at-period-end settings, same-plan cancellation, safe return URLs and access isolation.");
}finally{await db.close();}

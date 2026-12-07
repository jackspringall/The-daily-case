import Stripe from "stripe";
import assert from "node:assert/strict";
import fs from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {API_VERSION,BILLING_SOURCE,validTestConfig,createWebhook} from "../supabase/functions/stripe-test-webhook/webhook.mjs";

const stripe=new Stripe("sk_test_fixture");
const secret="whsec_local_signature_fixture";
const price="price_Master1";
const user="00000000-0000-0000-0000-000000000001";
const sub="sub_Master1";
const sub2="sub_Master2";
const end=Math.floor(Date.now()/1000)+86400;
const db=new PGlite();
const read = f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
try {
 const base=read("./premium-db.cjs").split("await db.exec(`")[1].split("`);")[0];
 await db.exec(base);
 await db.exec(`
   create role service_role bypassrls;
   create table auth.users(id uuid primary key);
   create table public.profiles(user_id uuid primary key,display_name text);
   alter table public.daily_cases add column case_date date,add column title text,add column briefing jsonb;
 `);
 const migrations=["scored-cases.sql","rankings.sql","rotation.sql","premium.sql"];
 for(const name of migrations)await db.exec(read("../supabase/staging/"+name));
 await db.exec(read("../supabase/staging/billing.sql"));
 await db.query("insert into auth.users values($1)",[user]);
 const subscription=(id=sub)=>({id,livemode:false,metadata:{daily_case_source:BILLING_SOURCE,daily_case_user:user},
   status:"active",items:{has_more:false,data:[{price:{id:price},quantity:1,current_period_end:end}]},
   latest_invoice:{status:"paid",livemode:false,amount_paid:299,currency:"gbp",
     parent:{subscription_details:{subscription:id}}}});
 const subs=new Map([[sub,subscription()],[sub2,subscription(sub2)]]);
 let fail=false, tries=0;
 stripe.subscriptions.retrieve=async id=>{tries++;if(fail)throw Error("offline");return structuredClone(subs.get(id));};
 const observe=async()=> (await db.query("select public.daily_case_billing_observe() as observation")).rows[0].observation;
 const reconcile=async args=>(await db.query(
   "select public.daily_case_billing_reconcile($1,$2,$3,$4,$5) as reconciled",
   [args.p_event,args.p_subscription,args.p_user,args.p_access_until,args.p_observation])).rows[0].reconciled;
 const handler=createWebhook({stripe,signingSecret:secret,priceId:price,observe,reconcile});
 const event=(suffix,type="customer.subscription.updated",id=sub)=>({
   id:"evt_"+suffix,type,livemode:false,api_version:API_VERSION,data:{object:
   type.startsWith("invoice.")?{parent:{subscription_details:{subscription:id}}}
   : type==="checkout.session.completed"?{mode:"subscription",subscription:id}:{id,status:"old"}}});
 async function post(e,{bad=false,old=false}={}){
  const body=JSON.stringify(e);
  const signature=stripe.webhooks.generateTestHeaderString({secret,payload:body+(bad?" ":""),
    ...(old?{timestamp:Math.floor(Date.now()/1000)-600}:{})});
  return (await handler(new Request("https://example.test/",{method:"POST",body,headers:{"stripe-signature":signature}}))).status;
 }
 const gated=async()=>{
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  return (await db.query("select daily_case_internal.can_play_difficulty('master') as available")).rows[0].available;
 };
 assert.equal(validTestConfig("sk_live_never",secret,price),false);
 assert.equal(validTestConfig("sk_test_fixture",secret,price),true);
 assert.equal(validTestConfig("rkcs_test_fixture",secret,price),true);
 assert.equal(validTestConfig("rkcs_live_fixture",secret,price),false);
 assert.equal(validTestConfig("pk_test_fixture",secret,price),false);
 assert.equal(await post(event("Bad"),{bad:true}),400);
 assert.equal(await post(event("Old"),{old:true}),400);
 assert.equal(await post({...event("Live"),livemode:true}),400);
 assert.equal(await post({...event("Version"),api_version:"2024-06-20"}),400);
 assert.equal(tries,0);
 assert.equal(await gated(),false);
 subs.get(sub).latest_invoice.status="open";
 assert.equal(await post(event("CheckoutPending","checkout.session.completed")),200);
 assert.equal(await gated(),false);
 subs.get(sub).latest_invoice.status="paid";
 assert.equal(await post(event("Paid","invoice.paid")),200);
 assert.equal(await gated(),true);
 assert.equal(await post(event("Paid","invoice.paid")),200);
 assert.equal((await db.query("select count(*)::int as n from daily_case_internal.billing_events where event_id='evt_Paid'")).rows[0].n,1);
 subs.get(sub).status="past_due";
 assert.equal(await post(event("Failed","invoice.payment_failed")),200);
 assert.equal(await gated(),false);
 assert.equal(await post(event("Late","invoice.paid")),200);
 assert.equal(await gated(),false);
 subs.get(sub).status="active";
 subs.get(sub).cancel_at_period_end=true;
 assert.equal(await post(event("RemainsPaid")),200);
 assert.equal(await gated(),true);
 assert.equal(await post(event("Second","invoice.paid",sub2)),200);
 subs.get(sub).status="canceled";
 assert.equal(await post(event("Cancel","customer.subscription.deleted")),200);
 assert.equal(await gated(),true);
 fail=true;
 assert.equal(await post(event("Retry","invoice.payment_failed",sub2)),503);
 fail=false;
 subs.get(sub2).latest_invoice.status="open";
 assert.equal(await post(event("Retry","invoice.payment_failed",sub2)),200);
 assert.equal(await gated(),false);
 const older=await observe(), newer=await observe();
 const entry={p_subscription:sub,p_user:user,p_access_until:null};
 assert.equal(await reconcile({...entry,p_event:"evt_Newer",p_observation:newer}),"applied");
 assert.equal(await reconcile({...entry,p_event:"evt_Older",p_observation:older,p_access_until:new Date(end*1000).toISOString()}),"retry");
 assert.equal(await gated(),false);
 const providerRace=[];
 subs.get(sub).status="active";
 subs.get(sub).latest_invoice.status="paid";
 const raceHandler=createWebhook({stripe,signingSecret:secret,priceId:price,observe,reconcile:async input=>{
   providerRace.push(input);
   if(providerRace.length===1){subs.get(sub).latest_invoice.status="open";return "retry";}
   return reconcile(input);
 }});
 const raceBody=JSON.stringify(event("Race","invoice.paid"));
 const raceSignature=stripe.webhooks.generateTestHeaderString({secret,payload:raceBody});
 const callRace=handler=>handler(new Request("https://example.test/",{method:"POST",body:raceBody,headers:{"stripe-signature":raceSignature}}));
 assert.equal((await callRace(raceHandler)).status,200);
 assert.equal(providerRace.length,2);
 assert.ok(BigInt(providerRace[1].p_observation)>BigInt(providerRace[0].p_observation));
 assert.ok(providerRace[0].p_access_until);
 assert.equal(providerRace[1].p_access_until,null);
 assert.equal(await gated(),false);
 let repeatedConflict=0;
 const unstable=createWebhook({stripe,signingSecret:secret,priceId:price,observe,reconcile:async()=>{repeatedConflict++;return "retry";}});
 assert.equal((await callRace(unstable)).status,503);
 assert.equal(repeatedConflict,2);
 await db.exec("set role authenticated");
 await assert.rejects(observe(),/permission denied/);
 await assert.rejects(reconcile({...entry,p_event:"evt_User",p_observation:newer}),/permission denied/);
 await db.exec("reset role;set role service_role");
 assert.match(await observe(),/^\d+$/);
 await assert.rejects(db.query("select * from daily_case_internal.billing_subscriptions"),/permission denied/);
 console.log("PASS signed webhook and isolated DB: authentic signatures, test-only events, pending/paid, duplicate, failed renewal, cancel immediately/at period end, late/concurrent deliveries, retries, multiple subscriptions and RPC isolation.");
}finally{await db.close();}

import {PGlite} from "@electric-sql/pglite";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createCheckout} from "../supabase/functions/stripe-test-checkout/checkout.mjs";
const db=new PGlite();
const read = f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
const origin="https://staging.example.test";
const player="00000000-0000-0000-0000-000000000001";
const second="00000000-0000-0000-0000-000000000002";
const priceId="price_TestMaster";
try{
  await db.exec(read("./premium-db.cjs").split("await db.exec(`")[1].split("`);")[0]);
  await db.exec(`
   create role service_role bypassrls; create table auth.users(id uuid primary key);
   create table public.profiles(user_id uuid primary key,display_name text);
   alter table public.daily_cases add column case_date date,add column title text,add column briefing jsonb;
  `);
  for(const name of ["scored-cases","rankings","rotation","premium","billing","checkout"])
    await db.exec(read("../supabase/staging/"+name+".sql"));
  await db.query("insert into auth.users values($1),($2)",[player,second]);
  const reserve=async(user,replace=null)=>(await db.query("select daily_case_checkout_reserve($1,$2) as result",[user,replace])).rows[0].result;
  const bind=async(user,intent,session)=>(await db.query("select daily_case_checkout_bind($1,$2,$3) as bound",[user,intent,session])).rows[0].bound;
  const keyed=new Map(), sessions=new Map();
  let interrupt=false;
  const stripe={checkout:{sessions:{
    create:async(params,{idempotencyKey})=>{
      assert.equal(params.mode,"subscription");
      assert.deepEqual(params.line_items,[{price:priceId,quantity:1}]);
      assert.equal(params.success_url,origin+"/?billing=returned");
      assert.equal(params.cancel_url,origin+"/?billing=cancelled");
      assert.ok(idempotencyKey.endsWith(params.client_reference_id));
      const who=params.subscription_data.metadata.daily_case_user;
      assert.ok([player,second].includes(who));
      if(!keyed.has(idempotencyKey)){
        const id="cs_test_Session"+(keyed.size+1);
        const s={id,livemode:false,mode:"subscription",status:"open",client_reference_id:params.client_reference_id,
          url:"https://checkout.stripe.com/c/pay/"+id,subscription:null,meta:params.subscription_data.metadata};
        sessions.set(id,s);keyed.set(idempotencyKey,id);
      }
      if(interrupt){interrupt=false;throw new Error("Stripe accepted creation, but the response got lost");}
      return sessions.get(keyed.get(idempotencyKey));
    },
    retrieve:async id=>sessions.get(id)
  }}};
  const authenticate=async token=>token==="strong-fixture-user"?{id:player,email_confirmed_at:"confirm"}:
    token==="second-fixture-user"?{id:second,email_confirmed_at:"confirm"}:null;
  const handler=createCheckout({origin,stripe,priceId,authenticate,reserve,bind});
  const call=(opts={})=>handler(new Request(origin+"/api",{method:"POST",body:JSON.stringify({price:"price_WRONG",user:"someone-else",redirect:"https://elsewhere.test"}),
    headers:{Origin:opts.origin??origin,Authorization:opts.token??"Bearer strong-fixture-user"}}));
  assert.throws(()=>createCheckout({origin:"https://the-daily-case.pages.dev"}),/staging origin/);
  assert.equal((await call({origin:"https://untrusted.test"})).status,403);
  assert.equal((await call({token:"Bearer forged-fixture-user"})).status,401);
  assert.equal(keyed.size,0);
  interrupt=true;
  assert.equal((await call()).status,503);
  const replies=await Promise.all([call(),call(),call()]);
  assert.deepEqual(replies.map(x=>x.status),[200,200,200]);
  const links=await Promise.all(replies.map(async x=>(await x.json()).url));
  assert.equal(new Set(links).size,1);
  assert.equal(keyed.size,1);
  assert.equal(sessions.get("cs_test_Session1").meta.daily_case_user,player);
  const first=await reserve(player);
  await db.exec("set role authenticated");
  await assert.rejects(reserve(player),/permission denied/);
  await assert.rejects(bind(player,first.id,"cs_test_Session1"),/permission denied/);
  await db.exec("reset role;set role service_role");
  assert.equal((await reserve(player)).id,first.id);
  await db.exec("reset role");
  sessions.get("cs_test_Session1").status="expired";
  const retries=await Promise.all([call(),call()]);
  assert.deepEqual(retries.map(x=>x.status),[200,200]);
  assert.equal(keyed.size,2);
  assert.equal(await bind(player,first.id,"cs_test_Session1"),false);
  const secondSession=sessions.get("cs_test_Session2");
  secondSession.status="complete";
  assert.equal((await call()).status,409);
  secondSession.subscription={livemode:false,status:"past_due",metadata:secondSession.meta};
  assert.equal((await call()).status,409);
  secondSession.subscription.status="canceled";
  assert.equal((await call()).status,200);
  assert.equal(keyed.size,3);
  await db.query("insert into daily_case_internal.master_entitlements values($1,'active',now()+interval '1 day')",[player]);
  assert.match((await (await call()).json()).error,/already active/);
  await db.exec("set role anon");
  await assert.rejects(db.query("select daily_case_test_master_active()"),/permission denied/);
  await db.exec("reset role;set role authenticated");
  const status=async id=>{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    return (await db.query("select daily_case_test_master_active() as active")).rows[0].active;
  };
  assert.equal(await status(player),true);
  assert.equal(await status(second),false);
  await db.exec("reset role");
  const other=await reserve(second);
  await db.query("update daily_case_internal.checkout_intents set created_at=now()-interval '24 hours' where id=$1",[other.id]);
  assert.equal((await call({token:"Bearer second-fixture-user"})).status,409);
  assert.equal(keyed.size,3);
  console.log("PASS checkout staging: confirmed identity, origin and price pinning, Stripe retry recovery, simultaneous clicks, expired replacement, pending/past-due guard, existing access and stale uncertainty handling.");
}finally{await db.close();}

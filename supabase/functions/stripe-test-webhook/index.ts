import Stripe from "npm:stripe@18.5.0";
import { API_VERSION, createWebhook, validTestConfig } from "./webhook.mjs";

const key=Deno.env.get("STRIPE_TEST_SECRET");
const signingSecret=Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET");
const priceId=Deno.env.get("STRIPE_TEST_MASTER_PRICE");
const url=Deno.env.get("SUPABASE_URL");
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const enabled=Deno.env.get("DAILY_CASE_STAGING_BILLING") === "on";
if(!enabled || !key || !signingSecret || !priceId || !validTestConfig(key,signingSecret,priceId)
  || !url || !service || new URL(url).hostname==="axyxaplbftvryuemkdkm.supabase.co"){
  Deno.serve(()=>new Response("Sandbox billing is disabled",{status:503}));
} else {
  const stripe=new Stripe(key,{apiVersion:API_VERSION,
    httpClient:Stripe.createFetchHttpClient(),maxNetworkRetries:1,timeout:12000});
  async function rpc(name:string, body:Record<string,unknown> = {}){
    const result=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",
      headers:{apikey:service!,Authorization:"Bearer "+service,"Content-Type":"application/json"},
      body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
    if (!result.ok) throw new Error("RPC unavailable");
    return result.json();
  }
  Deno.serve(createWebhook({stripe,signingSecret,priceId,
    cryptoProvider:Stripe.createSubtleCryptoProvider(),
    observe:()=>rpc("daily_case_billing_observe"),
    reconcile:(p:Record<string,unknown>)=>rpc("daily_case_billing_reconcile",p),
  }));
}

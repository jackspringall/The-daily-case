import Stripe from "npm:stripe@18.5.0";
import {API_VERSION,validTestConfig} from "../stripe-test-webhook/webhook.mjs";
import {createCheckout} from "./checkout.mjs";

const key=Deno.env.get("STRIPE_TEST_SECRET");
const priceId=Deno.env.get("STRIPE_TEST_MASTER_PRICE");
const signingSecret=Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET");
const origin=Deno.env.get("DAILY_CASE_STAGING_ORIGIN");
const url=Deno.env.get("SUPABASE_URL");
const anon=Deno.env.get("SUPABASE_ANON_KEY");
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if(Deno.env.get("DAILY_CASE_STAGING_BILLING")!=="on" || !key || !priceId || !signingSecret ||
  !validTestConfig(key,signingSecret,priceId) || !origin || !url || !anon || !service ||
  new URL(url).hostname==="axyxaplbftvryuemkdkm.supabase.co"){
  Deno.serve(()=>new Response("Sandbox checkout is disabled",{status:503}));
} else {
  const stripe=new Stripe(key,{apiVersion:API_VERSION,httpClient:Stripe.createFetchHttpClient(),
    maxNetworkRetries:1,timeout:12000});
  async function rpc(name:string,body:Record<string,unknown>){
    const response=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",
      headers:{apikey:service!,Authorization:"Bearer "+service,"Content-Type":"application/json"},
      body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error("RPC unavailable");
    return response.json();
  }
  async function authenticate(token:string){
    const response=await fetch(url+"/auth/v1/user",{headers:{apikey:anon!,Authorization:"Bearer "+token},
      signal:AbortSignal.timeout(8000)});
    if([400,401,403].includes(response.status))return null;
    if(!response.ok)throw new Error("Auth unavailable");
    return response.json();
  }
  Deno.serve(createCheckout({origin,stripe,priceId,authenticate,
    reserve:(id:string,replace:string|null=null)=>rpc("daily_case_checkout_reserve",{p_user:id,p_replace:replace}),
    bind:(id:string,intent:string,session:string)=>rpc("daily_case_checkout_bind",{p_user:id,p_intent:intent,p_session:session})
  }));
}

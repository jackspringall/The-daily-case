import {BILLING_SOURCE} from "../stripe-test-webhook/webhook.mjs";

const uuid = value=>typeof value==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const testSession = value=>typeof value==="string" && /^cs_test_[a-zA-Z0-9]{1,200}$/.test(value);
const source = value=>{
  try {
    const u=new URL(value);
    return u.protocol==="https:" && value===u.origin && u.hostname!=="the-daily-case.pages.dev";
  } catch {return false;}
};

export function createCheckout({origin,stripe,priceId,authenticate,reserve,bind}){
  if(!source(origin)) throw new Error("Configure a dedicated HTTPS staging origin");
  const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Vary":"Origin","Cache-Control":"no-store"};
  const reply=(status,body)=>Response.json(body,{status,headers:cors});
  return async req=>{
    if(req.headers.get("origin")!==origin)return new Response("Origin not allowed",{status:403});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
    if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
    const bearer=req.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]{10,6000})$/i)?.[1];
    if(!bearer)return reply(401,{error:"Sign in first"});
    try {
      const user=await authenticate(bearer);
      if(!uuid(user?.id) || !user?.email_confirmed_at)return reply(401,{error:"Sign in with a verified email"});
      let intent=await reserve(user.id);
      for(let pass=0;pass<2;pass++){
        if(intent?.state==="active")return reply(409,{error:"Master Detective is already active"});
        if(intent?.state!=="intent" || !uuid(intent.id))throw new Error("Reservation unavailable");
        let sessionId=intent.session_id;
        if(!sessionId){
          // Never re-use a key after Stripe may have discarded it. Uncertain
          // creations older than 23 hours require reconciliation, not rotation.
          if(!intent.can_retry_create)return reply(409,{error:"An earlier checkout needs review"});
          const session=await stripe.checkout.sessions.create({
            mode:"subscription",line_items:[{price:priceId,quantity:1}],
            success_url:origin+"/?billing=returned",cancel_url:origin+"/?billing=cancelled",
            client_reference_id:intent.id,
            subscription_data:{metadata:{daily_case_source:BILLING_SOURCE,daily_case_user:user.id}}
          },{idempotencyKey:"daily-case-test-"+intent.id});
          sessionId=session.id;
          if(!testSession(sessionId)||session.livemode!==false)throw new Error("Wrong session mode");
          if(!await bind(user.id,intent.id,sessionId))throw new Error("Checkout reservation changed");
        }
        if(!testSession(sessionId))throw new Error("Wrong session format");
        const current=await stripe.checkout.sessions.retrieve(sessionId,{expand:["subscription"]});
        if(current.id!==sessionId || current.livemode!==false || current.mode!=="subscription"
          || current.client_reference_id!==intent.id)throw new Error("Wrong session");
        if(current.status==="open"){
          const u=new URL(current.url);
          if(u.origin!=="https://checkout.stripe.com" || u.username || u.password)throw new Error("Wrong checkout host");
          return reply(200,{url:u.href});
        }
        if(current.status==="complete"){
          const sub=current.subscription;
          if(!sub || typeof sub!=="object" || sub.livemode!==false ||
             sub.metadata?.daily_case_user!==user.id || sub.metadata?.daily_case_source!==BILLING_SOURCE ||
             !["canceled","incomplete_expired"].includes(sub.status))
            return reply(409,{error:"A subscription exists or is pending"});
        }else if(current.status!=="expired")throw new Error("Unrecognized session state");
        // Only a confirmed terminal state can let a new Checkout Session
        // replace the previous one. Concurrent requests get the same intent.
        intent=await reserve(user.id,intent.id);
      }
      return reply(503,{error:"Try checkout again"});
    }catch{
      return reply(503,{error:"Checkout is temporarily unavailable"});
    }
  };
}

import {BILLING_SOURCE} from "../stripe-test-webhook/webhook.mjs";
const ids=(v,prefix)=>typeof v==="string"&&new RegExp("^"+prefix+"_[A-Za-z0-9]{1,200}$").test(v);
const objId=v=>typeof v==="string"?v:v?.id;
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);

export function createPortal({origin,stripe,priceId,configuration,authenticate,lookup}){
  const site=new URL(origin);
  if(site.protocol!=="https:" || site.origin!==origin || site.hostname==="the-daily-case.pages.dev")
    throw new Error("Configure a dedicated HTTPS staging origin");
  const cors={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Vary":"Origin","Cache-Control":"no-store"};
  const reply=(status,body)=>Response.json(body,{status,headers:cors});
  return async req=>{
    if(req.headers.get("origin")!==origin)return new Response("Origin not allowed",{status:403});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
    if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
    if(!ids(configuration,"bpc"))return reply(503,{error:"Test cancellation is not configured"});
    const bearer=req.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]{10,6000})$/i)?.[1];
    if(!bearer)return reply(401,{error:"Sign in first"});
    try{
      const user=await authenticate(bearer);
      if(!uuid(user?.id)||!user.email_confirmed_at)return reply(401,{error:"Sign in with a verified email"});
      const linked=await lookup(user.id);
      if(!linked)return reply(404,{error:"No test subscription to cancel"});
      if(!uuid(linked.id)||!ids(linked.session_id,"cs_test"))throw new Error("Unexpected checkout link");
      const checkout=await stripe.checkout.sessions.retrieve(linked.session_id,{expand:["subscription"]});
      if(checkout.id!==linked.session_id||checkout.livemode!==false||checkout.client_reference_id!==linked.id)
        throw new Error("Unexpected checkout session");
      const sub=checkout.subscription,customer=objId(checkout.customer);
      if(checkout.status!=="complete"||checkout.mode!=="subscription"||!sub||typeof sub!=="object")
        return reply(404,{error:"No test subscription to cancel"});
      if(sub.livemode!==false||!ids(sub.id,"sub")||!ids(customer,"cus")||objId(sub.customer)!==customer||
        sub.metadata?.daily_case_user!==user.id||sub.metadata?.daily_case_source!==BILLING_SOURCE||
        sub.items?.has_more!==false||sub.items?.data?.length!==1||sub.items.data[0].price?.id!==priceId)
        throw new Error("Unexpected subscription owner, mode or offer");
      if(sub.cancel_at_period_end)return reply(409,{error:"Cancellation is already scheduled"});
      if(!["active","past_due","unpaid"].includes(sub.status))return reply(404,{error:"No test subscription to cancel"});
      const config=await stripe.billingPortal.configurations.retrieve(configuration);
      const cancellation=config.features?.subscription_cancel;
      if(config.id!==configuration||config.livemode!==false||config.active!==true||
         cancellation?.enabled!==true||cancellation.mode!=="at_period_end"||
         config.features?.subscription_update?.enabled!==false||config.features?.customer_update?.enabled!==false||
         config.features?.payment_method_update?.enabled!==false)
        throw new Error("Unexpected cancellation configuration");
      const returnUrl=origin+"/?billing=managed";
      const portal=await stripe.billingPortal.sessions.create({customer,configuration,return_url:returnUrl,
        flow_data:{type:"subscription_cancel",subscription_cancel:{subscription:sub.id},
          after_completion:{type:"redirect",redirect:{return_url:returnUrl}}}});
      const destination=new URL(portal.url);
      if(portal.livemode!==false||objId(portal.customer)!==customer||portal.configuration!==configuration||
         destination.origin!=="https://billing.stripe.com"||destination.username||destination.password)
        throw new Error("Unexpected portal destination");
      return reply(200,{url:destination.href});
    }catch{
      return reply(503,{error:"Test cancellation is temporarily unavailable"});
    }
  };
}

const subscriptionEvents = new Set([
  "customer.subscription.created","customer.subscription.updated","customer.subscription.deleted",
  "customer.subscription.paused","customer.subscription.resumed",
]);
const invoiceEvents = new Set(["invoice.paid","invoice.payment_failed","invoice.voided","invoice.marked_uncollectible"]);
const stripeId = (value, prefix) => typeof value==="string" && new RegExp("^"+prefix+"_[a-zA-Z0-9]{1,100}$").test(value);
const objectId = value => typeof value==="string" ? value : value?.id;
const uuid = value => typeof value==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

export const API_VERSION = "2025-08-27.basil";
export const BILLING_SOURCE = "the_daily_case_master_test_v1";
export function validTestConfig(key, signingSecret, priceId){
  return typeof key==="string" && /^(sk|rk|rkcs)_test_/.test(key) && typeof signingSecret==="string"
    && signingSecret.startsWith("whsec_") && stripeId(priceId,"price");
}

function eventSubscription(event){
  const obj=event.data?.object;
  if (subscriptionEvents.has(event.type)) return objectId(obj);
  if (invoiceEvents.has(event.type)) return objectId(obj?.parent?.subscription_details?.subscription);
  if (event.type==="checkout.session.completed" && obj?.mode==="subscription") return objectId(obj.subscription);
  return null;
}

export function createWebhook({stripe, signingSecret, priceId, observe, reconcile, cryptoProvider}){
  return async req => {
    if (req.method!=="POST") return new Response("Method not allowed",{status:405});
    const signature=req.headers.get("stripe-signature");
    if (!signature) return new Response("Missing signature",{status:400});
    let event;
    try {
      // Read exactly the bytes Stripe signed. Do not parse or rewrite the body first.
      const reader=req.body?.getReader();
      if (!reader) return new Response("Missing body",{status:400});
      const decoder=new TextDecoder("utf-8",{fatal:true});
      let raw="", length=0;
      for(;;){
        const {done,value}=await reader.read(); if(done) break;
        length+=value.byteLength;
        if(length>524288){await reader.cancel(); return new Response("Payload too large",{status:413});}
        raw+=decoder.decode(value,{stream:true});
      }
      raw+=decoder.decode();
      event=await stripe.webhooks.constructEventAsync(raw,signature,signingSecret,300,cryptoProvider);
    } catch {return new Response("Invalid webhook",{status:400});}
    if (event.livemode!==false || event.account || !stripeId(event.id,"evt"))
      return new Response("Unsupported event",{status:400});
    if (event.api_version!==API_VERSION) return new Response("Unexpected API version",{status:400});
    const id=eventSubscription(event);
    if (!stripeId(id,"sub")) return new Response("Ignored");
    try {
      // A concurrent delivery may have stored a newer observation. Re-read
      // Stripe once with a fresh fence; never retry using the stale snapshot.
      for (let pass=0;pass<2;pass++){
        // A late webhook is a signal to read current Stripe state, not to apply
        // its old payload. The observation fences overlapping deliveries.
        const observation=await observe();
        const current=await stripe.subscriptions.retrieve(id,{expand:["latest_invoice"]});
        if (current.id!==id || current.livemode!==false) throw new Error("Wrong subscription");
        if (current.metadata?.daily_case_source!==BILLING_SOURCE || !uuid(current.metadata?.daily_case_user))
          return new Response("Ignored");
        const items=current.items?.data;
        if (!Array.isArray(items) || current.items.has_more) throw new Error("Incomplete subscription");
        const matching=items.length===1 && items[0].price?.id===priceId && items[0].quantity===1;
        const end=matching ? items[0].current_period_end : null;
        const invoice=current.latest_invoice;
        const paid=invoice && typeof invoice==="object" && invoice.livemode===false && invoice.status==="paid"
          && invoice.amount_paid>0 && invoice.currency==="gbp"
          && objectId(invoice.parent?.subscription_details?.subscription)===id;
        if(matching && current.status==="active" && (typeof invoice==="string" || !Number.isSafeInteger(end)))
          throw new Error("Incomplete billing details");
        const accessUntil=matching && current.status==="active" && !current.pause_collection && paid
          && Number.isSafeInteger(end) && end>0 && end<1e11 ? new Date(end*1000).toISOString() : null;
        const result=await reconcile({p_event:event.id,p_subscription:id,p_user:current.metadata.daily_case_user,
          p_access_until:accessUntil,p_observation:observation});
        if (["applied","duplicate","ignored"].includes(result)) return new Response("OK");
        if (result!=="retry") break;
      }
      throw new Error("Retry reconciliation");
    } catch {
      // Do not log request bodies, tokens, payment details or player IDs.
      return new Response("Billing sync unavailable; retry",{status:503});
    }
  };
}

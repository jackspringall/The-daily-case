(() => {
  "use strict";
  const origin=DAILY_CASE_TEST_ORIGIN;
  if(!origin || location.origin!==origin || location.hostname==="the-daily-case.pages.dev" ||
    !window.db || new URL(SUPABASE_URL).hostname==="axyxaplbftvryuemkdkm.supabase.co") return;
  const panel=document.getElementById("billingTestPanel");
  const status=document.getElementById("billingTestStatus");
  const checkout=document.getElementById("billingTestCheckout");
  const portal=document.getElementById("billingTestPortal");
  const refresh=document.getElementById("billingTestRefresh");
  const params=new URL(location.href);
  const returned=params.searchParams.get("billing")==="returned";
  const cancelled=params.searchParams.get("billing")==="cancelled";
  const managed=params.searchParams.get("billing")==="managed";
  if(returned||cancelled||managed){
    params.searchParams.delete("billing");
    history.replaceState(history.state,"",params.toString());
  }
  let identity=null, generation=0, timer, opening=null, pending=returned;
  // Treat return/cancel as UI hints, never as proof of payment.
  let returnNotice=managed?"managed":cancelled?"cancelled":null;
  panel.hidden=false;
  async function update(attempts=1){
    if(opening)return;
    const ticket=++generation;
    clearTimeout(timer);
    checkout.disabled=true;
    refresh.disabled=true;
    portal.disabled=true;
    try{
      const {data:auth,error:authError}=await window.db.auth.getSession();
      if(ticket!==generation) return;
      if(authError) throw authError;
      identity=auth?.session?.user?.id||null;
      if(!identity){status.textContent="Log in to test Master Detective access.";return;}
      const {data,error}=await window.db.rpc("daily_case_test_master_active");
      if(ticket!==generation) return;
      if(error||typeof data!=="boolean") throw new Error("Status unavailable");
      portal.disabled=false;
      if(data){
        pending=false;
        status.textContent=returnNotice==="managed"?"Back from test subscription management. Any cancellation at period end keeps access until then.":"Test access is active. Open today’s Master Detective case under Ranked cases.";
        if(!document.querySelector("#rankedList button[data-difficulty='master']")){
          window.dispatchEvent(new Event("dailycase:refresh-cases"));
        }
        return;
      }
      if(pending){
        status.textContent="Waiting for Stripe to confirm test access. No access is granted by the return link.";
        if(attempts>1){timer=setTimeout(()=>void update(attempts-1),1800);return;}
        status.textContent="Test access isn’t confirmed yet. Check access again in a moment.";
        return;
      }
      status.textContent=returnNotice==="cancelled"?"Checkout was cancelled. No test access was granted.":"Use Stripe test payment details. No real payment is taken.";
      checkout.disabled=false;
    }catch{
      if(ticket===generation)status.textContent="Couldn’t check test access. Try again.";
    }finally{
      if(ticket===generation)refresh.disabled=false;
    }
  }
  refresh.onclick=()=>void update(pending?6:1);
  async function openStripe(manage){
    if(opening||!identity||(manage?portal.disabled:checkout.disabled)) return;
    const controls={checkout:checkout.disabled,portal:portal.disabled,refresh:refresh.disabled};
    const operation={};
    opening=operation;
    const ticket=++generation;
    clearTimeout(timer);
    checkout.disabled=true;
    portal.disabled=true;
    refresh.disabled=true;
    const owner=identity;
    let navigating=false, reconcile=false;
    returnNotice=null;
    status.textContent=manage?"Opening test subscription management…":"Opening Stripe test checkout…";
    try{
      const {data:auth,error:authError}=await window.db.auth.getSession();
      const session=auth?.session;
      if(ticket!==generation) return;
      if(authError||!session?.access_token||session.user?.id!==owner) throw new Error("Sign in again");
      const {data,error}=await window.db.functions.invoke(manage?"stripe-test-portal":"stripe-test-checkout",{
        method:"POST",headers:{Authorization:"Bearer "+session.access_token},body:{}
      });
      if(ticket!==generation) return;
      if(error){
        const code=error.context?.status;
        if(code===409){
          if(manage){status.textContent="Cancellation is already scheduled. Your access lasts until the paid period ends.";return;}
          pending=true;
          reconcile=true;
          return;
        }
        if(manage&&code===404){status.textContent="There’s no test subscription to manage.";return;}
        if(code===503){
          status.textContent=manage?"Test subscription management is unavailable right now. No settings changed.":"Test checkout is unavailable right now. No new checkout opened.";
          return;
        }
        throw error;
      }
      const destination=new URL(data?.url);
      if(destination.origin!==(manage?"https://billing.stripe.com":"https://checkout.stripe.com")||destination.username||destination.password)
        throw new Error("Unexpected checkout destination");
      location.assign(destination.href);
      navigating=true;
    }catch{
      if(ticket===generation)status.textContent=manage?"Couldn’t open test cancellation. Try again.":"Couldn’t open test checkout. Try again.";
    }finally{
      // An earlier account's response must never touch a newer account's buttons.
      if(opening===operation&&!navigating){
        opening=null;
        if(ticket===generation){
          checkout.disabled=controls.checkout;
          portal.disabled=controls.portal;
          refresh.disabled=controls.refresh;
          if(reconcile)void update(6);
        }
      }
    }
  }
  checkout.onclick=()=>void openStripe(false);
  portal.onclick=()=>void openStripe(true);
  window.db.auth.onAuthStateChange((_event,session)=>{
    const next=session?.user?.id||null;
    if(next===identity)return;
    generation++;
    clearTimeout(timer);
    if(identity){pending=false;returnNotice=null;}
    opening=null;
    identity=next;
    setTimeout(()=>void update(pending?6:1),0);
  });
  window.addEventListener("pageshow",event=>{
    // A browser Back can restore the page with all controls disabled mid-navigation.
    if(event.persisted){opening=null;void update(pending?6:1);}
  });
  void update(returned?6:1);
})();

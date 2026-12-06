(() => {
  "use strict";
  const origin=DAILY_CASE_TEST_ORIGIN;
  if(!origin || location.origin!==origin || location.hostname==="the-daily-case.pages.dev" ||
    !window.db || new URL(SUPABASE_URL).hostname==="axyxaplbftvryuemkdkm.supabase.co") return;
  const panel=document.getElementById("billingTestPanel");
  const status=document.getElementById("billingTestStatus");
  const checkout=document.getElementById("billingTestCheckout");
  const refresh=document.getElementById("billingTestRefresh");
  const params=new URL(location.href);
  const returned=params.searchParams.get("billing")==="returned";
  const cancelled=params.searchParams.get("billing")==="cancelled";
  if(returned||cancelled){
    params.searchParams.delete("billing");
    history.replaceState(history.state,"",params.toString());
  }
  let identity=null, generation=0, timer, running=false, pending=returned;
  panel.hidden=false;
  async function update(attempts=1){
    const ticket=++generation;
    clearTimeout(timer);
    checkout.disabled=true;
    refresh.disabled=true;
    try{
      const {data:auth,error:authError}=await window.db.auth.getSession();
      if(ticket!==generation) return;
      if(authError) throw authError;
      identity=auth?.session?.user?.id||null;
      if(!identity){status.textContent="Log in to test Master Detective access.";return;}
      const {data,error}=await window.db.rpc("daily_case_test_master_active");
      if(ticket!==generation) return;
      if(error||typeof data!=="boolean") throw new Error("Status unavailable");
      if(data){
        pending=false;
        status.textContent="Test access is active. Open today’s Master Detective case under Ranked cases.";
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
      status.textContent=cancelled?"Checkout was cancelled. No test access was granted.":"Use Stripe test payment details. No real payment is taken.";
      checkout.disabled=running;
    }catch{
      if(ticket===generation)status.textContent="Couldn’t check test access. Try again.";
    }finally{
      if(ticket===generation)refresh.disabled=false;
    }
  }
  refresh.onclick=()=>void update(pending?6:1);
  checkout.onclick=async()=>{
    if(running||!identity) return;
    running=true;
    const ticket=++generation;
    checkout.disabled=true;
    const owner=identity;
    status.textContent="Opening Stripe test checkout…";
    try{
      const {data:auth,error:authError}=await window.db.auth.getSession();
      const session=auth?.session;
      if(ticket!==generation) return;
      if(authError||!session?.access_token||session.user?.id!==owner) throw new Error("Sign in again");
      const {data,error}=await window.db.functions.invoke("stripe-test-checkout",{
        method:"POST",headers:{Authorization:"Bearer "+session.access_token},body:{}
      });
      if(ticket!==generation) return;
      if(error){
        if(error.context?.status===409){status.textContent="A checkout or subscription may already exist. Check test access before trying again.";return;}
        throw error;
      }
      const destination=new URL(data?.url);
      if(destination.origin!=="https://checkout.stripe.com"||destination.username||destination.password)
        throw new Error("Unexpected checkout destination");
      location.assign(destination.href);
    }catch{
      if(ticket===generation)status.textContent="Couldn’t open test checkout. Try again.";
    }finally{
      running=false;
      if(ticket===generation)checkout.disabled=false;
    }
  };
  window.db.auth.onAuthStateChange((_event,session)=>{
    const next=session?.user?.id||null;
    if(next===identity)return;
    generation++;
    clearTimeout(timer);
    identity=next;
    setTimeout(()=>void update(pending?6:1),0);
  });
  void update(returned?6:1);
})();

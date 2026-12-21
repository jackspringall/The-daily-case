// Intentionally not loaded by the default site. A reviewed provider entry point
// must mount this on an ad-enabled test build after checking consent.
export function mountRewardedInvestigator({db,provider,root,onUnlocked=()=>{},
  isHome=()=>true,pollMs=3000,pollLimit=20}){
  if(!root||typeof provider?.load!=="function"||typeof db?.rpc!=="function")return null;
  const element=(tag,text,to=root)=>{
    const node=document.createElement(tag);node.textContent=text;to.append(node);return node;
  };
  element("h3","Investigator");
  const status=element("p","");status.setAttribute("role","status");
  const action=element("button","");action.type="button";action.className="secondary";
  const dialog=element("dialog","");
  const heading=element("h3","Watch one ad?",dialog);heading.id="rewarded-investigator-title";
  dialog.setAttribute("aria-labelledby",heading.id);
  element("p","Watch one ad to unlock this Investigator case. You can decline and still play Rookie for free.",dialog);
  const accept=element("button","Watch ad",dialog);accept.type="button";accept.className="primary";
  const decline=element("button","No thanks",dialog);decline.type="button";decline.className="secondary";decline.autofocus=true;
  let user=null,version=0,refreshToken=0,flight=null,offer=null,job=null,polls=0,timer=null,lastMode=null;
  const ID=/^[a-z0-9][a-z0-9-]{0,99}$/;
  const TICKET=/^[0-9a-f-]{36}$/;
  const call=async(name,params)=>{
    const {data,error}=await db.rpc("daily_case_investigator_"+name,params);
    if(error)throw error;return data;
  };
  const button=(label,handler)=>{
    action.hidden=!label;action.textContent=label||"";action.onclick=handler||null;
  };
  const say=(mode,text,label,handler)=>{
    root.hidden=false;root.dataset.rewardState=mode;status.textContent=text;button(label,handler);lastMode=mode;
  };
  const stop=()=>{clearTimeout(timer);timer=null;};
  const active=(ticket,userId)=>version===ticket&&user===userId&&isHome();
  const release=()=>{try{flight?.abort();}finally{flight=null;}};
  function observe(caseId,earned=false){
    stop();job=caseId;
    say("verifying","Checking your unlock. You don’t need to watch another ad while we verify it.",
      "Check unlock",()=>void verify(caseId));
    if(earned)void verify(caseId);
    else if(polls++<pollLimit)timer=setTimeout(()=>void verify(caseId),pollMs);
  }
  async function verify(caseId){
    const token=version,current=user;
    if(!current||!isHome()||job!==caseId)return;
    try{
      const value=await call("reward_status",{p_case_id:caseId});
      if(!active(token,current)||job!==caseId)return;
      if(value==="unlocked"||value==="premium"){
        stop();job=null;
        say("unlocked","Investigator unlocked. Find it in your cases.");onUnlocked(caseId);return;
      }
      if(value==="verifying"){observe(caseId);return;}
      stop();job=null;
      if(offer===caseId)say("available","Investigator is still locked. You can try again or play Rookie.",
         "Unlock Investigator",()=>{if(isHome())dialog.showModal();});
      else say("closed","This unlock was not confirmed. Rookie is still available.");
    }catch{if(active(token,current)&&job===caseId)observe(caseId);}
  }
  async function refresh(){
    if(!isHome())return;
    const stamp=++refreshToken;
    const auth=await db.auth.getSession().catch(()=>null);
    if(stamp!==refreshToken||!isHome())return;
    const next=auth?.data?.session?.user?.id??null;
    if(user!==next){
      version++;user=next;stop();release();job=null;offer=null;polls=0;lastMode=null;
      if(dialog.open)dialog.close();root.hidden=true;
    }
    const token=version;
    if(flight)return;
    if(job){void verify(job);return;}
    try{
      const [offers,pending]=await Promise.all([call("offer"),user?call("pending"):Promise.resolve([])]);
      if(!active(token,next)||stamp!==refreshToken)return;
      const row=Array.isArray(offers)?offers.find(x=>ID.test(x?.id||"")):null;
      const waiting=Array.isArray(pending)?pending.find(x=>ID.test(x?.id||"")):null;
      offer=row?.id??null;
      if(waiting&&user){polls=0;observe(waiting.id);return;}
      if(lastMode==="unlocked"&&!offer)return;
      if(!offer){root.hidden=true;return;}
      if(!user)say("guest","Log in to unlock Investigator. Rookie is still available.","Player account",
        ()=>document.getElementById("account-panel")?.focus());
      else say("available","Watch one ad to unlock today’s Investigator.", "Unlock Investigator",
        ()=>{if(isHome())dialog.showModal();});
    }catch{if(active(token,next)&&stamp===refreshToken)root.hidden=true;}
  }
  async function watch(){
    if(!dialog.open||flight||!isHome()||!offer||!user)return;
    dialog.close();const caseId=offer,token=version,current=user;
    const controller=new AbortController();flight=controller;let slot;
    say("loading","Looking for an ad…");
    const currentFlight=()=>active(token,current)&&flight===controller;
    try{
      const plan=await call("reward_prepare",{p_case_id:caseId});
      if(!currentFlight())return;
      if(plan?.status==="unlocked"||plan?.status==="premium"||plan?.status==="verifying"){
        release();polls=0;observe(caseId,true);return;
      }
      if(plan?.status!=="pending"||!TICKET.test(plan.ticket||""))
        throw new Error("no offer");
      slot=await provider.load({ticket:plan.ticket,signal:controller.signal});
      if(!currentFlight())return;
      if(typeof slot?.show!=="function")throw new Error("no ad");
      const claim=await call("reward_begin",{p_ticket:plan.ticket});
      if(!currentFlight())return;
      if(["verifying","unlocked","premium"].includes(claim)){polls=0;observe(caseId,true);return;}
      if(claim!=="ready")throw new Error("expired offer");
      polls=0;observe(caseId);
      // Show returns when the ad closes; browser events NEVER grant access.
      await slot.show({signal:controller.signal});
      if(currentFlight()&&job===caseId)void verify(caseId);
    }catch{
      if(currentFlight()&&!job)say("no-fill","No ad is available right now. Play Rookie or try again.",
        "Try again",()=>{if(isHome())dialog.showModal();});
    }finally{
      try{slot?.dispose?.();}catch{}
      if(flight===controller)flight=null;
    }
  }
  accept.onclick=()=>void watch();decline.onclick=()=>dialog.close();
  return {refresh,stop:()=>{
    version++;refreshToken++;stop();release();job=null;offer=null;if(dialog.open)dialog.close();root.hidden=true;
  }};
}

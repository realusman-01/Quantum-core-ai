// Opt-in live revision monitor: metadata and an expiring presence count only.
// Actual project reads/publishes stay in their reviewed, revision-safe dialogs.
const LIVE_COLLAB_INTERVAL=10000,LIVE_COLLAB_MAX=30,LIVE_COLLAB_DURATION=300000;
let liveCollab=null;
function liveProjectLink(target){
 const t=teamLink(target),d=collabLink(target);
 if(t&&!d)return {scope:"team",teamId:t.team,projectId:t.id,account:t.account,revision:t.revision};
 if(d&&!t&&!target.teamCollaboration)return {scope:"direct",teamId:null,projectId:d.id,account:d.account,revision:d.revision};
 return null;
}
function liveCurrent(s){
 const link=liveProjectLink(project);
 return liveCollab===s&&project===s.target&&!!link&&link.account===s.account&&link.scope===s.scope&&link.projectId===s.projectId&&link.teamId===s.teamId;
}
function liveShow(message,review=false){
 $("liveCollabBar").hidden=false;
 if($("liveCollabStatus").textContent!==message)$("liveCollabStatus").textContent=message;
 $("liveCollabReview").hidden=!review;
 $("liveCollabStop").textContent=liveCollab?"Stop":"Close";
}
function stopLiveCollaboration(message="",show=false){
 const s=liveCollab;liveCollab=null;if(s){clearInterval(s.timer);s.controller?.abort();}
 $("draftOpen").hidden=true;
 $("liveCollabStatus").textContent="";$("liveCollabReview").hidden=true;$("liveCollabBar").hidden=true;
 if(show&&message)liveShow(message);
}
function liveProjectChanged(){if(liveCollab&&!liveCurrent(liveCollab))stopLiveCollaboration();else if(!liveCollab)$("liveCollabBar").hidden=true;}
async function liveAccount(s){
 if(!liveCurrent(s))throw Error("Live workspace changed.");
 const result=await cloudAwait(window.quantumStudioSupabase?.auth?.getSession());
 const session=result?.data?.session;
 if(!session?.access_token||session.user?.id!==s.account||session.user?.is_anonymous===true){const e=Error("Account changed.");e.status=401;throw e;}
 return session;
}
async function liveHeartbeat(s){
 if(!liveCurrent(s)){if(liveCollab===s)stopLiveCollaboration();return;}
 if(s.count>=LIVE_COLLAB_MAX||Date.now()>=s.deadline){stopLiveCollaboration("Live monitoring paused after its bounded session. Local drafts stay saved; start again when needed.",true);return;}
 if(s.busy||document.hidden||document.querySelector("dialog[open]"))return;
 s.busy=true;s.count++;
 let timer;
 try{
  const session=await liveAccount(s);if(!liveCurrent(s))return;
  const controller=new AbortController();s.controller=controller;timer=setTimeout(()=>controller.abort(),18000);
  const response=await fetch("/api/github",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({action:"live_watch",scope:s.scope,teamId:s.teamId,projectId:s.projectId}),signal:controller.signal});
  const data=await response.json().catch(()=>null);
  if(!liveCurrent(s))return;
  await liveAccount(s);if(!liveCurrent(s))return;
  if(!response.ok){const e=Error("Live collaboration access or connection changed.");e.status=response.status;throw e;}
  if(!data||data.accountId!==s.account||data.scope!==s.scope||data.teamId!==s.teamId||data.projectId!==s.projectId||!teamId(data.revision)||!collabRoles.includes(data.role)||!Number.isInteger(data.activeCount)||data.activeCount<1||data.activeCount>9)throw Error("Live metadata could not be verified.");
  const changed=liveProjectLink(s.target)?.revision!==data.revision;
  $("draftOpen").hidden=changed||!["owner","editor"].includes(data.role);
  liveShow("Live revision status ("+s.scope+") · "+data.activeCount+" active in last 25s · "+data.role+(changed?" · New revision available; your local draft was not changed.":" · Linked revision is current; publish local changes explicitly."),changed);
 }catch(e){
  if(!liveCurrent(s))return;
  if(e.status===401){stopLiveCollaboration();return;}
  if(e.status===403||e.status===404)stopLiveCollaboration("Live access ended or was revoked. Local files remain unchanged.",true);
  else if(e.status===429)stopLiveCollaboration("Live monitoring paused at the account limit. Local files remain unchanged.",true);
  else stopLiveCollaboration("Live connection interrupted. Local draft is unchanged. Check access before restarting.",true);
 }finally{clearTimeout(timer);s.controller=null;s.busy=false;}
}
async function startLiveCollaboration(){
 if(liveCollab){stopLiveCollaboration();return;}
 const target=project,link=liveProjectLink(target);
 if(!link){toast("Open a shared or team revision as a linked local copy before starting live updates.");return;}
 if(!confirm("Monitor live shared revision status for this linked project? Your account contributes only to an expiring presence count. No files are uploaded, downloaded or overwritten automatically."))return;
 const s={...link,target,count:0,busy:false,timer:null,controller:null,deadline:Date.now()+LIVE_COLLAB_DURATION};liveCollab=s;
 liveShow("Checking live access…");
 // Keep the metadata visible while the user continues local editing.
 if(window.innerWidth<=900&&activeSection==="files")activateSection("code");
 await liveHeartbeat(s);
 if(liveCurrent(s))s.timer=setInterval(()=>void liveHeartbeat(s),LIVE_COLLAB_INTERVAL);
}
$("liveCollabOpen").onclick=startLiveCollaboration;
$("liveCollabStop").onclick=()=>stopLiveCollaboration();
$("liveCollabReview").onclick=()=>{const s=liveCollab;if(!s||!liveCurrent(s))return;const scope=s.scope;stopLiveCollaboration();if(scope==="team")void openTeamWorkspace();else void $("collabOpen").click();};
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{if(liveCollab&&event!=="INITIAL_SESSION"&&(event==="SIGNED_OUT"||session?.user?.id!==liveCollab.account))stopLiveCollaboration();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&liveCollab&&Date.now()>=liveCollab.deadline)stopLiveCollaboration("Live monitoring paused. Local draft remains unchanged.",true);});
window.addEventListener("pagehide",()=>stopLiveCollaboration(),{once:true});

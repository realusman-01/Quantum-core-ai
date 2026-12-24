// Account-bound read-only integrations. Only explicit provider reads; the
// selected metadata stays ephemeral and can be reviewed in an Ask draft.
const integrationCards=[
 {id:"supabase",label:"Supabase",description:"Projects and exposed public schema metadata. No database rows or SQL.",setupUrl:"https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration",dashboard:"https://supabase.com/dashboard",authOrigin:"https://api.supabase.com",authPath:"/v1/oauth/authorize"},
 {id:"sentry",label:"Sentry",description:"Authorized projects and recent issue counts by category. No raw events or user data.",setupUrl:"https://docs.sentry.io/api/auth/#oauth2",dashboard:"https://sentry.io/organizations/",authOrigin:"https://sentry.io",authPath:"/oauth/authorize/"},
 {id:"figma",label:"Figma",description:"Inspect a chosen design file's structure, layout and appearance. No comments or raw design text.",setupUrl:"https://www.figma.com/developers/apps",dashboard:"https://www.figma.com/files/",authOrigin:"https://www.figma.com",authPath:"/oauth",locatorLabel:"Figma file link or key",locatorRequired:true,locatorPlaceholder:"https://www.figma.com/design/…"},
 {id:"cloudflare",label:"Cloudflare",description:"Authorized domain zones and DNS record types. No DNS changes or raw record targets.",setupUrl:"https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/",dashboard:"https://dash.cloudflare.com/",authOrigin:"https://dash.cloudflare.com",authPath:"/oauth2/auth"}
];
const integrationContextMarker="[Studio integration context: review only]";
let integrationJob=null,integrationStates=new Map(),integrationId="supabase",integrationOverview=null,integrationRows=[],integrationOwner=null,integrationContextUsed=false;
function stopIntegrationJob(){integrationJob?.controller.abort();integrationJob=null;}
function resetIntegrationSelection(){integrationRows=[];integrationOverview=null;$("integrationResource").replaceChildren(new Option("Select an authorized resource",""));$("integrationResult").textContent="";$("integrationResult").hidden=true;$("integrationDraft").hidden=true;$("integrationInspect").disabled=true;}
function closeIntegrationView(){stopIntegrationJob();resetIntegrationSelection();$("integrationLocator").value="";integrationStates.clear();}
async function integrationRequest(body,signal){
 let auth,owner;try{const session=(await window.quantumStudioSupabase?.auth.getSession())?.data?.session;auth=session?.access_token;owner=session?.user?.id;}catch{}
 if(!auth||!owner)throw Error("Sign in with Google in Quantum Core AI to connect accounts.");
 if(integrationOwner&&integrationOwner!==owner){clearIntegrationAccountData();throw Error("Account changed. Open Integrations again.");}integrationOwner=owner;
 const response=await fetch("/api/github",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Authorization:"Bearer "+auth},body:JSON.stringify(body),signal});
 const data=await response.json().catch(()=>({}));if(!response.ok){const e=Error(typeof data.error==="string"?data.error.slice(0,240):"Integration request failed. Try again.");e.status=response.status;throw e;}return data;
}
function renderIntegrationCard(){
 const card=integrationCards.find(c=>c.id===integrationId),state=integrationStates.get(card.id)||{};
 for(const button of $("integrationProviders").querySelectorAll("button")){const id=button.dataset.provider,s=integrationStates.get(id);button.classList.toggle("selected",id===card.id);button.setAttribute("aria-pressed",String(id===card.id));button.querySelector("small").textContent=s?.connected?"Connected":s?.configured?"Ready to connect":integrationStates.has(id)?"Setup pending":"Not checked";}
 $("integrationTitle").textContent=card.label;$("integrationDescription").textContent=card.description;$("integrationDashboard").href=card.dashboard;$("integrationSetup").href=card.setupUrl;
 $("integrationConnect").hidden=!state.configured||state.connected;$("integrationDisconnect").hidden=!state.connected;
 $("integrationReadPanel").hidden=!state.connected;
 const locLabel=state.locatorLabel||card.locatorLabel;$("integrationLocatorLabel").hidden=!locLabel;$("integrationLocatorTitle").textContent=locLabel||"Resource locator";$("integrationLocator").placeholder=String(state.locatorPlaceholder||card.locatorPlaceholder||"").slice(0,150);
 $("integrationStatus").textContent=state.connected?"Connected for this browser session. Choose an authorized resource to read metadata.":state.configured?"Connect and approve the specific read-only resources you choose.":integrationStates.has(card.id)?"The app owner must register a read-only authorization app before this connection can activate.":"Check account connection status. Sign-in is required.";
 $("integrationInspect").disabled=!$("integrationResource").value;
 for(const id of ["integrationRefresh","integrationLocator","integrationResource","integrationConnect","integrationDisconnect","integrationList","integrationDraft"])$(id).disabled=false;
}
async function integrationAction(fn){
 if(integrationJob||!$("integrationDialog").open)return;
 const job={controller:new AbortController(),target:project,id:integrationId};integrationJob=job;
 const current=()=>integrationJob===job&&project===job.target&&integrationId===job.id&&$("integrationDialog").open;
 for(const id of ["integrationRefresh","integrationLocator","integrationResource","integrationConnect","integrationDisconnect","integrationList","integrationInspect","integrationDraft"])$(id).disabled=true;
 try{await fn(job,current);}catch(error){if(current()){$("integrationStatus").textContent=error.message||"Integration request was not confirmed.";if(error.status===401){const old=integrationStates.get(job.id)||{};integrationStates.set(job.id,{...old,connected:false});resetIntegrationSelection();renderIntegrationCard();$("integrationStatus").textContent=error.message;}}}
 finally{if(integrationJob===job){integrationJob=null;for(const id of ["integrationRefresh","integrationLocator","integrationResource","integrationConnect","integrationDisconnect","integrationList","integrationDraft"])$(id).disabled=false;$("integrationInspect").disabled=!$("integrationResource").value;}}
}
async function refreshIntegrationCatalog(){return integrationAction(async(job,current)=>{
 $("integrationStatus").textContent="Checking configured connections…";
 const data=await integrationRequest({action:"integration_catalog"},job.controller.signal);if(!current())return;
 if(!Array.isArray(data.providers))throw Error("Invalid account connection response.");
 integrationStates=new Map(data.providers.filter(s=>integrationCards.some(c=>c.id===s?.id)).map(s=>[s.id,{configured:s.configured===true,connected:s.connected===true,locatorLabel:typeof s.locatorLabel==="string"?s.locatorLabel.slice(0,100):null,locatorPlaceholder:typeof s.locatorPlaceholder==="string"?s.locatorPlaceholder.slice(0,150):null,locatorRequired:s.locatorRequired===true}]));
 resetIntegrationSelection();renderIntegrationCard();
 });}
function selectIntegration(id){if(!integrationCards.some(c=>c.id===id))return;stopIntegrationJob();integrationId=id;resetIntegrationSelection();$("integrationLocator").value="";renderIntegrationCard();}
async function openStudioIntegrations(){
 if(activeJob||githubBusy||!project||$("integrationDialog").open)return;
 const url=new URL(location.href),requested=url.searchParams.get("integration"),status=url.searchParams.get("integrationStatus");
 if(requested||status){url.searchParams.delete("integration");url.searchParams.delete("integrationStatus");window.history.replaceState(null,"",url.href);}
 closeIntegrationView();if(integrationCards.some(c=>c.id===requested))integrationId=requested;
 renderIntegrationCard();$("integrationDialog").showModal();await refreshIntegrationCatalog();
 if(status==="authorization-failed"&&$("integrationDialog").open)$("integrationStatus").textContent="Authorization was not completed. Reconnect and approve only the listed read-only permissions.";
}
for(const card of integrationCards){const button=document.createElement("button"),name=document.createElement("strong"),small=document.createElement("small");button.type="button";button.className="btn integration-card";button.dataset.provider=card.id;button.setAttribute("aria-pressed","false");name.textContent=card.label;small.textContent="Not checked";button.append(name,small);button.onclick=()=>{selectIntegration(card.id);if(!integrationStates.has(card.id))refreshIntegrationCatalog();};$("integrationProviders").append(button);}
$("integrationsOpen").onclick=openStudioIntegrations;
$("integrationClose").onclick=()=>$("integrationDialog").close();
$("integrationDialog").addEventListener("close",closeIntegrationView);
$("integrationRefresh").onclick=refreshIntegrationCatalog;
$("integrationConnect").onclick=()=>integrationAction(async(job,current)=>{
 if(!save())throw Error("Save your workspace before connecting an account.");await flushWorkspace();
 const result=await integrationRequest({action:"integration_authorize",provider:job.id},job.controller.signal);if(!current())return;
 const card=integrationCards.find(c=>c.id===job.id),url=new URL(result.authorizeUrl);
 if(url.origin!==card.authOrigin||url.pathname!==card.authPath||url.username||url.password||url.hash||!url.searchParams.get("state"))throw Error("Invalid provider authorization destination.");location.href=url.href;
});
$("integrationDisconnect").onclick=()=>integrationAction(async(job,current)=>{
 await integrationRequest({action:"integration_disconnect",provider:job.id},job.controller.signal);if(!current())return;integrationStates.set(job.id,{...integrationStates.get(job.id),connected:false});resetIntegrationSelection();$("integrationLocator").value="";renderIntegrationCard();$("integrationStatus").textContent="Disconnected from this browser. To revoke the provider grant, visit its account settings.";
});
$("integrationList").onclick=()=>integrationAction(async(job,current)=>{
 const state=integrationStates.get(job.id)||{},card=integrationCards.find(c=>c.id===job.id),locator=$("integrationLocator").value.trim();
 if((state.locatorRequired||card.locatorRequired)&&!locator)throw Error("Enter the chosen file link or key first.");
 resetIntegrationSelection();$("integrationStatus").textContent="Reading authorized resources…";
 const data=await integrationRequest({action:"integration_list",provider:job.id,locator},job.controller.signal);if(!current())return;
 if(!Array.isArray(data.resources))throw Error("Invalid resource list.");
 integrationRows=data.resources.slice(0,40).filter(row=>typeof row?.ref==="string"&&row.ref.length<=3650&&typeof row.label==="string");
 for(const row of integrationRows)$("integrationResource").add(new Option(row.label.slice(0,160)+(row.detail?" · "+String(row.detail).slice(0,120):""),row.ref));
 if(integrationRows.length===1)$("integrationResource").value=integrationRows[0].ref;
 $("integrationStatus").textContent=integrationRows.length?"Choose a resource to review its read-only overview.":"No authorized resources found. Check your grant in the provider account.";
});
$("integrationLocator").oninput=()=>{stopIntegrationJob();resetIntegrationSelection();renderIntegrationCard();};
$("integrationResource").onchange=()=>{integrationOverview=null;$("integrationResult").hidden=true;$("integrationDraft").hidden=true;$("integrationInspect").disabled=!$("integrationResource").value;};
$("integrationInspect").onclick=()=>integrationAction(async(job,current)=>{
 const selected=integrationRows.find(row=>row.ref===$("integrationResource").value);if(!selected)return;
 integrationOverview=null;$("integrationResult").hidden=true;$("integrationDraft").hidden=true;$("integrationStatus").textContent="Reading selected metadata…";
 const data=await integrationRequest({action:"integration_inspect",provider:job.id,ref:selected.ref},job.controller.signal);if(!current())return;
 if(typeof data.title!=="string"||!Array.isArray(data.lines)||data.lines.some(line=>typeof line!=="string"))throw Error("Invalid provider metadata response.");
 const text=(data.title.slice(0,180)+"\n"+data.lines.slice(0,50).join("\n")).slice(0,3000);
 integrationOverview={projectId:job.target.id,provider:job.id,text};$("integrationResult").textContent=text;$("integrationResult").hidden=false;$("integrationDraft").hidden=false;$("integrationStatus").textContent="Verified provider read. Review this metadata before adding it to an AI draft.";
});
$("integrationDraft").onclick=()=>{
 if(!integrationOverview||integrationOverview.projectId!==project?.id||activeJob)return;const card=integrationCards.find(c=>c.id===integrationOverview.provider);
 const prior=agentMode==="ask"?$("prompt").value:agentDrafts.ask||"";
 const text=(prior.trim()?prior.trim():"Review this "+card.label+" metadata and suggest practical next steps.")+"\n\n"+integrationContextMarker+"\n"+integrationOverview.text+"\n[End integration context]";
 if(text.length>6000)return toast("Your Ask draft is too long. Shorten it before adding this metadata.");
 integrationContextUsed=true;setAgentMode("ask");$("prompt").value=text;agentDrafts.ask=text;$("integrationDialog").close();activateSection("ai");$("prompt").focus();toast("Metadata added to the read-only Ask draft. Nothing has been sent; review it first.");
};

function clearIntegrationAccountData(){
 if($("integrationDialog").open)$("integrationDialog").close();closeIntegrationView();integrationOwner=null;
 for(const mode of ["ask","build","research"])if(agentDrafts[mode]?.includes(integrationContextMarker))agentDrafts[mode]="";
 if($("prompt").value.includes(integrationContextMarker))$("prompt").value="";
 if(integrationContextUsed){if(activeJob?.mode==="ask"){activeJob.activity?.dispose();activeJob.controller.abort();activeJob=null;setAgentBusy(false);}$("right").classList.remove("has-activity");$("log").replaceChildren();bubble("ai","Account changed. Private integration context was cleared.");integrationContextUsed=false;}
}
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{if(event!=="INITIAL_SESSION"&&integrationOwner&&(event==="SIGNED_OUT"||session?.user?.id!==integrationOwner))clearIntegrationAccountData();});

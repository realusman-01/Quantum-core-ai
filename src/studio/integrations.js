// Account-bound read-only integrations. Only explicit provider reads; the
// selected metadata stays ephemeral and can be reviewed in an Ask draft.
const integrationCards=[
 {id:"supabase",label:"Supabase",description:"Projects and exposed public schema metadata. No database rows or SQL.",setupUrl:"https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration",dashboard:"https://supabase.com/dashboard",authOrigin:"https://api.supabase.com",authPath:"/v1/oauth/authorize"},
 {id:"sentry",label:"Sentry",description:"Authorized projects and recent issue counts by category. No raw events or user data.",setupUrl:"https://docs.sentry.io/api/auth/#oauth2",dashboard:"https://sentry.io/organizations/",authOrigin:"https://sentry.io",authPath:"/oauth/authorize/"},
 {id:"figma",label:"Figma",description:"Inspect a chosen design file's structure, layout and appearance. No comments or raw design text.",setupUrl:"https://www.figma.com/developers/apps",dashboard:"https://www.figma.com/files/",authOrigin:"https://www.figma.com",authPath:"/oauth",locatorLabel:"Figma file link or key",locatorRequired:true,locatorPlaceholder:"https://www.figma.com/design/…"},
 {id:"cloudflare",label:"Cloudflare",description:"Authorized domain zones and DNS record types. No DNS changes or raw record targets.",setupUrl:"https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/",dashboard:"https://dash.cloudflare.com/",authOrigin:"https://dash.cloudflare.com",authPath:"/oauth2/auth"}
];
const integrationPausedMessage="Sentry connection is temporarily unavailable due to a provider authorization issue. No action is needed. Please check back later.";
const integrationContextMarker="[Studio integration context: review only]";
let integrationJob=null,integrationStates=new Map(),integrationId="supabase",integrationOverview=null,integrationRows=[],integrationOwner=null,integrationContextUsed=false;
function stopIntegrationJob(){integrationJob?.controller.abort();integrationJob=null;}
function resetIntegrationSelection(){integrationRows=[];integrationOverview=null;$("integrationResource").replaceChildren(new Option("Select an authorized resource",""));$("integrationResult").textContent="";$("integrationResult").hidden=true;$("integrationDraft").hidden=true;$("integrationInspect").disabled=true;}
function closeIntegrationView(){stopIntegrationJob();resetSupabaseWrite();resetIntegrationSelection();$("integrationLocator").value="";integrationStates.clear();}
async function integrationRequest(body,signal){
 let auth,owner;try{const session=(await window.quantumStudioSupabase?.auth.getSession())?.data?.session;auth=session?.access_token;owner=session?.user?.id;}catch{}
 if(!auth||!owner)throw Error("Sign in with Google in Quantum Core AI to connect accounts.");
 if(integrationOwner&&integrationOwner!==owner){clearIntegrationAccountData();throw Error("Account changed. Open Integrations again.");}integrationOwner=owner;
 const response=await fetch("/api/github",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Authorization:"Bearer "+auth},body:JSON.stringify(body),signal});
 const data=await response.json().catch(()=>({}));
 signal?.throwIfAborted();
 const after=(await cloudAwait(window.quantumStudioSupabase.auth.getSession()))?.data?.session;
 signal?.throwIfAborted();
 if(!after?.access_token||after.user?.id!==owner||integrationOwner!==owner){clearIntegrationAccountData();throw Error("Account changed. Review the provider dashboard before retrying.");}
 if(body.action==="supabase_write_execute"&&response.status===502&&data?.status==="unconfirmed")return data;if(!response.ok){const e=Error(typeof data.error==="string"?data.error.slice(0,240):"Integration request failed. Try again.");e.status=response.status;throw e;}return data;
}
function renderIntegrationCard(){
 const card=integrationCards.find(c=>c.id===integrationId),state=integrationStates.get(card.id)||{};$("sbWritePanel").hidden=card.id!=="supabase";
 for(const button of $("integrationProviders").querySelectorAll("button")){const id=button.dataset.provider,s=integrationStates.get(id);button.classList.toggle("selected",id===card.id);button.setAttribute("aria-pressed",String(id===card.id));button.querySelector("small").textContent=s?.connected?"Connected":s?.authorizationPaused?"Temporarily unavailable":s?.configured?"Ready to connect":integrationStates.has(id)?"Setup pending":"Not checked";}
 $("integrationTitle").textContent=card.label;$("integrationDescription").textContent=card.description;$("integrationDashboard").href=card.dashboard;$("integrationSetup").href=card.setupUrl;
 $("integrationConnect").hidden=!state.configured||state.connected||state.authorizationPaused;$("integrationDisconnect").hidden=!state.connected;
 $("integrationReadPanel").hidden=!state.connected;
 const locLabel=state.locatorLabel||card.locatorLabel;$("integrationLocatorLabel").hidden=!locLabel;$("integrationLocatorTitle").textContent=locLabel||"Resource locator";$("integrationLocator").placeholder=String(state.locatorPlaceholder||card.locatorPlaceholder||"").slice(0,150);
 $("integrationStatus").textContent=state.connected?(state.authorizationPaused?"Connected for this browser session. New Sentry connections are temporarily unavailable.":"Connected for this browser session. Choose an authorized resource to read metadata."):state.authorizationPaused?integrationPausedMessage:state.configured?"Connect and approve the specific read-only resources you choose.":integrationStates.has(card.id)?"The app owner must register a read-only authorization app before this connection can activate.":"Check account connection status. Sign-in is required.";
 $("integrationInspect").disabled=!$("integrationResource").value;
 for(const id of ["integrationRefresh","integrationLocator","integrationResource","integrationConnect","integrationDisconnect","integrationList","integrationDraft"])$(id).disabled=false;
}
async function integrationAction(fn){
 if(integrationJob||writeJob||!$("integrationDialog").open)return;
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
 integrationStates=new Map(data.providers.filter(s=>integrationCards.some(c=>c.id===s?.id)).map(s=>[s.id,{configured:s.configured===true,connected:s.connected===true,authorizationPaused:s.id==="sentry"&&s.authorizationPaused===true,locatorLabel:typeof s.locatorLabel==="string"?s.locatorLabel.slice(0,100):null,locatorPlaceholder:typeof s.locatorPlaceholder==="string"?s.locatorPlaceholder.slice(0,150):null,locatorRequired:s.locatorRequired===true}]));
 resetIntegrationSelection();renderIntegrationCard();
 });}
function selectIntegration(id){if(!integrationCards.some(c=>c.id===id)||writeJob?.executing)return;stopIntegrationJob();resetSupabaseWrite();integrationId=id;resetIntegrationSelection();$("integrationLocator").value="";renderIntegrationCard();}
async function openStudioIntegrations(){
 if(activeJob||githubBusy||!project||$("integrationDialog").open)return;
 const url=new URL(location.href),requested=url.searchParams.get("integration"),status=url.searchParams.get("integrationStatus"),writeStatus=url.searchParams.get("supabaseWriteStatus");
 if(requested||status||writeStatus){url.searchParams.delete("integration");url.searchParams.delete("integrationStatus");url.searchParams.delete("supabaseWriteStatus");window.history.replaceState(null,"",url.href);}
 closeIntegrationView();if(integrationCards.some(c=>c.id===requested))integrationId=requested;
 renderIntegrationCard();$("integrationDialog").showModal();await refreshIntegrationCatalog();
 if(status==="authorization-failed"&&$("integrationDialog").open&&!integrationStates.get(integrationId)?.authorizationPaused)$("integrationStatus").textContent="Authorization was not completed. Reconnect and approve only the listed read-only permissions.";
 if(writeStatus&&integrationId==="supabase"&&$("integrationDialog").open){$("sbWritePanel").open=true;await refreshSupabaseWrite();if(writeStatus!=="connected")$("sbWriteStatus").textContent="Write authorization was not completed. Use only the separate write app and choose exactly one project.";}
}
for(const card of integrationCards){const button=document.createElement("button"),name=document.createElement("strong"),small=document.createElement("small");button.type="button";button.className="btn integration-card";button.dataset.provider=card.id;button.setAttribute("aria-pressed","false");name.textContent=card.label;small.textContent="Not checked";button.append(name,small);button.onclick=()=>{selectIntegration(card.id);if(!integrationStates.has(card.id))refreshIntegrationCatalog();};$("integrationProviders").append(button);}
$("integrationsOpen").onclick=openStudioIntegrations;
$("integrationClose").onclick=()=>{if(!writeJob?.executing)$("integrationDialog").close();};
$("integrationDialog").addEventListener("cancel",e=>{if(writeJob?.executing)e.preventDefault();});
$("integrationDialog").addEventListener("close",closeIntegrationView);
$("integrationRefresh").onclick=refreshIntegrationCatalog;
$("integrationConnect").onclick=()=>integrationAction(async(job,current)=>{
 if(integrationStates.get(job.id)?.authorizationPaused)throw Error(integrationPausedMessage);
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

// The write pilot is isolated from read-only connections and AI drafts. A
// structured form produces SQL only on the server, with a separate short grant.
const sbWriteTypes=["text","integer","bigint","boolean","uuid","timestamptz","numeric","jsonb","date"];
let writeJob=null,writeState=null,writePlan=null,writeExpiryTimer=null;
let pendingReceipt=null,receiptExpiry;
function offerReceiptCheck(plan){
 clearTimeout(receiptExpiry);
 pendingReceipt=plan&&plan.expiresAt>Date.now()?plan:null;
 $("sbWriteVerify").hidden=!pendingReceipt;
 if(pendingReceipt)receiptExpiry=setTimeout(()=>offerReceiptCheck(null),Math.max(0,plan.expiresAt-Date.now()));
}
function clearWritePlan(){offerReceiptCheck(null);clearTimeout(writeExpiryTimer);writeExpiryTimer=null;writePlan=null;$("sbWritePreview").hidden=true;$("sbWritePreview").textContent="";$("sbWriteConfirmPanel").hidden=true;$("sbWriteConfirmation").value="";$("sbWriteExecute").disabled=true;}
function invalidateWriteForm(){clearWritePlan();$("sbWriteReceipt").hidden=true;$("sbWriteReceipt").textContent="";}
function renderWriteState(){
 const ready=writeState?.configured===true,connected=writeState?.connected===true;
 $("sbWriteConnect").hidden=!ready||connected;$("sbWriteDisconnect").hidden=!connected;$("sbWriteReview").hidden=!connected;
 $("sbWriteStatus").textContent=connected?"Separate write access is connected for one project: "+writeState.project.ref+". Draft and review before any change.":ready?"Separate owner write app is configured. Connect and select exactly one project.":writeState?"Remote write is awaiting separate owner setup. SQL draft only; no remote changes.":"Draft mode available. Check pilot status before connecting.";
 $("sbWriteExecute").disabled=!writePlan||Date.now()>=writePlan.expiresAt||$("sbWriteConfirmation").value!==writePlan.confirmation||!!writeJob;
}
function newWriteColumn(initial=false){
 if($("sbWriteColumns").children.length>=8)return;
 const row=document.createElement("div");row.className="sb-write-row";
 const label=(text,field)=>{const l=document.createElement("label");l.append(document.createTextNode(text),field);return l;};
 const name=document.createElement("input");name.maxLength=48;name.placeholder="column_name";name.autocomplete="off";name.spellcheck=false;name.setAttribute("autocapitalize","off");name.dataset.field="name";
 const type=document.createElement("select");type.dataset.field="type";for(const value of sbWriteTypes)type.add(new Option(value,value));
 const required=document.createElement("input");required.type="checkbox";required.dataset.field="required";
 const pk=document.createElement("input");pk.type="checkbox";pk.dataset.field="primaryKey";
 const check=(text,input)=>{const l=document.createElement("label");l.className="sb-write-check";l.append(input,document.createTextNode(text));return l;};
 const remove=document.createElement("button");remove.type="button";remove.className="btn";remove.textContent="Remove column";
 remove.onclick=()=>{if($("sbWriteColumns").children.length<=1||writeJob)return;row.remove();invalidateWriteForm();updateWriteColumnButtons();};
 pk.onchange=()=>{if(pk.checked){required.checked=true;for(const other of $("sbWriteColumns").querySelectorAll('[data-field="primaryKey"]'))if(other!==pk)other.checked=false;}invalidateWriteForm();};
 required.onchange=()=>{if(!required.checked)pk.checked=false;invalidateWriteForm();};name.oninput=type.onchange=invalidateWriteForm;
 row.append(label("Column name",name),label("Type",type),check("Not null",required),check("Primary key",pk),remove);$("sbWriteColumns").append(row);
 if(initial){name.value="id";type.value="uuid";required.checked=true;pk.checked=true;}updateWriteColumnButtons();
}
function updateWriteColumnButtons(){const count=$("sbWriteColumns").children.length;$("sbWriteAdd").disabled=!!writeJob||count>=8;for(const b of $("sbWriteColumns").querySelectorAll("button"))b.disabled=!!writeJob||count<=1;}
function writeSpec(){return {table:$("sbWriteTable").value.trim(),columns:[...$("sbWriteColumns").children].map(row=>({name:row.querySelector('[data-field="name"]').value.trim(),type:row.querySelector('[data-field="type"]').value,required:row.querySelector('[data-field="required"]').checked,primaryKey:row.querySelector('[data-field="primaryKey"]').checked}))};}
function setWriteBusy(busy,executing=false){
 for(const el of $("sbWritePanel").querySelectorAll("input,select,button"))el.disabled=busy;
 $("integrationClose").disabled=busy&&executing;
 for(const b of $("integrationProviders").querySelectorAll("button"))b.disabled=busy&&executing;
 if(!busy){updateWriteColumnButtons();$("sbWriteExecute").disabled=!writePlan||Date.now()>=writePlan.expiresAt||$("sbWriteConfirmation").value!==writePlan.confirmation;}
}
function resetSupabaseWrite(){writeJob?.controller.abort();writeJob=null;writeState=null;invalidateWriteForm();$("sbWriteTable").value="";$("sbWriteColumns").replaceChildren();$("sbWritePanel").open=false;newWriteColumn(true);setWriteBusy(false);renderWriteState();}
async function writeAction(fn,{executing=false}={}){
 if(writeJob||integrationJob||integrationId!=="supabase"||!$("integrationDialog").open)return;
 const job={controller:new AbortController(),target:project,executing};writeJob=job;setWriteBusy(true,executing);
 const current=()=>writeJob===job&&project===job.target&&integrationId==="supabase"&&$("integrationDialog").open;
 try{await fn(job,current);}catch(error){if(current()){
  if(executing){clearWritePlan();const prior=job.reviewed;if(prior){$("sbWritePreview").textContent=prior.sql;$("sbWritePreview").hidden=false;}$("sbWriteReceipt").hidden=false;const rejected=[400,401,403,409,429].includes(error.status);if(!rejected)offerReceiptCheck(prior);$("sbWriteReceipt").textContent=(rejected?"This submission was rejected before any new write. If an earlier request was attempted, verify it in the Supabase dashboard.":"Write request could not be confirmed. Do not retry blindly. Inspect the project in the Supabase dashboard before making a new review.")+(prior?"\nOperation: "+prior.operationId+"\nProject: "+prior.project.ref+"\nTable: "+prior.table:"");}
  else $("sbWriteStatus").textContent=error.message||"Write pilot request could not be confirmed.";
  if(error.status===401){writeState=null;clearWritePlan();$("sbWriteConnect").hidden=true;$("sbWriteDisconnect").hidden=true;$("sbWriteReview").hidden=true;}
 }}finally{if(writeJob===job){writeJob=null;setWriteBusy(false);}}
}
async function refreshSupabaseWrite(){return writeAction(async(job,current)=>{
 $("sbWriteStatus").textContent="Checking separate write access…";clearWritePlan();const d=await integrationRequest({action:"supabase_write_status"},job.controller.signal);if(!current())return;
 if(typeof d.configured!=="boolean"||typeof d.connected!=="boolean"||d.connected&&(!d.configured||typeof d.project?.ref!=="string"||! /^[a-z]{20}$/.test(d.project.ref)))throw Error("Invalid write pilot status.");
 writeState=d;renderWriteState();
});}
$("sbWriteTable").oninput=invalidateWriteForm;
$("sbWriteAdd").onclick=()=>{if(writeJob)return;invalidateWriteForm();newWriteColumn();};
$("sbWriteRefresh").onclick=refreshSupabaseWrite;
$("sbWriteConnect").onclick=()=>writeAction(async(job,current)=>{
 if(!writeState?.configured||writeState.connected)return;clearWritePlan();if(!save())throw Error("Save your workspace before connecting.");await flushWorkspace();
 const d=await integrationRequest({action:"supabase_write_authorize"},job.controller.signal);if(!current())return;const url=new URL(d.authorizeUrl);
 if(url.origin!=="https://api.supabase.com"||url.pathname!=="/v1/oauth/authorize"||url.username||url.password||url.hash||!url.searchParams.get("state")||url.searchParams.get("redirect_uri")!=="https://quantum-core-ai.vercel.app/api/github?provider=supabase-write")throw Error("Invalid write authorization destination.");location.href=url.href;
});
$("sbWriteDisconnect").onclick=()=>writeAction(async(job,current)=>{clearWritePlan();await integrationRequest({action:"supabase_write_disconnect"},job.controller.signal);if(!current())return;writeState={configured:true,connected:false};renderWriteState();$("sbWriteStatus").textContent="Separate write session disconnected. Revoke the provider grant in Supabase if you are finished.";});
$("sbWriteDraft").onclick=()=>writeAction(async(job,current)=>{
 invalidateWriteForm();const d=await integrationRequest({action:"supabase_write_draft",spec:writeSpec()},job.controller.signal);if(!current())return;
 if(d.draft!==true||typeof d.sql!=="string"||!d.sql||d.sql.length>8000)throw Error("Invalid SQL draft.");$("sbWritePreview").textContent=d.sql;$("sbWritePreview").hidden=false;$("sbWriteStatus").textContent="SQL draft only. No database was read or changed.";
});
$("sbWriteReview").onclick=()=>writeAction(async(job,current)=>{
 if(!writeState?.connected)return;invalidateWriteForm();const spec=writeSpec(),d=await integrationRequest({action:"supabase_write_review",spec},job.controller.signal);if(!current())return;
 if(typeof d.plan!=="string"||!d.plan||d.plan.length>3650||d.project?.ref!==writeState.project.ref||typeof d.project?.label!=="string"||d.table!=="public."+spec.table||typeof d.operationId!=="string"||! /^[a-f0-9]{32}$/.test(d.operationId)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=Date.now()||d.expiresAt>Date.now()+181000||d.confirmation!=="CREATE "+spec.table||typeof d.sql!=="string"||!d.sql||d.sql.length>8000)throw Error("Invalid or expired reviewed plan.");
 if(JSON.stringify(spec)!==JSON.stringify(writeSpec()))throw Error("Form changed during review. Review again.");
 d.reviewedSpec=JSON.stringify(spec);
 writePlan=d;$("sbWritePreview").textContent=d.sql;$("sbWritePreview").hidden=false;$("sbWriteTarget").textContent="Target: "+d.project.label.slice(0,90)+" ("+d.project.ref+") · "+d.table+". Exact new-table operation above. Type "+d.confirmation+" to confirm. Plan expires in up to three minutes.";$("sbWriteConfirmPanel").hidden=false;$("sbWriteStatus").textContent="Target and unused table name checked. Nothing has been created. Review the complete SQL before confirming.";
 writeExpiryTimer=setTimeout(()=>{if(writePlan===d&&!writeJob?.executing){clearWritePlan();$("sbWriteStatus").textContent="Reviewed plan expired. Review again before creating a table.";}},Math.max(0,d.expiresAt-Date.now()));
});
$("sbWriteConfirmation").oninput=()=>{$("sbWriteExecute").disabled=!writePlan||Date.now()>=writePlan.expiresAt||$("sbWriteConfirmation").value!==writePlan.confirmation||!!writeJob;};
$("sbWriteExecute").onclick=()=>writeAction(async(job,current)=>{
 const reviewed=writePlan,confirmation=$("sbWriteConfirmation").value;if(!reviewed||Date.now()>=reviewed.expiresAt||confirmation!==reviewed.confirmation)throw Error("Review and type the exact confirmation first.");
 if(reviewed.reviewedSpec!==JSON.stringify(writeSpec())||reviewed.sql!==$("sbWritePreview").textContent||reviewed.project.ref!==writeState?.project?.ref){
  invalidateWriteForm();$("sbWriteStatus").textContent="Review no longer matches the form. Review again.";return;
 }
 job.reviewed=reviewed;clearWritePlan();$("sbWritePreview").textContent=reviewed.sql;$("sbWritePreview").hidden=false;$("sbWriteStatus").textContent="Submitting the confirmed one-time table creation. Keep this dialog open until the verification returns.";
 const d=await integrationRequest({action:"supabase_write_execute",plan:reviewed.plan,confirmation},job.controller.signal);if(!current())return;
 displayWriteReceipt(reviewed,d);
},{executing:true});
$("sbWriteVerify").onclick=()=>writeAction(async(job,current)=>{
 const prior=pendingReceipt;
 if(!prior||prior.expiresAt<=Date.now()||prior.project.ref!==writeState?.project?.ref){offerReceiptCheck(null);throw Error("Review expired. Check your dashboard.");}
 $("sbWriteStatus").textContent="Rechecking the exact table and permissions. No write will be sent.";
 const d=await integrationRequest({action:"supabase_write_verify",plan:prior.plan},job.controller.signal);
 if(current()&&pendingReceipt===prior)displayWriteReceipt(prior,d);
});
function displayWriteReceipt(reviewed,d){
 if(d.operationId!==reviewed.operationId||d.project!==reviewed.project.ref||d.table!==reviewed.table||!["verified","unconfirmed"].includes(d.status))throw Error("Write result could not be verified.");
 $("sbWriteReceipt").hidden=false;$("sbWriteReceipt").textContent=(d.status==="verified"?"Creation verified with RLS and no client grants. Studio inserted no rows.":"Creation could not be confirmed. Do not retry blindly. Check the Supabase dashboard.")+"\nOperation: "+d.operationId+"\nProject: "+d.project+"\nTable: "+d.table;
 $("sbWriteStatus").textContent=d.status==="verified"?"Confirmed result. Verify in your provider dashboard if needed.":"Unconfirmed result. No automatic retry was attempted.";
 offerReceiptCheck(d.status==="unconfirmed"?reviewed:null);
}
newWriteColumn(true);

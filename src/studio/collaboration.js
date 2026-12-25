// Explicit, local-first shared snapshots. Only the authorized metadata list is
// polled while this dialog is open; files are fetched or published on request.
const COLLAB_POLL_MS=30000,COLLAB_POLL_MAX=20;
let collabSession=null;
const collabId=cloudUUID;
const collabRoles=['owner','editor','viewer'];
function collabStatus(message){$("collabStatus").textContent=message;}
function collabLink(target){const l=target?.collaboration;return l&&collabId(l.account)&&collabId(l.id)&&collabId(l.revision)?l:null;}
const collabUnsafeLabel=text=>/[\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(text);
const collabExtraCredential=text=>/\b(?:sba_|sntrys_|sntryu_|figd_|vcp_|vercel_)[A-Za-z0-9_-]{16,}\b|token\s*["']?\s*[:=]\s*["']?[^\s"'{},;]{8,}/i.test(text);
function collabSnapshot(target,sharedName=target.name){
 if(collabUnsafeLabel(sharedName)||collabExtraCredential(sharedName))throw Error("Rename this project before sharing.");
 const snapshot=cloudProjectSnapshot({...target,name:sharedName},false),files=snapshot.payload.files,excluded=[...snapshot.excluded];
 for(const [path,value] of Object.entries(files))if(collabUnsafeLabel(path)||/(^|\/)\.git(?:$|\/)/i.test(path)||collabExtraCredential(path)||collabExtraCredential(value)){excluded.push(path);delete files[path];}
 if(!Object.keys(files).length)throw Error("No eligible files to share.");
 return {name:snapshot.name,files,excluded,bytes:new TextEncoder().encode(JSON.stringify({name:snapshot.name,files})).length};
}
function collabRow(row){
 return !!row&&collabId(row.id)&&collabId(row.owner)&&collabId(row.revision)&&typeof row.name==="string"&&row.name.length<=60&&collabRoles.includes(row.role)&&["active","pending"].includes(row.state)&&typeof row.updatedAt==="string"&&Number.isFinite(Date.parse(row.updatedAt));
}
function collabSelected(s){return s?.rows.find(row=>row.id===s.selected)||null;}
function collabCurrent(s){return collabSession===s&&!s.invalid&&$("collabDialog").open&&s.target===project&&!activeJob&&!githubBusy;}
function collabRequireCurrent(s){if(!collabCurrent(s))throw Error("Collaboration session changed. Reopen the dialog.");requireWritableWorkspace();}
async function collabAuth(s){
 collabRequireCurrent(s);
 const session=(await cloudAwait(window.quantumStudioSupabase?.auth?.getSession()))?.data?.session;
 if(!session||!collabId(session.user?.id)||!session.access_token||session.user.is_anonymous===true)throw Error("Sign in to Quantum Core AI with a verified account to collaborate.");
 if(s.account&&s.account!==session.user.id){collabInvalidate(s);throw Error("Account changed. Reopen collaboration.");}
 return session;
}
async function collabRequest(s,body){
 const session=await collabAuth(s);
 const controller=new AbortController();s.controller=controller;
 const timer=setTimeout(()=>controller.abort(),18000);
 try{
  const response=await fetch("/api/github",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify(body),signal:controller.signal});
  const data=await response.json().catch(()=>({}));
  const after=await collabAuth(s);
  if(after.user.id!==session.user.id){collabInvalidate(s);throw Error("Account changed. Reopen collaboration.");}
  if(!response.ok){const e=Error(typeof data.error==="string"?data.error.slice(0,240):"Collaboration request failed. Refresh before retrying.");e.status=response.status;throw e;}
  return data;
 }catch(e){if(e.name==="AbortError")throw Error("Collaboration request interrupted. Refresh before retrying; local files stay saved.");throw e;}
 finally{clearTimeout(timer);if(s.controller===controller)s.controller=null;}
}
function collabInvalidate(s){
 s.invalid=true;s.controller?.abort();clearInterval(s.poll);s.rows=[];s.listReady=false;s.account=null;s.selected=null;s.prepared=null;s.members=null;
 $("collabAccount").textContent="";$("collabList").replaceChildren();$("collabMembers").replaceChildren();
 collabResetReview(s);collabRender(s);collabStatus("Account or workspace changed. Close and reopen collaboration.");
}
function collabResetReview(s){
 if(s)s.prepared=null;
 $("collabReview").hidden=true;$("collabPreviewFiles").textContent="";$("collabExcluded").textContent="";$("collabFileSelect").replaceChildren();$("collabFileContent").textContent="";
}
function collabButton(label,action,disabled=false){
 const b=document.createElement("button");b.className="btn";b.type="button";b.textContent=label;b.disabled=disabled;b.onclick=action;return b;
}
function collabRender(s){
 const ready=collabCurrent(s)&&!!s.account&&s.listReady&&!s.busy,link=collabLink(s.target),remote=link&&s.rows.find(r=>r.id===link.id&&r.state==="active");
 $("collabAccount").textContent=s.account||"Sign-in required";
 $("collabProject").textContent=s.target?.name||"";
 $("collabRefresh").disabled=!!s.busy||!!s.invalid;
 $("collabCopyId").disabled=!ready;
 $("collabClose").disabled=!!s.busy&&!s.invalid;
 $("collabPrepare").disabled=!ready||!!s.target.teamCollaboration||!!link&&(link.account!==s.account||!remote||!["owner","editor"].includes(remote.role)||remote.revision!==link.revision)||!!s.target?.collaboration&&!link;
 $("collabPublish").disabled=!ready||!!s.target.teamCollaboration||!s.prepared||!s.prepared.id||!!link&&(link.account!==s.account||!remote||!["owner","editor"].includes(remote.role)||remote.revision!==link.revision);
 $("collabPublish").textContent=link?"Publish reviewed revision":"Create private shared project";
 $("collabLocalState").textContent=s.target.teamCollaboration?"This is a team-linked local copy. Use Team workspaces to publish changes.":!s.account?"Local files remain yours; sign in to share selected files.":s.target?.collaboration&&!link?"This local sharing reference is invalid. Keep this project local.":!link?"This local project is not linked to a shared revision.":link.account!==s.account?"Linked to another account. Local content remains accessible only in this browser profile; shared updates require that account.":!remote?"Shared access is unavailable. Local files were kept.":remote.revision!==link.revision?"A newer shared revision exists. Open the latest as a separate copy and merge your local draft manually.":remote.role==="viewer"?"Viewer access: you can open a local copy but cannot publish changes to this shared project.":"Linked to the latest shared revision. Shared changes publish only after review.";
 const list=$("collabList");list.replaceChildren();
 if(!s.account||s.invalid)list.textContent="Sign in to view invitations and shared projects.";
 else if(!s.listReady)list.textContent="Shared list unavailable. Refresh to continue.";
 else if(!s.rows.length)list.textContent="No shared projects or invitations yet.";
 for(const row of s.rows){
  const box=document.createElement("div");box.className="cloud-row";
  const title=document.createElement("strong");title.textContent=row.name;
  const detail=document.createElement("p");detail.textContent=(row.state==="pending"?"Invitation · ":"")+row.role+" · "+(row.owner===s.account?"Owned by you":"Owner ID: "+row.owner)+" · "+new Date(row.updatedAt).toLocaleString();
  box.append(title,detail);
  if(row.state==="pending"){
   box.append(collabButton("Accept invitation",()=>collabAction(async s=>{
    if(!confirm("Accept "+row.role+" access to "+row.name+" from account "+row.owner+"? No files are downloaded until you open a copy."))return;
    await collabRequest(s,{action:"collab_accept",projectId:row.id});await collabRefresh(s);collabStatus("Invitation accepted. Open a local copy to start working.");
   }),!ready),collabButton("Decline invitation",()=>collabAction(async s=>{
    if(!confirm("Decline this invitation? Your local files stay unchanged."))return;
    await collabRequest(s,{action:"collab_decline",projectId:row.id});await collabRefresh(s);collabStatus("Invitation declined.");
   }),!ready));
  }else{
   box.append(collabButton("Open latest as local copy",()=>collabAction(s=>collabOpenCopy(s,row)),!ready));
   if(collabLink(s.target)?.id===row.id&&collabLink(s.target)?.account===s.account)
    box.append(collabButton("Compare with local files",()=>collabAction(s=>compareShared(s,row,false)),!ready));
   if(row.role==="owner")box.append(collabButton(row.id===s.selected?"Managing members":"Manage members",()=>collabAction(async s=>{
    s.selected=row.id;s.members=null;await collabReadMembers(s);
   }),!ready));
   else box.append(collabButton("Leave shared project",()=>collabAction(async s=>{
    if(!confirm("Leave this shared project? Shared access ends; downloaded local copies stay in your browser."))return;
    await collabRequest(s,{action:"collab_leave",projectId:row.id});await collabRefresh(s);collabStatus("Left shared project. Local copies remain.");
   }),!ready));
  }
  list.append(box);
 }
 const selected=collabSelected(s),owner=selected?.role==="owner"&&selected.state==="active";
 $("collabMemberPanel").hidden=!owner;
 $("collabMemberHeading").textContent=owner?"Members of "+selected.name:"";
 $("collabInvite").disabled=!ready||!owner||!s.members||s.members.length>=8;
 $("collabRevokeAll").disabled=!ready||!owner||!s.members?.length;
 $("collabMemberId").disabled=!ready||!owner;$("collabMemberRole").disabled=!ready||!owner;
 const members=$("collabMembers");members.replaceChildren();
 if(owner){
  if(!s.members)members.textContent="Refresh this member list.";
  else if(!s.members.length)members.textContent="No invitations or collaborators yet.";
  else for(const m of s.members){
   const box=document.createElement("div");box.className="cloud-row";
   const title=document.createElement("strong");title.textContent=m.id;
   const line=document.createElement("p");line.textContent=m.role+" · "+m.state;
   box.append(title,line,collabButton("Revoke "+m.id.slice(0,8),()=>collabAction(async s=>{
    if(!confirm("Revoke access for account "+m.id+"? This stops future shared reads and writes but cannot erase copies already downloaded."))return;
    await collabRequest(s,{action:"collab_revoke",projectId:selected.id,memberId:m.id});await collabReadMembers(s);collabStatus("Access revoked. Existing local copies remain.");
   }),!ready));members.append(box);
  }
 }
}
async function collabReadMembers(s){
 const row=collabSelected(s);
 if(!row||row.role!=="owner"||row.state!=="active"){s.members=null;return;}
 const data=await collabRequest(s,{action:"collab_members",projectId:row.id});
 if(!Array.isArray(data.members)||data.members.length>8||data.members.some(m=>!collabId(m.id)||!["viewer","editor"].includes(m.role)||!["active","pending"].includes(m.state)))throw Error("Member list could not be verified.");
 s.members=data.members;
}
async function collabRefresh(s,{poll=false}={}){
 const data=await collabRequest(s,{action:"collab_list"});
 if(!collabId(data.accountId)||!Array.isArray(data.projects)||data.projects.length>100||data.projects.some(r=>!collabRow(r))||new Set(data.projects.map(r=>r.id)).size!==data.projects.length)throw Error("Shared project list could not be verified.");
 const session=await collabAuth(s);if(session.user.id!==data.accountId)throw Error("Account changed. Reopen collaboration.");
 if(data.projects.some(r=>(r.owner===data.accountId)!==(r.role==="owner")))throw Error("Invalid shared project ownership.");
 const previous=s.rows;s.account=data.accountId;s.rows=data.projects;s.listReady=true;
 if(s.selected&&!s.rows.some(r=>r.id===s.selected&&r.role==="owner"&&r.state==="active")){s.selected=null;s.members=null;}
 if(s.prepared&&s.prepared.id&&collabLink(s.target)){
  const link=collabLink(s.target),remote=s.rows.find(r=>r.id===link.id);
  if(!remote||remote.revision!==link.revision||!["owner","editor"].includes(remote.role)||remote.state!=="active")collabResetReview(s);
 }
 if(s.selected)await collabReadMembers(s);
 if(!poll)collabStatus("Private account sharing ready. Refresh or open a reviewed revision.");
 else if(JSON.stringify(previous)!==JSON.stringify(s.rows))collabStatus("Shared project list updated. Local files have not changed.");
}
async function collabAction(fn,{poll=false}={}){
 const s=collabSession;if(!s||s.busy||s.invalid)return;
 try{collabRequireCurrent(s);}catch(e){collabInvalidate(s);return;}
 s.busy=true;if(!poll)collabRender(s);
 try{await fn(s);}catch(e){
  if(collabCurrent(s)){
   // A timed-out write might have reached the server. Clear stale metadata and
   // require fresh account-bound list before any retry; never retry implicitly.
   if(e.status===401){collabInvalidate(s);return;}
   s.rows=[];s.listReady=false;s.selected=null;s.members=null;collabResetReview(s);
   collabStatus(e.message||"Collaboration request could not be confirmed. Refresh before retrying.");
  }
 }finally{if(collabSession===s){s.busy=false;collabRender(s);}}
}
async function collabPrepare(s){
 if(s.target.teamCollaboration)throw Error("Use Team workspaces to publish a team-linked copy.");
 if(!s.account||!s.listReady)throw Error("Refresh the shared project list first.");
 const link=collabLink(s.target),remote=link&&s.rows.find(r=>r.id===link.id&&r.state==="active");
 if(s.target.collaboration&&!link||link&&(link.account!==s.account||!remote||remote.revision!==link.revision||!["owner","editor"].includes(remote.role)))throw Error("This local revision cannot be published. Refresh and open the latest editable copy.");
 if(!save())throw Error("Could not save locally. Sharing was not started.");
 await flushWorkspace();await collabAuth(s);
 const snapshot=collabSnapshot(s.target,remote?.name||s.target.name);
 if(!s.prepared||link)s.prepared={id:link?.id||crypto.randomUUID(),snapshot};else s.prepared.snapshot=snapshot;
 $("collabPreviewTitle").textContent=snapshot.name+" · "+Object.keys(snapshot.files).length+" files · "+Math.ceil(snapshot.bytes/1000)+" KB";
 $("collabPreviewFiles").textContent=Object.keys(snapshot.files).join("\n");
 $("collabExcluded").textContent=snapshot.excluded.length?"Excluded from sharing: "+snapshot.excluded.join(", "):"No files matched the credential filters.";
 $("collabFileSelect").replaceChildren(...Object.keys(snapshot.files).map(path=>new Option(path,path)));
 $("collabFileContent").textContent=snapshot.files[$("collabFileSelect").value]||"";
 $("collabReview").hidden=false;collabStatus("Review these exact files and inspect contents before publishing.");
}
async function collabPublish(s){
 if(s.target.teamCollaboration)throw Error("Use Team workspaces to publish a team-linked copy.");
 const preview=s.prepared,link=collabLink(s.target);
 if(!preview||!s.account||!s.listReady)throw Error("Review the files before publishing.");
 const remote=link&&s.rows.find(row=>row.id===link.id&&row.state==="active");
 if(s.target.collaboration&&!link||link&&(link.account!==s.account||!remote||remote.revision!==link.revision||!["owner","editor"].includes(remote.role)))throw Error("Shared revision changed or access is unavailable. Open a latest copy.");
 if(!confirm(link?"Replace the current shared files with this reviewed snapshot as the next revision? Collaborators can read it. Local files and history stay unchanged.":"Store this reviewed project privately in your account? No other account can read it until you invite them."))return;
 if(!save())throw Error("Could not save locally.");
 await flushWorkspace();await collabAuth(s);
 if(JSON.stringify(collabSnapshot(s.target,remote?.name||s.target.name))!==JSON.stringify(preview.snapshot))throw Error("Local project changed. Review the upload again.");
 const body={action:link?"collab_publish":"collab_create",projectId:preview.id,name:preview.snapshot.name,files:preview.snapshot.files};
 if(link)body.revision=link.revision;
 collabResetReview(s);
 const data=await collabRequest(s,body);
 if(!collabRow(data.project)||data.project.id!==preview.id||data.project.state!=="active"||!["owner","editor"].includes(data.project.role)||!link&&data.project.role!=="owner")throw Error("Shared write could not be confirmed. Refresh before retrying.");
 const collaboration={account:s.account,id:data.project.id,revision:data.project.revision};
 try{
  collabRequireCurrent(s);persistProjects(projects.map(p=>p===s.target?{...p,collaboration}:p));s.target.collaboration=collaboration;await flushWorkspace();
 }catch(e){throw Error("Shared revision saved, but local link could not be saved. Refresh and open it as a separate local copy.");}
 await collabRefresh(s);collabStatus(link?"Shared revision published. Local files and history stay unchanged.":"Private shared project created. Invite a selected account from Manage members.");
}
async function collabOpenCopy(s,row){
 if(!confirm("Open "+row.name+" at this shared revision as a separate local project? Existing local drafts and GitHub stay unchanged."))return;
 const data=await collabRequest(s,{action:"collab_read",projectId:row.id,revision:row.revision});
 if(!collabRow(data.project)||data.project.id!==row.id||data.project.revision!==row.revision||data.project.state!=="active")throw Error("Shared revision could not be verified.");
 const local=cloudValidatePayload({name:data.project.name,payload:{files:data.files,buildMemory:[]}});
 if(collabUnsafeLabel(local.name)||collabExtraCredential(local.name)||Object.entries(local.files).some(([path,value])=>collabUnsafeLabel(path)||/(^|\/)\.git(?:$|\/)/i.test(path)||collabExtraCredential(path)||collabExtraCredential(value)))throw Error("Shared snapshot contains protected data. Local files were not changed.");
 await collabAuth(s);
 let suffix=" (Shared copy)",n=2,copyName;
 do{copyName=name(local.name.slice(0,60-suffix.length)+suffix);suffix=" (Shared copy "+(n++)+")";}while(projects.some(p=>p.name.toLowerCase()===copyName.toLowerCase()));
 const created={id:"p"+crypto.randomUUID(),name:copyName,files:{...local.files},updated:Date.now(),collaboration:{account:s.account,id:row.id,revision:row.revision}};
 const next=[...projects,created];persistProjects(next);projects=next;render();await flushWorkspace();
 collabStatus("Local copy saved: "+copyName+". Select it from your projects. Original files stay unchanged.");
}
async function openCollaboration(){
 if(!project||activeJob||githubBusy||collabSession)return;
 const target=project;if(!save())return;
 try{
  await flushWorkspace();if(project!==target||activeJob||githubBusy||collabSession)return;
  const s={target,account:null,rows:[],listReady:false,members:null,selected:null,prepared:null,busy:false,invalid:false,polls:0,controller:null,poll:null};
  collabSession=s;collabResetReview(s);$("collabMemberId").value="";$("collabMemberRole").value="viewer";
  $("collabDialog").showModal();collabRender(s);
  await collabAction(s=>collabRefresh(s));
  if(!collabCurrent(s))return;
  s.poll=setInterval(()=>{if(!collabCurrent(s)||s.polls>=COLLAB_POLL_MAX){clearInterval(s.poll);return;}if(document.hidden||s.busy||!s.account)return;s.polls++;void collabAction(s=>collabRefresh(s,{poll:true}),{poll:true});},COLLAB_POLL_MS);
 }catch(e){toast("Collaboration unavailable. Your files stay local.");if(collabSession){clearInterval(collabSession.poll);collabSession=null;}}
}
$("collabOpen").onclick=openCollaboration;
$("collabClose").onclick=()=>{if(!collabSession?.busy||collabSession.invalid)$("collabDialog").close();};
$("collabDialog").addEventListener("cancel",e=>{if(collabSession?.busy&&!collabSession.invalid)e.preventDefault();});
$("collabDialog").addEventListener("close",()=>{const s=collabSession;if(s){s.controller?.abort();clearInterval(s.poll);collabResetReview(s);}collabSession=null;$("collabAccount").textContent="";$("collabList").replaceChildren();$("collabMembers").replaceChildren();$("collabMemberId").value="";});
$("collabRefresh").onclick=()=>collabAction(s=>collabRefresh(s));
$("collabCopyId").onclick=async()=>{const s=collabSession;if(!s||!collabCurrent(s)||!s.account||s.busy)return;try{await navigator.clipboard.writeText(s.account);if(collabCurrent(s))collabStatus("Account ID copied. Share it directly only with a trusted project owner.");}catch{if(collabCurrent(s))collabStatus("Select the displayed account ID and copy it manually.");}};
$("collabPrepare").onclick=()=>collabAction(collabPrepare);
$("collabPublish").onclick=()=>collabAction(collabPublish);
$("collabFileSelect").onchange=()=>{$("collabFileContent").textContent=collabSession?.prepared?.snapshot.files[$("collabFileSelect").value]||"";};
$("collabInvite").onclick=()=>collabAction(async s=>{
 const row=collabSelected(s),memberId=$("collabMemberId").value.trim().toLowerCase(),role=$("collabMemberRole").value;
 if(!row||row.role!=="owner"||!collabId(memberId)||memberId===s.account||!["viewer","editor"].includes(role))throw Error("Enter the collaborator's exact account ID and select viewer or editor.");
 if(!confirm("Invite account "+memberId+" as "+role+"? Verify this ID directly with the intended collaborator. They must accept before reading files."))return;
 await collabRequest(s,{action:"collab_invite",projectId:row.id,memberId,role});$("collabMemberId").value="";await collabReadMembers(s);collabStatus("Invitation added. The selected account must accept it in Quantum Studio.");
});
$("collabRevokeAll").onclick=()=>collabAction(async s=>{
 const row=collabSelected(s);if(!row||row.role!=="owner")return;
 if(!confirm("Revoke every invitation and collaborator for "+row.name+"? Shared access ends; existing local copies cannot be erased."))return;
 await collabRequest(s,{action:"collab_revoke_all",projectId:row.id});await collabReadMembers(s);collabStatus("All collaborator access revoked. Your private shared project and local files remain.");
});
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{
 const s=collabSession;if(s?.account&&event!=="INITIAL_SESSION"&&(event==="SIGNED_OUT"||session?.user?.id!==s.account))collabInvalidate(s);
});

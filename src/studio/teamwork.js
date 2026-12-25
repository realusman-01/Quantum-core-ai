// Account-bound team workspace UI. Teams link explicitly reviewed shared
// snapshots; local copies and revisions stay independent until explicit publish.
let teamSession=null;
const teamId=cloudUUID;
function teamLink(target){const x=target?.teamCollaboration;return x&&teamId(x.account)&&teamId(x.team)&&teamId(x.id)&&teamId(x.revision)?x:null;}
const teamNameValid=v=>typeof v==="string"&&v.trim()&&v.length<=60&&!collabUnsafeLabel(v)&&!collabExtraCredential(v)&&!cloudCredentialText(v)&&!/[\x00-\x1f\\/:*?"<>|]/.test(v);
const teamRow=r=>r&&teamId(r.id)&&teamId(r.owner)&&teamNameValid(r.name)&&collabRoles.includes(r.role)&&["active","pending"].includes(r.state)&&typeof r.updatedAt==="string"&&Number.isFinite(Date.parse(r.updatedAt));
const teamProjectRow=(r,id)=>r&&teamId(r.id)&&r.team===id&&teamId(r.owner)&&teamId(r.revision)&&teamNameValid(r.name)&&collabRoles.includes(r.role)&&typeof r.updatedAt==="string"&&Number.isFinite(Date.parse(r.updatedAt));
function teamStatus(message){$("teamStatus").textContent=message;}
const teamSelected=s=>s?.teams.find(t=>t.id===s.selected&&t.state==="active")||null;
function teamCurrent(s){return teamSession===s&&!s.invalid&&$("teamDialog").open&&project===s.target&&!activeJob&&!githubBusy;}
function teamRequire(s){if(!teamCurrent(s))throw Error("Team workspace changed. Reopen the dialog.");requireWritableWorkspace();}
async function teamAuth(s){
 teamRequire(s);
 const session=(await cloudAwait(window.quantumStudioSupabase?.auth?.getSession()))?.data?.session;
 if(!session||!teamId(session.user?.id)||!session.access_token||session.user.is_anonymous===true)throw Error("Sign in to Quantum Core AI with a verified account.");
 if(s.account&&s.account!==session.user.id){teamInvalidate(s);throw Error("Account changed. Reopen Team workspaces.");}
 return session;
}
async function teamRequest(s,body){
 const session=await teamAuth(s),controller=new AbortController();s.controller=controller;
 const timer=setTimeout(()=>controller.abort(),18000);
 try{
  const response=await fetch("/api/github",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify(body),signal:controller.signal});
  const data=await response.json().catch(()=>({}));
  const after=await teamAuth(s);if(after.user.id!==session.user.id){teamInvalidate(s);throw Error("Account changed. Reopen team workspace.");}
  if(!response.ok){const e=Error(typeof data.error==="string"?data.error.slice(0,240):"Team request could not be confirmed. Refresh before retrying.");e.status=response.status;throw e;}
  return data;
 }catch(e){if(e.name==="AbortError")throw Error("Team request interrupted. Refresh before retrying. Your local files stay saved.");throw e;}
 finally{clearTimeout(timer);if(s.controller===controller)s.controller=null;}
}
function teamReviewReset(s){
 if(s)s.prepared=null;
 $("teamReview").hidden=true;$("teamPreviewFiles").textContent="";$("teamExcluded").textContent="";$("teamFileSelect").replaceChildren();$("teamFileContent").textContent="";
}
function teamClearSelection(s){s.selected=null;s.projects=[];s.members=null;s.owned=[];teamReviewReset(s);}
function teamInvalidate(s){
 s.invalid=true;s.controller?.abort();s.account=null;s.teams=[];s.listReady=false;teamClearSelection(s);teamRender(s);teamStatus("Account or workspace changed. Close and reopen Team workspaces.");
}
const teamButton=collabButton;
function teamRender(s){
 const ready=teamCurrent(s)&&!!s.account&&s.listReady&&!s.busy,t=teamSelected(s),owned=t?.role==="owner",link=teamLink(s.target),remote=link&&t?.id===link.team&&s.projects.find(p=>p.id===link.id);
 $("teamAccount").textContent=s.account||"Sign-in required";
 $("teamCopyId").disabled=!ready;$("teamRefresh").disabled=!!s.busy||s.invalid;$("teamClose").disabled=!!s.busy&&!s.invalid;
 $("teamName").disabled=!ready;$("teamCreate").disabled=!ready||s.teams.filter(t=>t.role==="owner").length>=3;
 $("teamList").replaceChildren();
 if(!s.account||s.invalid)$("teamList").textContent="Sign in to view team workspaces.";
 else if(!s.listReady)$("teamList").textContent="Team list unavailable. Refresh to continue.";
 else if(!s.teams.length)$("teamList").textContent="No team workspaces or invitations.";
 for(const row of s.teams){
  const box=document.createElement("div");box.className="cloud-row";
  const title=document.createElement("strong");title.textContent=row.name;
  const detail=document.createElement("p");detail.textContent=(row.state==="pending"?"Invitation · ":"")+row.role+" · "+(row.owner===s.account?"Owned by you":"Owner ID: "+row.owner);
  box.append(title,detail);
  if(row.state==="pending"){
   box.append(teamButton("Accept team invitation",()=>teamAction(async s=>{
    if(!confirm("Accept "+row.role+" access to team "+row.name+" from "+row.owner+"? You will gain access to the team's linked shared projects, not automatically download files."))return;
    await teamRequest(s,{action:"team_accept",teamId:row.id});s.selected=row.id;await teamRefresh(s);teamStatus("Team invitation accepted. Open a linked project as a local copy.");
   }),!ready),teamButton("Decline team invitation",()=>teamAction(async s=>{
    if(!confirm("Decline this team invitation? Local files remain unchanged."))return;
    await teamRequest(s,{action:"team_decline",teamId:row.id});await teamRefresh(s);teamStatus("Team invitation declined.");
   }),!ready));
  }else{
   box.append(teamButton(row.id===s.selected?"Refresh selected workspace":"Open team workspace",()=>teamAction(async s=>{
    s.selected=row.id;teamReviewReset(s);await teamLoad(s);teamStatus("Team workspace selected.");
   }),!ready));
   if(row.role!=="owner")box.append(teamButton("Leave team workspace",()=>teamAction(async s=>{
    if(!confirm("Leave this team? Future team access ends. Downloaded local copies and any independent direct share access remain."))return;
    await teamRequest(s,{action:"team_leave",teamId:row.id});if(s.selected===row.id)teamClearSelection(s);await teamRefresh(s);teamStatus("Left team workspace. Local files remain unchanged.");
   }),!ready));
  }
  $("teamList").append(box);
 }
 $("teamSelectedPanel").hidden=!t;$("teamSelectedName").textContent=t?.name||"";
 $("teamProjects").replaceChildren();
 if(t&&!s.projects.length)$("teamProjects").textContent="No shared projects linked to this team.";
 for(const row of s.projects){
  const card=document.createElement("div");card.className="cloud-row";
  const title=document.createElement("strong");title.textContent=row.name;
  const stamp=document.createElement("p");stamp.textContent=row.role+" access · "+new Date(row.updatedAt).toLocaleString();
  card.append(title,stamp,teamButton("Open team revision as local copy",()=>teamAction(s=>teamOpenCopy(s,row)),!ready));
  if(teamLink(s.target)?.id===row.id&&teamLink(s.target)?.team===t.id&&teamLink(s.target)?.account===s.account)
   card.append(teamButton("Compare with local files",()=>teamAction(s=>compareShared(s,row,true)),!ready));
  if(owned)card.append(teamButton("Unlink "+row.name,()=>teamAction(async s=>{
   if(!confirm("Unlink "+row.name+" from this team? Team access ends. The original private share, independent direct grants and all local copies remain."))return;
   await teamRequest(s,{action:"team_unlink",teamId:t.id,projectId:row.id});await teamLoad(s);teamStatus("Project unlinked from the team. Original share and local copies remain.");
  }),!ready));
  $("teamProjects").append(card);
 }
 $("teamOwnerPanel").hidden=!owned;
 const choices=s.owned.filter(r=>!s.projects.some(p=>p.id===r.id)),previous=$("teamLinkSelect").value;
 $("teamLinkSelect").replaceChildren(new Option("Select an owned shared project",""),...choices.map(r=>new Option(r.name+" · "+r.revision.slice(0,8),r.id)));if(choices.some(r=>r.id===previous))$("teamLinkSelect").value=previous;
 $("teamLinkSelect").disabled=!ready||!owned||!choices.length;$("teamLinkProject").disabled=!ready||!owned||!$("teamLinkSelect").value||s.projects.length>=5;
 $("teamMemberId").disabled=!ready||!owned;$("teamRole").disabled=!ready||!owned;$("teamInvite").disabled=!ready||!owned||!s.members||s.members.length>=8;
 $("teamRevokeAll").disabled=!ready||!owned||!s.members?.length;
 $("teamRename").disabled=!ready||!owned;$("teamRenameName").disabled=!ready||!owned;
 $("teamMembers").replaceChildren();
 if(owned){
  if(!s.members)$("teamMembers").textContent="Refresh the selected workspace.";
  else if(!s.members.length)$("teamMembers").textContent="No members or invitations.";
  else for(const m of s.members){
   const box=document.createElement("div");box.className="cloud-row";
   const title=document.createElement("strong");title.textContent=m.id;const role=document.createElement("p");role.textContent=m.role+" · "+m.state;
   box.append(title,role,teamButton("Revoke "+m.id.slice(0,8),()=>teamAction(async s=>{
    if(!confirm("Revoke team access for account "+m.id+"? All inherited team access ends. Independent direct access and downloaded copies are unaffected."))return;
    await teamRequest(s,{action:"team_revoke",teamId:t.id,memberId:m.id});await teamLoad(s);teamStatus("Team access revoked. Existing copies remain.");
   }),!ready));$("teamMembers").append(box);
  }
 }
 $("teamLocalProject").textContent=s.target?.name||"";
 const publishable=!!t&&!!link&&link.account===s.account&&link.team===t.id&&!!remote&&["owner","editor"].includes(remote.role)&&remote.revision===link.revision;
 $("teamLocalState").textContent=!link?"Open a linked team revision as a separate local copy before publishing.":link.account!==s.account?"This local copy belongs to a different signed-in account.":!remote?"Select its team and refresh access.":remote.role==="viewer"?"Viewer access: local copy only, no team publishing.":remote.revision!==link.revision?"New shared revision available. Keep this draft and open the latest copy separately.": "Linked to this exact team revision. Review your files before publishing.";
 $("teamPrepare").disabled=!ready||!publishable;$("teamPublish").disabled=!ready||!publishable||!s.prepared;
}
async function teamLoad(s){
 const t=teamSelected(s);if(!t){teamClearSelection(s);return;}
 s.projects=[];s.members=null;s.owned=[];teamReviewReset(s);
 const data=await teamRequest(s,{action:"team_projects",teamId:t.id});
 if(!Array.isArray(data.projects)||data.projects.length>5||data.projects.some(r=>!teamProjectRow(r,t.id)||r.role!==t.role||r.owner!==t.owner)||new Set(data.projects.map(r=>r.id)).size!==data.projects.length)throw Error("Team project list could not be verified.");
 s.projects=data.projects;
 if(t.role==="owner"){
  const members=await teamRequest(s,{action:"team_members",teamId:t.id});
  if(!Array.isArray(members.members)||members.members.length>8||members.members.some(m=>!teamId(m.id)||!["editor","viewer"].includes(m.role)||!["active","pending"].includes(m.state)))throw Error("Team member list could not be verified.");
  s.members=members.members;
  const owned=await teamRequest(s,{action:"collab_list"});
  if(owned.accountId!==s.account||!Array.isArray(owned.projects)||owned.projects.length>100||owned.projects.some(r=>!collabRow(r)))throw Error("Owned share list could not be verified.");
  s.owned=owned.projects.filter(r=>r.role==="owner"&&r.state==="active"&&r.owner===s.account);
 }
}
async function teamRefresh(s){
 const data=await teamRequest(s,{action:"team_list"});
 if(!teamId(data.accountId)||!Array.isArray(data.teams)||data.teams.length>23||data.teams.some(r=>!teamRow(r))||new Set(data.teams.map(r=>r.id)).size!==data.teams.length)throw Error("Team list could not be verified.");
 const session=await teamAuth(s);if(session.user.id!==data.accountId||data.teams.some(r=>(r.role==="owner")!==(r.owner===data.accountId)))throw Error("Team account changed.");
 s.account=data.accountId;s.teams=data.teams;s.listReady=true;
 if(!teamSelected(s)){const link=teamLink(s.target);s.selected=link?.account===s.account&&s.teams.some(r=>r.id===link.team&&r.state==="active")?link.team:null;}
 await teamLoad(s);teamStatus("Team workspaces ready. Select a workspace or create a private team.");
}
async function teamAction(fn){
 const s=teamSession;if(!s||s.busy||s.invalid)return;
 try{teamRequire(s);}catch(e){teamInvalidate(s);return;}
 s.busy=true;teamRender(s);
 try{await fn(s);}catch(e){
  if(teamCurrent(s)){if(e.status===401){teamInvalidate(s);return;}s.listReady=false;s.teams=[];teamClearSelection(s);teamStatus(e.message||"Team request could not be confirmed. Refresh before retrying.");}
 }finally{if(teamSession===s){s.busy=false;teamRender(s);}}
}
async function teamOpenCopy(s,row){
 const t=teamSelected(s);if(!t||!confirm("Open "+row.name+" from "+t.name+" as a separate local project? Your existing drafts and GitHub stay unchanged."))return;
 const data=await teamRequest(s,{action:"team_read",teamId:t.id,projectId:row.id,revision:row.revision});
 if(!teamProjectRow(data.project,t.id)||data.project.id!==row.id||data.project.revision!==row.revision||data.project.owner!==t.owner||data.project.role!==t.role)throw Error("Team revision could not be verified.");
 const local=cloudValidatePayload({name:data.project.name,payload:{files:data.files,buildMemory:[]}});
 if(collabUnsafeLabel(local.name)||collabExtraCredential(local.name)||Object.entries(local.files).some(([f,v])=>collabUnsafeLabel(f)||/(^|\/)\.git(?:$|\/)/i.test(f)||collabExtraCredential(f)||collabExtraCredential(v)))throw Error("Team snapshot contains protected data. Local files were not changed.");
 await teamAuth(s);
 let suffix=" (Team copy)",n=2,copyName;do{copyName=name(local.name.slice(0,60-suffix.length)+suffix);suffix=" (Team copy "+(n++)+")";}while(projects.some(p=>p.name.toLowerCase()===copyName.toLowerCase()));
 const created={id:"p"+crypto.randomUUID(),name:copyName,files:{...local.files},updated:Date.now(),teamCollaboration:{account:s.account,team:t.id,id:row.id,revision:row.revision}};
 const next=[...projects,created];persistProjects(next);projects=next;render();await flushWorkspace();teamStatus("Local team copy saved: "+copyName+". Select it from your projects. Original files stay unchanged.");
}
function teamPublishTarget(s){
 const t=teamSelected(s),link=teamLink(s.target),row=t&&link?.team===t.id&&s.projects.find(p=>p.id===link.id);
 if(!s.listReady||!t||!link||link.account!==s.account||!row||!["owner","editor"].includes(row.role)||row.revision!==link.revision)throw Error("This local team revision cannot be published. Refresh and open the latest editable copy.");
 return {t,link,row};
}
async function teamPrepare(s){
 const {row}=teamPublishTarget(s);if(!save())throw Error("Could not save locally.");await flushWorkspace();await teamAuth(s);
 const snapshot=collabSnapshot(s.target,row.name);s.prepared=snapshot;
 $("teamPreviewFiles").textContent=Object.keys(snapshot.files).join("\n");$("teamExcluded").textContent=snapshot.excluded.length?"Excluded: "+snapshot.excluded.join(", "):"No files matched credential filters.";
 $("teamFileSelect").replaceChildren(...Object.keys(snapshot.files).map(f=>new Option(f,f)));$("teamFileContent").textContent=snapshot.files[$("teamFileSelect").value]||"";
 $("teamReviewTitle").textContent=row.name+" · "+Object.keys(snapshot.files).length+" files · "+Math.ceil(snapshot.bytes/1000)+" KB";
 $("teamReview").hidden=false;teamStatus("Review all selected files. A new team revision replaces the shared snapshot only if its revision still matches.");
}
async function teamPublish(s){
 const preview=s.prepared,{t,link,row}=teamPublishTarget(s);if(!preview)throw Error("Review files before publishing.");
 if(!confirm("Publish these reviewed files as the next revision for "+t.name+"? Direct authorized collaborators on this shared project will also receive the new revision. Local drafts remain unchanged."))return;
 if(!save())throw Error("Could not save locally.");await flushWorkspace();await teamAuth(s);
 if(JSON.stringify(collabSnapshot(s.target,row.name))!==JSON.stringify(preview))throw Error("Local draft changed. Review files again.");
 teamReviewReset(s);
 const data=await teamRequest(s,{action:"team_publish",teamId:t.id,projectId:row.id,revision:link.revision,name:preview.name,files:preview.files});
 if(!teamProjectRow(data.project,t.id)||data.project.id!==row.id||data.project.owner!==t.owner||data.project.role!==t.role||data.project.revision===link.revision)throw Error("Team publish could not be confirmed. Refresh before retrying.");
 const teamCollaboration={account:s.account,team:t.id,id:row.id,revision:data.project.revision};
 try{teamRequire(s);persistProjects(projects.map(p=>p===s.target?{...p,teamCollaboration}:p));s.target.teamCollaboration=teamCollaboration;await flushWorkspace();}
 catch{throw Error("Team revision saved remotely, but local link could not be saved. Refresh and open the latest as a separate copy.");}
 await teamLoad(s);teamStatus("Team revision published. Local files and history stay unchanged.");
}
async function openTeamWorkspace(){
 if(!project||activeJob||githubBusy||teamSession)return;const target=project;if(!save())return;
 try{await flushWorkspace();if(project!==target||activeJob||githubBusy||teamSession)return;
  const s={target,account:null,teams:[],selected:null,projects:[],members:null,owned:[],listReady:false,prepared:null,busy:false,invalid:false,controller:null};
  teamSession=s;teamReviewReset(s);$("teamName").value="";$("teamMemberId").value="";$("teamRole").value="viewer";$("teamRenameName").value="";
  $("teamDialog").showModal();teamRender(s);await teamAction(teamRefresh);
 }catch{toast("Team workspace unavailable. Your files stay local.");teamSession=null;}
}
$("teamOpen").onclick=openTeamWorkspace;
$("teamClose").onclick=()=>{if(!teamSession?.busy||teamSession.invalid)$("teamDialog").close();};
$("teamDialog").addEventListener("cancel",e=>{if(teamSession?.busy&&!teamSession.invalid)e.preventDefault();});
$("teamDialog").addEventListener("close",()=>{const s=teamSession;if(s){s.controller?.abort();teamReviewReset(s);}teamSession=null;$("teamAccount").textContent="";$("teamList").replaceChildren();$("teamProjects").replaceChildren();$("teamMembers").replaceChildren();$("teamLinkSelect").replaceChildren();$("teamMemberId").value="";});
$("teamRefresh").onclick=()=>teamAction(teamRefresh);
$("teamCopyId").onclick=async()=>{const s=teamSession;if(!s||!teamCurrent(s)||!s.account||s.busy)return;try{await navigator.clipboard.writeText(s.account);if(teamCurrent(s))teamStatus("Account ID copied. Share it directly with a trusted team owner.");}catch{if(teamCurrent(s))teamStatus("Select the displayed ID and copy it manually.");}};
$("teamCreate").onclick=()=>teamAction(async s=>{
 const value=$("teamName").value.trim();if(!teamNameValid(value))throw Error("Enter a valid team name (up to 60 characters).");
 if(!confirm("Create a private team workspace? No local project is uploaded automatically."))return;
 const teamIdValue=crypto.randomUUID(),data=await teamRequest(s,{action:"team_create",teamId:teamIdValue,name:value});
 if(!teamRow(data.team)||data.team.id!==teamIdValue||data.team.owner!==s.account||data.team.role!=="owner")throw Error("Team creation could not be verified.");
 s.selected=teamIdValue;$("teamName").value="";await teamRefresh(s);teamStatus("Team workspace created. Invite specific members and link selected owned shared projects.");
});
$("teamRename").onclick=()=>teamAction(async s=>{
 const t=teamSelected(s),value=$("teamRenameName").value.trim();if(!t||t.role!=="owner"||!teamNameValid(value))throw Error("Enter a valid team name.");
 await teamRequest(s,{action:"team_rename",teamId:t.id,name:value});$("teamRenameName").value="";await teamRefresh(s);teamStatus("Team name updated.");
});
$("teamInvite").onclick=()=>teamAction(async s=>{
 const t=teamSelected(s),memberId=$("teamMemberId").value.trim().toLowerCase(),role=$("teamRole").value;
 if(!t||t.role!=="owner"||!teamId(memberId)||memberId===s.account||!["viewer","editor"].includes(role))throw Error("Enter the exact recipient account ID and choose viewer or editor.");
 if(!confirm("Invite account "+memberId+" to "+t.name+" as "+role+"? Accepting grants access to all current and future explicitly linked team projects. Verify the exact ID directly."))return;
 await teamRequest(s,{action:"team_invite",teamId:t.id,memberId,role});$("teamMemberId").value="";await teamLoad(s);teamStatus("Team invitation sent to the selected account.");
});
$("teamRevokeAll").onclick=()=>teamAction(async s=>{
 const t=teamSelected(s);if(!t||t.role!=="owner")return;
 if(!confirm("Revoke all team invitations and member access? Existing direct grants and downloaded local copies remain."))return;
 await teamRequest(s,{action:"team_revoke_all",teamId:t.id});await teamLoad(s);teamStatus("All inherited team access revoked.");
});
$("teamLinkSelect").onchange=()=>{const s=teamSession,t=teamSelected(s);$("teamLinkProject").disabled=!s||!teamCurrent(s)||!s.listReady||s.busy||t?.role!=="owner"||!$("teamLinkSelect").value||s.projects.length>=5;};
$("teamLinkProject").onclick=()=>teamAction(async s=>{
 const t=teamSelected(s),row=s.owned.find(p=>p.id===$("teamLinkSelect").value);
 if(!t||t.role!=="owner"||!row)throw Error("Select an owned, previously reviewed shared project.");
 if(!confirm("Link "+row.name+" at revision "+row.revision.slice(0,8)+" to "+t.name+"? Current and future accepted team members can read the full shared revision; Editors can publish changes. Independent direct grants remain unchanged."))return;
 await teamRequest(s,{action:"team_link",teamId:t.id,projectId:row.id,revision:row.revision});await teamLoad(s);teamStatus("Shared project linked. Team membership now grants its selected role on this project.");
});
$("teamPrepare").onclick=()=>teamAction(teamPrepare);
$("teamPublish").onclick=()=>teamAction(teamPublish);
$("teamFileSelect").onchange=()=>{$("teamFileContent").textContent=teamSession?.prepared?.files[$("teamFileSelect").value]||"";};
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{const s=teamSession;if(s?.account&&event!=="INITIAL_SESSION"&&(event==="SIGNED_OUT"||session?.user?.id!==s.account))teamInvalidate(s);});

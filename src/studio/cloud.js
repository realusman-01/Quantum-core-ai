// Manual per-project cloud snapshots. Local storage is always authoritative.
const STUDIO_CLOUD_TABLE="studio_project_backups",STUDIO_CLOUD_SLOTS=5,STUDIO_CLOUD_BYTES=700000;
const cloudUUID=value=>typeof value==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
function cloudSensitive(path){
  return sensitivePath(path)||/(^|\/)(?:\.env[^/]*|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.docker|\.kube|\.gitconfig|\.git-credentials|credentials?[^/]*|secrets?[^/]*|service[-_]?account[^/]*|id_[^/]+|[^/]+\.(?:crt|cer|jks|keystore|kdbx|sqlite|db|log|bak))(?:$|\/)/i.test(path);
}
function cloudCredentialText(text){
  return /\b(?:rl_[A-Za-z0-9_-]{24,}|tvly-[A-Za-z0-9_-]{20,})|\bBearer[ \t]+[A-Za-z0-9._~+/-]{20,}={0,2}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{15,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|(?:api[_ -]?key|secret|password|access[_ -]?token|refresh[_ -]?token|authorization|private[_ -]?key)\s*["']?\s*[:=]\s*["']?[^\s"'{},;]{8,}/i.test(text);
}
function cloudProjectName(value){
  if(typeof value!=="string"||!value.trim()||value.length>60||/[\x00-\x1f\\/:*?"<>|]/.test(value)||cloudCredentialText(value))
    throw Error("Rename this project before cloud backup.");
  return value;
}
function cloudProjectSnapshot(target,includeMemory){
  const files=Object.create(null),excluded=[];
  const name=cloudProjectName(target.name);
  for(const [path,value] of Object.entries(target.files||{})){
    if(safeProjectPath(path)!==path||typeof value!=="string")throw Error("Invalid local file. Export a backup for recovery.");
    if(cloudSensitive(path)||cloudCredentialText(path)||cloudCredentialText(value)){excluded.push(path);continue;}
    files[path]=value;
  }
  const buildMemory=includeMemory?projectHistory(target).filter((m,i,all)=>!cloudCredentialText(all[i-i%2].parts[0].text)&&!cloudCredentialText(all[i-i%2+1].parts[0].text)):[];
  const payload={files,buildMemory};
  const bytes=new TextEncoder().encode(JSON.stringify({name,payload})).length;
  if(!Object.keys(files).length)throw Error("No eligible files to back up.");
  if(Object.keys(files).length>300||bytes>STUDIO_CLOUD_BYTES)throw Error("Cloud backup exceeds 700 KB or 300 files. Export locally instead.");
  return {name,payload,excluded,bytes};
}
function cloudValidatePayload(row){
  const name=cloudProjectName(row?.name),p=row.payload;
  if(!p||Object.keys(p).sort().join(",")!=="buildMemory,files"||!p.files||typeof p.files!=="object"||Array.isArray(p.files)||!Array.isArray(p.buildMemory))
    throw Error("Invalid cloud snapshot. Local files were not changed.");
  const verified=cloudProjectSnapshot({name,files:p.files,buildMemory:p.buildMemory},true);
  if(verified.excluded.length||JSON.stringify(verified.payload.buildMemory)!==JSON.stringify(p.buildMemory))
    throw Error("Cloud snapshot contains unsupported or protected data. Local files were not changed.");
  return {name,files:verified.payload.files,buildMemory:verified.payload.buildMemory};
}
function cloudValidRow(r){
  return !!r&&Number.isInteger(r.slot)&&r.slot>=1&&r.slot<=STUDIO_CLOUD_SLOTS&&cloudUUID(r.revision)&&typeof r.name==="string"&&r.name.length<=60&&typeof r.updated_at==="string";
}
function cloudLinkFor(target,owner){
  const link=target.cloudBackup;
  return link?.owner===owner&&cloudUUID(link.revision)&&Number.isInteger(link.slot)&&link.slot>=1&&link.slot<=STUDIO_CLOUD_SLOTS?link:null;
}
async function cloudUser(){
  const client=window.quantumStudioSupabase;
  if(!client?.auth?.getUser)throw Error("Cloud sign-in unavailable. Your files remain local.");
  const {data,error}=await cloudAwait(client.auth.getUser());
  const user=data?.user;
  if(error||!cloudUUID(user?.id)||user.is_anonymous)throw Error("Sign in to Quantum Core to use cloud backups. Your files remain local.");
  return user;
}
async function cloudAwait(promise){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Cloud request timed out. Refresh before retrying. Local files stay unchanged.")),20000);})]);}
  finally{clearTimeout(timer);}
}
async function cloudQuery(query){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  let data,error;
  try{({data,error}=await cloudAwait(typeof query.abortSignal==="function"?query.abortSignal(controller.signal):query));}
  finally{clearTimeout(timer);}
  if(error)throw Error(error.code==="23505"?"Cloud slot changed on another device. Refresh before retrying.":"Cloud request failed. Refresh to check the latest backup before retrying.");
  if(!Array.isArray(data))throw Error("Cloud response could not be verified. Refresh before retrying.");
  return data;
}
let cloudSession=null;
function cloudStatus(message){$("cloudStatus").textContent=message;}
function cloudResetPreview(){
  if(!cloudSession)return;
  cloudSession.prepared=null;
  $("cloudReview").hidden=true;$("cloudFileInspect").textContent="";$("cloudFileContent").textContent="";$("cloudReviewFiles").textContent="";$("cloudReviewExcluded").textContent="";$("cloudReviewMemory").textContent="";
}
function cloudBackupAllowed(s){
  return !!s?.user&&(!s.target.cloudBackup||s.target.cloudBackup.owner===s.user.id);
}
function cloudControls(){
  const s=cloudSession,ready=!!s?.user&&!s.busy,preview=s?.prepared,canBackup=ready&&cloudBackupAllowed(s);
  $("cloudRefresh").disabled=!!s?.busy;$("cloudPrepare").disabled=!canBackup;
  $("cloudMemory").disabled=!canBackup;$("cloudClose").disabled=!!s?.busy;
  $("cloudSaveNew").disabled=!canBackup||!preview||s.rows.length>=STUDIO_CLOUD_SLOTS;
  const link=s?.user&&cloudLinkFor(s.target,s.user.id);
  $("cloudSaveUpdate").disabled=!canBackup||!preview||!link||!s.rows.some(r=>r.slot===link.slot&&r.revision===link.revision);
  for(const button of $("cloudList").querySelectorAll("button"))button.disabled=!ready;
}
function cloudRenderList(){
  const s=cloudSession,list=$("cloudList");
  list.textContent="";
  if(!s?.user)return;
  if(!s.rows.length)list.textContent="No cloud backups yet.";
  for(const row of s.rows){
    const box=document.createElement("div");box.className="cloud-row";
    const title=document.createElement("strong");title.textContent=row.name;
    const stamp=document.createElement("p");stamp.textContent="Slot "+row.slot+" · "+(Number.isNaN(Date.parse(row.updated_at))?"Unknown date":new Date(row.updated_at).toLocaleString());
    const restore=document.createElement("button");restore.type="button";restore.className="btn";restore.textContent="Restore local copy";
    restore.onclick=()=>cloudAction(async s=>{
      if(!confirm("Restore this backup as a separate local project? Current files and GitHub stay unchanged."))return;
      const client=window.quantumStudioSupabase;
      const rows=await cloudQuery(client.from(STUDIO_CLOUD_TABLE).select("slot,revision,name,updated_at,payload").eq("user_id",s.user.id).eq("slot",row.slot).eq("revision",row.revision));
      await cloudCheck(s);if(rows.length!==1||!cloudValidRow(rows[0])||rows[0].slot!==row.slot||rows[0].revision!==row.revision)throw Error("Cloud backup changed. Refresh and review the latest version.");
      const snapshot=cloudValidatePayload(rows[0]);
      let suffix=" (Cloud copy)",n=2,copyName;
      do{copyName=name(snapshot.name.slice(0,60-suffix.length)+suffix);suffix=" (Cloud copy "+(n++)+")";}while(projects.some(p=>p.name.toLowerCase()===copyName.toLowerCase()));
      const created={id:"p"+crypto.randomUUID(),name:copyName,files:{...snapshot.files},buildMemory:snapshot.buildMemory,updated:Date.now(),cloudBackup:{owner:s.user.id,slot:row.slot,revision:row.revision}};
      const next=[...projects,created];persistProjects(next);projects=next;render();await flushWorkspace();
      cloudStatus("Local copy saved: "+copyName+". Select it in the project menu. Original projects and GitHub are unchanged.");
    });
    const remove=document.createElement("button");remove.type="button";remove.className="btn";remove.textContent="Delete cloud backup";
    remove.onclick=()=>cloudAction(async s=>{
      if(!confirm("Delete this cloud backup? This cannot be undone. Local projects stay unchanged."))return;
      const rows=await cloudQuery(window.quantumStudioSupabase.from(STUDIO_CLOUD_TABLE).delete().eq("user_id",s.user.id).eq("slot",row.slot).eq("revision",row.revision).select("slot,revision"));
      await cloudCheck(s);if(rows.length!==1||rows[0].slot!==row.slot||rows[0].revision!==row.revision)throw Error("Cloud backup changed. Refresh and review before deleting.");
      s.rows=s.rows.filter(r=>r.slot!==row.slot);cloudResetPreview();cloudRenderList();
      cloudStatus("Cloud backup deleted. Local projects stay unchanged.");
    });
    box.append(title,stamp,restore,remove);list.append(box);
  }
}
async function cloudCheck(s){
  if(cloudSession!==s||!$("cloudDialog").open||s.invalid||project!==s.target||activeJob||githubBusy)throw Error("Cloud session or project changed. Close and reopen the dialog.");
  requireWritableWorkspace();
  const user=await cloudUser();
  if(cloudSession!==s||s.invalid||!$("cloudDialog").open||project!==s.target||user.id!==s.user?.id)throw Error("Account changed. Close and reopen cloud backups.");
  requireWritableWorkspace();
}
async function cloudAction(action,refresh=false,localOnly=false){
  const s=cloudSession;if(!s||s.busy)return;
  s.busy=true;cloudControls();
  try{
    if(!refresh)await cloudCheck(s);
    await action(s);
  }catch(error){if(cloudSession===s&&!s.invalid){
    // A timed-out write may have reached the server; require a fresh list.
    if(!localOnly){s.user=null;s.rows=[];cloudRenderList();}cloudResetPreview();
    cloudStatus(error.message||"Cloud operation interrupted. Your files remain local.");
  }}
  finally{if(cloudSession===s){s.busy=false;cloudControls();}}
}
async function cloudRefresh(s){
  cloudResetPreview();s.user=null;s.rows=[];s.invalid=false;cloudRenderList();
  cloudStatus("Checking your account…");
  const user=await cloudUser();
  if(cloudSession!==s||s.invalid||!$("cloudDialog").open)throw Error("Cloud session changed.");
  s.user=user;
  const rows=await cloudQuery(window.quantumStudioSupabase.from(STUDIO_CLOUD_TABLE).select("slot,revision,name,updated_at").eq("user_id",user.id).order("slot"));
  await cloudCheck(s);
  if(rows.length>STUDIO_CLOUD_SLOTS||rows.some(r=>!cloudValidRow(r))||new Set(rows.map(r=>r.slot)).size!==rows.length)throw Error("Cloud backup list could not be verified.");
  s.rows=rows;cloudRenderList();
  cloudStatus("Signed in as "+(user.email||user.id.slice(0,8))+" · "+rows.length+" of "+STUDIO_CLOUD_SLOTS+" cloud backup slots. "+(cloudBackupAllowed(s)?"Upload only after reviewing the selected project.":"The selected project is linked to another account. Sign in to that account to update or back it up."));
}
async function cloudPrepare(s){
  if(!cloudBackupAllowed(s))throw Error("This project is linked to another account.");
  if(!save())throw Error("Could not save locally. Cloud upload was not started.");
  await flushWorkspace();await cloudCheck(s);
  const preview=cloudProjectSnapshot(s.target,$("cloudMemory").checked);
  s.prepared=preview;
  $("cloudReviewName").textContent=preview.name+" · "+Object.keys(preview.payload.files).length+" files · "+Math.ceil(preview.bytes/1000)+" KB";
  $("cloudReviewFiles").textContent=Object.keys(preview.payload.files).join("\n");
  for(const path of Object.keys(preview.payload.files)){
    const option=document.createElement("option");option.value=path;option.textContent=path;$("cloudFileInspect").append(option);
  }
  $("cloudFileContent").textContent=preview.payload.files[$("cloudFileInspect").value];
  $("cloudReviewExcluded").textContent=preview.excluded.length?"Excluded from cloud: "+preview.excluded.join(", "):"No files matched the credential filters.";
  $("cloudReviewMemory").textContent=preview.payload.buildMemory.map(m=>(m.role==="user"?"Task: ":"Result: ")+m.parts[0].text).join("\n\n")||"No build notes included.";
  $("cloudReview").hidden=false;
  const link=cloudLinkFor(s.target,s.user.id);
  cloudStatus(link&&!s.rows.some(r=>r.slot===link.slot&&r.revision===link.revision)?"Cloud conflict: the linked backup changed or was deleted. Restore the latest cloud copy or create a separate backup. Your local files are safe.":"Review the files and notes before choosing where to save.");
}
async function cloudUpload(s,replace){
  if(!cloudBackupAllowed(s))throw Error("This project is linked to another account.");
  const preview=s.prepared;
  if(!preview)throw Error("Preview the upload first.");
  if(!save())throw Error("Could not save locally.");
  await flushWorkspace();await cloudCheck(s);
  if(JSON.stringify(cloudProjectSnapshot(s.target,$("cloudMemory").checked))!==JSON.stringify(preview)){cloudResetPreview();throw Error("Local project changed. Review the upload again.");}
  const link=cloudLinkFor(s.target,s.user.id);
  const slot=replace?link?.slot:Array.from({length:STUDIO_CLOUD_SLOTS},(_,i)=>i+1).find(n=>!s.rows.some(r=>r.slot===n));
  if(!slot||replace&&!s.rows.some(r=>r.slot===slot&&r.revision===link.revision))throw Error("Cloud conflict or all slots occupied. Refresh before retrying.");
  const revision=crypto.randomUUID(),row={name:preview.name,payload:preview.payload,revision,updated_at:new Date().toISOString()};
  const table=window.quantumStudioSupabase.from(STUDIO_CLOUD_TABLE);
  cloudResetPreview();
  const query=replace?table.update(row).eq("user_id",s.user.id).eq("slot",slot).eq("revision",link.revision):table.insert({...row,user_id:s.user.id,slot});
  const result=await cloudQuery(query.select("slot,revision,name,updated_at"));
  if(result.length!==1||!cloudValidRow(result[0])||result[0].slot!==slot||result[0].revision!==revision)throw Error("Cloud backup changed or could not be confirmed. Refresh. Local files are unchanged.");
  await cloudCheck(s);
  s.rows=[...s.rows.filter(r=>r.slot!==slot),result[0]].sort((a,b)=>a.slot-b.slot);cloudRenderList();
  const cloudBackup={owner:s.user.id,slot,revision};
  try{
    persistProjects(projects.map(p=>p===s.target?{...p,cloudBackup}:p));s.target.cloudBackup=cloudBackup;await flushWorkspace();
  }catch(e){cloudStatus("Cloud backup saved, but local link could not be saved. Refresh before retrying. Export a local recovery backup.");return;}
  if(!s.invalid)cloudStatus("Cloud backup saved. Local files, history and GitHub are unchanged.");
}
$("cloudOpen").onclick=async()=>{
  if(activeJob||githubBusy||cloudSession)return toast("Wait for the current operation to finish.");
  if(!save())return;
  const target=project;
  try{await flushWorkspace();if(cloudSession||project!==target||activeJob||githubBusy)return;
    cloudSession={target,user:null,rows:[],prepared:null,busy:false,invalid:false};
    $("cloudProject").textContent=target.name;$("cloudMemory").checked=false;cloudResetPreview();$("cloudList").textContent="";
    $("cloudDialog").showModal();await cloudAction(cloudRefresh,true);
  }catch(e){toast("Cloud dialog unavailable. Your project stays local.");cloudSession=null;}
};
$("cloudClose").onclick=()=>{if(!cloudSession?.busy)$("cloudDialog").close();};
$("cloudDialog").addEventListener("cancel",e=>{if(cloudSession?.busy)e.preventDefault();});
$("cloudDialog").addEventListener("close",()=>{cloudResetPreview();$("cloudList").textContent="";cloudSession=null;});
$("cloudRefresh").onclick=()=>cloudAction(cloudRefresh,true);
$("cloudPrepare").onclick=()=>cloudAction(cloudPrepare,false,true);
$("cloudSaveNew").onclick=()=>cloudAction(s=>cloudUpload(s,false));
$("cloudSaveUpdate").onclick=()=>cloudAction(s=>cloudUpload(s,true));
$("cloudMemory").onchange=()=>{cloudResetPreview();cloudControls();};
$("cloudFileInspect").onchange=()=>{$("cloudFileContent").textContent=cloudSession?.prepared?.payload.files[$("cloudFileInspect").value]||"";};
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{
  const s=cloudSession;if(!s?.user||event==="INITIAL_SESSION")return;
  if(event==="SIGNED_OUT"||session?.user?.id!==s.user.id){
    s.invalid=true;s.user=null;s.rows=[];cloudResetPreview();cloudRenderList();cloudStatus("Account changed. Refresh to sign in again.");cloudControls();
  }
});

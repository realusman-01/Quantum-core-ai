// Per-project cloud snapshots. Local storage is always authoritative.
const STUDIO_CLOUD_TABLE="studio_project_backups",STUDIO_CLOUD_SLOTS=5,STUDIO_CLOUD_BYTES=700000;
const cloudUUID=value=>typeof value==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
function cloudSensitive(path){
  return sensitivePath(path)||/(^|\/)(?:\.env[^/]*|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.docker|\.kube|\.gitconfig|\.git-credentials|credentials?[^/]*|secrets?[^/]*|service[-_]?account[^/]*|id_[^/]+|[^/]+\.(?:crt|cer|jks|keystore|kdbx|sqlite|db|log|bak))(?:$|\/)/i.test(path);
}
function cloudCredentialText(text){
  return /\b(?:rl_[A-Za-z0-9_-]{24,}|tvly-[A-Za-z0-9_-]{20,})|\bBearer[ \t]+[A-Za-z0-9._~+/-]{20,}={0,2}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|figd_[A-Za-z0-9_-]{16,}|sntry[uoap]_[A-Za-z0-9_-]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{15,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|(?:api[_ -]?key|secret|password|access[_ -]?token|refresh[_ -]?token|authorization|private[_ -]?key)\s*["']?\s*[:=]\s*["']?[^\s"'{},;]{8,}/i.test(text);
}
function cloudBinary(path,value){
  return /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|tiff?|heic|mp[34]|wav|ogg|flac|aac|m4a|mov|webm|avi|mkv|pdf|zip|gz|tgz|7z|rar|tar|woff2?|ttf|otf|exe|dll|so|dylib|wasm|bin|class)$/i.test(path)||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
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
    if(cloudSensitive(path)||cloudBinary(path,value)||cloudCredentialText(path)||cloudCredentialText(value)){excluded.push(path);continue;}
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
  if($("cloudSyncConsent"))$("cloudSyncConsent").checked=false;
  if($("cloudSyncSlot"))$("cloudSyncSlot").replaceChildren();
  $("cloudReview").hidden=true;$("cloudFileInspect").textContent="";$("cloudFileContent").textContent="";$("cloudReviewFiles").textContent="";$("cloudReviewExcluded").textContent="";$("cloudReviewMemory").textContent="";
}
function cloudBackupAllowed(s){
  return !!s?.user&&(!s.target.cloudBackup||s.target.cloudBackup.owner===s.user.id);
}
function cloudControls(){
  const s=cloudSession,ready=!!s?.user&&!s.busy&&!cloudSyncRunning,preview=s?.prepared,canBackup=ready&&cloudBackupAllowed(s);
  $("cloudRefresh").disabled=!!s?.busy||cloudSyncRunning;$("cloudPrepare").disabled=!canBackup;
  $("cloudMemory").disabled=!canBackup;$("cloudClose").disabled=!!s?.busy;
  $("cloudSaveNew").disabled=!canBackup||!preview||!!cloudSyncMetadata(s.target)||s.rows.length>=STUDIO_CLOUD_SLOTS;
  const link=s?.user&&cloudLinkFor(s.target,s.user.id);
  $("cloudSaveUpdate").disabled=!canBackup||!preview||!!cloudSyncMetadata(s.target)||!link||cloudSyncSlotBusy(s.user.id,link.slot)||!s.rows.some(r=>r.slot===link.slot&&r.revision===link.revision);
  for(const button of $("cloudList").querySelectorAll("button"))button.disabled=!ready;
  cloudSyncRender();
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
      if(cloudSyncSlotBusy(s.user.id,row.slot))throw Error("Turn off automatic cloud sync for its linked local project before deleting this backup.");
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
  const s=cloudSession;if(!s||s.busy||cloudSyncRunning)return;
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
  cloudSyncPrepareOptions(s);
  const link=cloudLinkFor(s.target,s.user.id);
  cloudStatus(link&&!s.rows.some(r=>r.slot===link.slot&&r.revision===link.revision)?"Cloud conflict: the linked backup changed or was deleted. Restore the latest cloud copy or create a separate backup. Your local files are safe.":"Review the files and notes before choosing where to save.");
}
async function cloudUpload(s,replace){
  if(!cloudBackupAllowed(s))throw Error("This project is linked to another account.");
  if(cloudSyncMetadata(s.target))throw Error("Turn off automatic cloud sync before using manual upload.");
  const preview=s.prepared;
  if(!preview)throw Error("Preview the upload first.");
  if(!save())throw Error("Could not save locally.");
  await flushWorkspace();await cloudCheck(s);
  if(JSON.stringify(cloudProjectSnapshot(s.target,$("cloudMemory").checked))!==JSON.stringify(preview)){cloudResetPreview();throw Error("Local project changed. Review the upload again.");}
  const link=cloudLinkFor(s.target,s.user.id);
  const slot=replace?link?.slot:Array.from({length:STUDIO_CLOUD_SLOTS},(_,i)=>i+1).find(n=>!s.rows.some(r=>r.slot===n));
  if(!slot||replace&&!s.rows.some(r=>r.slot===slot&&r.revision===link.revision))throw Error("Cloud conflict or all slots occupied. Refresh before retrying.");
  if(cloudSyncSlotBusy(s.user.id,slot))throw Error("This slot is linked to a different local auto-sync project.");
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
  if(activeJob||githubBusy||cloudSession||cloudSyncRunning)return toast("Wait for the current operation to finish.");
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
$("cloudDialog").addEventListener("close",()=>{cloudResetPreview();$("cloudList").textContent="";cloudSession=null;cloudSyncWake();});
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

// Opt-in automatic cloud syncing of durable local snapshots. Existing RLS and
// owner/slot/revision CAS are used without a new server endpoint or migration.
// The browser keeps only link/receipt metadata, never a second auth token.
const CLOUD_SYNC_DEBOUNCE=3000,CLOUD_SYNC_WRITE_GAP=8000,CLOUD_SYNC_BACKOFF=[15000,30000,60000,120000,240000];
let cloudSyncTimer=null,cloudSyncRunning=false,cloudSyncRaw=null,cloudSyncEpoch=0,cloudSyncLastWrite=0;
const cloudSyncStates=new Map(),cloudSyncForced=new Set();
function cloudSyncDigestValue(v){return typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);}
function cloudSyncPaths(v){return Array.isArray(v)&&v.length<=300&&new Set(v).size===v.length&&v.every(p=>typeof p==="string"&&safeProjectPath(p)===p&&!cloudSensitive(p)&&!cloudCredentialText(p));}
function cloudSyncMetadata(target){
  const v=target?.cloudSync;
  if(!v||v.enabled!==true||!cloudUUID(v.owner)||!Number.isInteger(v.slot)||v.slot<1||v.slot>STUDIO_CLOUD_SLOTS||!(v.revision===null||cloudUUID(v.revision))||!(v.digest===null||cloudSyncDigestValue(v.digest))||typeof v.includeMemory!=="boolean"||!cloudSyncPaths(v.paths)||![null,"conflict","review"].includes(v.paused))return null;
  if(v.pending!==null&&(!v.pending||!cloudUUID(v.pending.revision)||!cloudSyncDigestValue(v.pending.digest)||!cloudSyncPaths(v.pending.paths)))return null;
  return v;
}
function cloudSyncSlotBusy(owner,slot,exceptId=null){return projects.some(p=>p.id!==exceptId&&cloudSyncMetadata(p)?.owner===owner&&cloudSyncMetadata(p)?.slot===slot);}
function cloudSyncEqual(a,b){return JSON.stringify(a??null)===JSON.stringify(b??null);}
function cloudSyncStatusFor(id,state,message,failures=0,nextAt=0){cloudSyncStates.set(id,{state,message,failures,nextAt});cloudSyncRender();}
function cloudSyncRender(){
  const s=cloudSession,target=s?.target||project,meta=cloudSyncMetadata(target),state=target&&cloudSyncStates.get(target.id),panel=$("cloudSyncStatus");
  if(!panel)return;
  const ownerMatches=!!s?.user&&(!meta||meta.owner===s.user.id);
  let message="Automatic cloud sync is off for this local project. Your files remain local.";
  if(meta){
    if(s?.user&&!ownerMatches)message="Cloud slot linked to a different Quantum account. No automatic upload to this account.";
    else if(meta.paused==="conflict")message="Cloud conflict: another revision or device changed this slot. Local files are safe. Refresh and restore the cloud backup as a separate copy; turn off sync before reviewing a new link.";
    else if(meta.paused==="review")message="Cloud sync paused: a previously uploaded file is missing from the eligible snapshot. Nothing was deleted in the cloud. Turn off sync and review a manual backup if you intend to replace it.";
    else message="Auto-sync · Slot "+meta.slot+" · "+(state?.message||(meta.pending?"A pending upload will be checked safely before retrying.":"Checking durable local changes when signed in."));
  }
  panel.textContent=message;
  const badge=$("cloudOpen");if(badge){badge.title=meta?(meta.paused?"Cloud sync paused — open cloud backups":message):"Cloud project backup and automatic sync";badge.dataset.syncState=meta?(meta.paused||state?.state||"linked"):"off";}
  const ready=!!s?.user&&!s.busy&&!cloudSyncRunning;
  $("cloudSyncDisable").hidden=!meta;$("cloudSyncDisable").disabled=!meta||!!s?.busy||cloudSyncRunning;
  $("cloudSyncNow").hidden=!meta;$("cloudSyncNow").disabled=!ready||!meta||!ownerMatches||!!meta.paused;
  $("cloudSyncOptIn").hidden=!!meta;
  $("cloudSyncEnable").disabled=!ready||!s?.prepared||!cloudBackupAllowed(s)||!!meta||!$("cloudSyncConsent").checked||!$("cloudSyncSlot").value;
  $("cloudSyncConsent").disabled=!ready||!s?.prepared||!!meta;
  $("cloudSyncSlot").disabled=!ready||!s?.prepared||!!meta;
}
function cloudSyncPrepareOptions(s){
  const select=$("cloudSyncSlot");select.replaceChildren();$("cloudSyncConsent").checked=false;
  const add=(value,label)=>{const option=document.createElement("option");option.value=value;option.textContent=label;select.append(option);};
  add("","Select one cloud slot");
  if(!cloudBackupAllowed(s)||cloudSyncMetadata(s.target))return;
  const link=cloudLinkFor(s.target,s.user.id);
  if(link&&s.rows.some(r=>r.slot===link.slot&&r.revision===link.revision)&&!cloudSyncSlotBusy(s.user.id,link.slot,s.target.id))add("linked:"+link.slot,"Slot "+link.slot+" — update linked backup (reviewed)");
  for(let n=1;n<=STUDIO_CLOUD_SLOTS;n++)if(!s.rows.some(r=>r.slot===n)&&!cloudSyncSlotBusy(s.user.id,n,s.target.id))add("empty:"+n,"Slot "+n+" — empty");
}
async function cloudSyncFingerprint(snapshot){
  const files=Object.fromEntries(Object.keys(snapshot.payload.files).sort().map(path=>[path,snapshot.payload.files[path]]));
  const bytes=new TextEncoder().encode(JSON.stringify({name:snapshot.name,files,buildMemory:snapshot.payload.buildMemory}));
  const result=await crypto.subtle.digest("SHA-256",bytes);
  return {digest:Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,"0")).join(""),paths:Object.keys(files)};
}
function cloudSyncDurable(raw){
  // Storage hooks call this only for an authoritative snapshot, after the
  // synchronous localStorage commit or IndexedDB pointer swap. Coalesce edits.
  if(typeof raw!=="string"||raw!==storageBaseline)return;
  if(raw===cloudSyncRaw){cloudSyncRender();return;}
  cloudSyncRaw=raw;
  if(raw.includes('"cloudSync"'))cloudSyncWake();
  cloudSyncRender();
}
function cloudSyncWake(delay=CLOUD_SYNC_DEBOUNCE){
  if(!booted||!writeOwner||storageConflict||!projects.some(p=>cloudSyncMetadata(p)&&!cloudSyncMetadata(p).paused))return;
  clearTimeout(cloudSyncTimer);cloudSyncTimer=setTimeout(()=>{cloudSyncTimer=null;void cloudSyncPump();},Math.max(0,delay));
}
function cloudSyncLive(id,expected){
  requireWritableWorkspace();
  const target=projects.find(p=>p.id===id);
  if(!target||!cloudSyncEqual(cloudSyncMetadata(target),expected))throw Error("Cloud sync selection changed. Refresh before retrying.");
  return target;
}
async function cloudSyncPersist(id,expected,next,backup){
  const target=cloudSyncLive(id,expected),patch={cloudSync:next};
  if(backup)patch.cloudBackup=backup;
  persistProjects(projects.map(p=>p===target?{...p,...patch}:p));Object.assign(target,patch);
  await flushWorkspace();cloudSyncLive(id,next);
}
async function cloudSyncAuth(meta,epoch){
  let user;try{user=await cloudUser();}catch(error){if(/^Sign in to Quantum Core/.test(error.message||""))error.syncAuth=true;throw error;}
  if(epoch!==cloudSyncEpoch||meta.owner!==user.id)throw Object.assign(Error("Sign in to the account linked to this cloud slot. Local files remain unchanged."),{syncAuth:true});
  requireWritableWorkspace();return user;
}
async function cloudSyncPause(id,meta,kind){
  await cloudSyncPersist(id,meta,{...meta,paused:kind});
  cloudSyncStatusFor(id,kind,kind==="conflict"?"Cloud revision changed — restore a separate copy or review a new link.":"Previously uploaded files are missing — review before replacing.");
  if(project?.id===id)toast(kind==="conflict"?"Cloud sync paused. Your local project is safe.":"Cloud sync needs file removal review. Your local project is safe.");
}
async function cloudSyncAcknowledge(id,meta,receipt,row){
  await cloudSyncPersist(id,meta,{...meta,revision:receipt.revision,digest:receipt.digest,paths:receipt.paths,pending:null},{owner:meta.owner,slot:meta.slot,revision:receipt.revision});
  if(cloudSession?.user?.id===meta.owner&&!cloudSession.invalid&&cloudValidRow(row)){cloudSession.rows=[...cloudSession.rows.filter(r=>r.slot!==row.slot),row].sort((a,b)=>a.slot-b.slot);cloudRenderList();}
  cloudSyncStatusFor(id,"saved","Eligible local snapshot saved to cloud.");
}
async function cloudSyncProject(saved,meta,prepared,fingerprint,force,epoch){
  const id=saved.id;
  // No network activity for clean, non-pending local projects unless explicitly requested.
  if(!meta.pending&&meta.digest===fingerprint.digest&&!force){cloudSyncStatusFor(id,"saved","Latest eligible local snapshot has a confirmed cloud receipt. Open cloud backups to check remote changes.");return;}
  cloudSyncLive(id,meta);await cloudSyncAuth(meta,epoch);cloudSyncLive(id,meta);
  cloudSyncStatusFor(id,"checking","Checking account and cloud revision…");
  const table=()=>window.quantumStudioSupabase.from(STUDIO_CLOUD_TABLE);
  const rows=await cloudQuery(table().select("slot,revision,name,updated_at").eq("user_id",meta.owner).eq("slot",meta.slot));
  await cloudSyncAuth(meta,epoch);cloudSyncLive(id,meta);
  if(rows.length>1||rows.some(r=>!cloudValidRow(r)||r.slot!==meta.slot))throw Error("Cloud revision could not be verified.");
  const remote=rows[0]?.revision||null;
  // A prior request may have completed while the browser was offline, closed,
  // or timed out. Match the unique receipt first; don't upload it twice.
  if(meta.pending&&remote===meta.pending.revision){await cloudSyncAcknowledge(id,meta,meta.pending,rows[0]);return;}
  if(remote!==meta.revision){await cloudSyncPause(id,meta,"conflict");return;}
  if(meta.digest===fingerprint.digest){
    if(meta.pending)await cloudSyncPersist(id,meta,{...meta,pending:null});
    cloudSyncStatusFor(id,"saved","Cloud revision checked; no changed eligible files.");return;
  }
  // Never automatically remove previously uploaded paths. A local deletion,
  // rename or newly detected credential can require review before replacing it.
  if(meta.paths.some(path=>!fingerprint.paths.includes(path))){await cloudSyncPause(id,meta,"review");return;}
  if(!navigator.onLine)throw Error("Offline. Your local changes are queued.");
  const gap=CLOUD_SYNC_WRITE_GAP-(Date.now()-cloudSyncLastWrite);
  if(gap>0){cloudSyncStatusFor(id,"queued","Changes saved locally; waiting to sync.",0,Date.now()+gap);return;}
  const receipt=meta.pending?.digest===fingerprint.digest?meta.pending:{revision:crypto.randomUUID(),digest:fingerprint.digest,paths:fingerprint.paths};
  if(!cloudSyncEqual(meta.pending,receipt)){
    const next={...meta,pending:receipt};await cloudSyncPersist(id,meta,next);meta=next;
  }
  // Persist the exact pending revision *before* the request. After any await,
  // revalidate account and consent; the RLS owner filter and CAS constrain races.
  await cloudSyncAuth(meta,epoch);cloudSyncLive(id,meta);
  if(!navigator.onLine)throw Error("Offline. Your local changes are queued.");
  const row={revision:receipt.revision,name:prepared.name,payload:prepared.payload,updated_at:new Date().toISOString()};
  const query=meta.revision===null?table().insert({...row,user_id:meta.owner,slot:meta.slot}):table().update(row).eq("user_id",meta.owner).eq("slot",meta.slot).eq("revision",meta.revision);
  cloudSyncLastWrite=Date.now();cloudSyncStatusFor(id,"uploading","Uploading saved eligible files…");
  const result=await cloudQuery(query.select("slot,revision,name,updated_at"));
  await cloudSyncAuth(meta,epoch);cloudSyncLive(id,meta);
  if(result.length===0&&meta.revision!==null){await cloudSyncPause(id,meta,"conflict");return;}
  if(result.length!==1||!cloudValidRow(result[0])||result[0].slot!==meta.slot||result[0].revision!==receipt.revision)throw Error("Cloud write confirmation missing. A safe revision check will run before retrying.");
  await cloudSyncAcknowledge(id,meta,receipt,result[0]);
}
async function cloudSyncPump(){
  if(cloudSyncRunning)return;
  if(!writeOwner||storageConflict||!booted)return;
  if(writing||timer||activeJob||githubBusy||cloudSession?.busy||cloudSession?.prepared){cloudSyncWake(1500);return;}
  let durable;try{durable=JSON.parse(storageBaseline||"[]");}catch{return;}
  if(!Array.isArray(durable))return;
  const targets=durable.filter(p=>cloudSyncMetadata(p)&&!cloudSyncMetadata(p).paused);
  if(!targets.length)return;
  if(!navigator.onLine){for(const p of targets)cloudSyncStatusFor(p.id,"offline","Offline — local changes are safe and queued.");return;}
  cloudSyncRunning=true;const epoch=cloudSyncEpoch;let nextDelay=Infinity;
  if(cloudSession)cloudControls();
  try{
    for(const saved of targets){
      if(epoch!==cloudSyncEpoch||!writeOwner||storageConflict)break;
      const meta=cloudSyncMetadata(saved),previous=cloudSyncStates.get(saved.id),force=cloudSyncForced.delete(saved.id);
      if(previous?.nextAt>Date.now()&&!force){nextDelay=Math.min(nextDelay,previous.nextAt-Date.now());continue;}
      if(previous?.state==="retry-paused"&&!force)continue;
      if(cloudSyncSlotBusy(meta.owner,meta.slot,saved.id)){try{await cloudSyncPause(saved.id,meta,"conflict");}catch{}continue;}
      let prepared,fingerprint;
      try{prepared=cloudProjectSnapshot(saved,meta.includeMemory);fingerprint=await cloudSyncFingerprint(prepared);}catch{cloudSyncStatusFor(saved.id,"local-only","Eligible files exceed cloud limits or are unavailable. Local files stay saved; review or export them.");continue;}
      try{
        await cloudSyncProject(saved,meta,prepared,fingerprint,force,epoch);
        const state=cloudSyncStates.get(saved.id);if(state?.nextAt>Date.now())nextDelay=Math.min(nextDelay,state.nextAt-Date.now());
        // A receipt reconciliation or successful write can leave newer local
        // changes. The durable hook also schedules another pass when needed.
        if(state?.state==="saved"&&meta.pending)nextDelay=Math.min(nextDelay,CLOUD_SYNC_DEBOUNCE);
      }catch(error){
        if(!writeOwner||storageConflict||epoch!==cloudSyncEpoch)break;
        if(error.syncAuth){cloudSyncStatusFor(saved.id,"auth","Waiting for the linked account. Local files remain saved.");continue;}
        const failures=(previous?.failures||0)+1;
        if(failures>CLOUD_SYNC_BACKOFF.length){cloudSyncStatusFor(saved.id,"retry-paused","Automatic retry paused after repeated failures. Use Sync now to check the cloud revision before retrying.",failures);continue;}
        const delay=CLOUD_SYNC_BACKOFF[failures-1];cloudSyncStatusFor(saved.id,"retry","Cloud request interrupted. Local files are safe; checking the revision before retrying.",failures,Date.now()+delay);nextDelay=Math.min(nextDelay,delay);
      }
    }
  }finally{
    cloudSyncRunning=false;if(cloudSession)cloudControls();else cloudSyncRender();
    if(Number.isFinite(nextDelay))cloudSyncWake(nextDelay);
  }
}
async function cloudSyncOptIn(s){
  if(!cloudBackupAllowed(s)||cloudSyncMetadata(s.target)||!s.prepared||!$("cloudSyncConsent").checked)throw Error("Review eligible files and confirm this project's automatic sync first.");
  const selected=$("cloudSyncSlot").value,match=/^(empty|linked):([1-5])$/.exec(selected);
  if(!match)throw Error("Select one available cloud slot.");
  const slot=Number(match[2]),linked=match[1]==="linked",link=cloudLinkFor(s.target,s.user.id),remote=s.rows.find(r=>r.slot===slot);
  if(cloudSyncSlotBusy(s.user.id,slot,s.target.id)||linked&&(!link||link.slot!==slot||remote?.revision!==link.revision)||!linked&&remote)throw Error("Cloud slot is no longer available. Refresh before trying again.");
  if(!save())throw Error("Local save failed. Auto-sync was not enabled.");
  await flushWorkspace();await cloudCheck(s);
  if(!cloudSyncEqual(cloudProjectSnapshot(s.target,$("cloudMemory").checked),s.prepared))throw Error("Local project changed. Review eligible files again.");
  // The user has reviewed the exact payload and explicitly approved recurring
  // uploads to one account/slot. Empty slots are inserted, never upserted.
  const meta={enabled:true,owner:s.user.id,slot,revision:linked?link.revision:null,digest:null,includeMemory:$("cloudMemory").checked,paths:[],pending:null,paused:null};
  await cloudSyncPersist(s.target.id,null,meta);cloudResetPreview();cloudSyncStatusFor(s.target.id,"queued","Enabled. Durable eligible files are queued for upload.");cloudStatus("Automatic cloud sync enabled for this local project. Original local files remain saved.");
  cloudSyncWake();
}
async function cloudSyncDisable(s){
  const meta=cloudSyncMetadata(s.target);if(!meta)return;
  // Disabling must be available even when signed out/offline. It never changes
  // provider data; an already pending remote request may still have completed.
  await cloudSyncPersist(s.target.id,meta,null);cloudSyncStates.delete(s.target.id);cloudSyncForced.delete(s.target.id);cloudResetPreview();cloudStatus("Automatic cloud sync turned off locally. Existing cloud backups were not deleted.");
}
$("cloudSyncConsent").onchange=cloudSyncRender;$("cloudSyncSlot").onchange=cloudSyncRender;
$("cloudSyncEnable").onclick=()=>cloudAction(cloudSyncOptIn,false,true);
$("cloudSyncDisable").onclick=()=>cloudAction(cloudSyncDisable,true,true);
$("cloudSyncNow").onclick=()=>cloudAction(async s=>{
  const meta=cloudSyncMetadata(s.target);if(!meta||meta.paused||meta.owner!==s.user.id)throw Error("Review the cloud sync connection first.");
  if(!save())throw Error("Local save failed; no cloud upload started.");
  await flushWorkspace();await cloudCheck(s);cloudResetPreview();cloudSyncForced.add(s.target.id);cloudSyncStates.delete(s.target.id);cloudSyncStatusFor(s.target.id,"queued","Checking the selected cloud slot…");cloudSyncWake(0);
},false,true);
window.addEventListener("online",()=>{cloudSyncStates.clear();cloudSyncWake(0);});
window.addEventListener("offline",()=>{clearTimeout(cloudSyncTimer);cloudSyncTimer=null;for(const p of projects)if(cloudSyncMetadata(p)&&!cloudSyncMetadata(p).paused)cloudSyncStatusFor(p.id,"offline","Offline — local changes are safe and queued.");});
window.addEventListener("pagehide",()=>{clearTimeout(cloudSyncTimer);cloudSyncTimer=null;cloudSyncEpoch++;});
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{
  if(event==="TOKEN_REFRESHED")return;
  cloudSyncEpoch++;cloudSyncStates.clear();cloudSyncForced.clear();
  // Do not perform Supabase calls synchronously in its auth callback.
  setTimeout(()=>{cloudSyncRender();cloudSyncWake();},0);
});

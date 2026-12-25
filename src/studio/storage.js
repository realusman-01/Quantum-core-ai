// Small workspaces keep the original synchronous format. A large snapshot
// becomes authoritative only after IndexedDB commits and the pointer swaps.
// A transactionally committed recovery receipt covers navigation between them.
const WORKSPACE_RECEIPT="qc-studio-committed-head-v1",WORKSPACE_PENDING="qc_studio_snapshot_pending_v1";
let diskHead=null,largeKey=null,queuedRaw=null,inFlightRaw=null,writing=null,dbReady,workspaceDb;
function workspaceDatabase(){
  if(!dbReady)dbReady=new Promise((resolve,reject)=>{
    const req=indexedDB.open("qc-studio-local-v2",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("snapshots");
    req.onsuccess=()=>{workspaceDb=req.result;resolve(workspaceDb);};
    req.onerror=req.onblocked=()=>reject(Error("Cannot open project storage"));
  });
  return dbReady;
}
function snapshotIO(action,key,value){
  const transact=db=>new Promise((resolve,reject)=>{
    // Never start a write after a previously awaited database open has lost
    // ownership. Once started, snapshot and receipt commit atomically.
    if(action==="put"){
      requireWritableWorkspace();
      // The marker is only needed when migrating from synchronous storage.
      if(!largeKey)try{localStorage.setItem(WORKSPACE_PENDING,"1");}catch{}
    }
    const tx=db.transaction("snapshots",action==="get"?"readonly":"readwrite");
    const store=tx.objectStore("snapshots");
    const req=action==="put"?store.put(value,key):store[action](key);
    if(action==="put")store.put({base:diskHead,key},WORKSPACE_RECEIPT);
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error||Error("Storage transaction aborted"));
  });
  // If already open, begin the transaction synchronously during pagehide.
  // A browser may still abort an unfinished transaction; never claim it saved.
  return workspaceDb?transact(workspaceDb):workspaceDatabase().then(transact);
}
function publishSnapshot(key,raw){
  requireWritableWorkspace();
  const head=JSON.stringify({studioStorage:2,key});
  localStorage.setItem(STORE,head);
  diskHead=head;largeKey=key;storageBaseline=raw;
  try{localStorage.removeItem(WORKSPACE_PENDING);}catch{}
}
async function recoverCommittedSnapshot(){
  // Read-only tabs must not promote a journal. Exact base comparison protects
  // newer saves, including those from an older version without Web Locks.
  if(!writeOwner||(!largeKey&&!localStorage.getItem(WORKSPACE_PENDING)))return;
  const receipt=await snapshotIO("get",WORKSPACE_RECEIPT);
  if(!receipt||receipt.base!==diskHead||typeof receipt.key!=="string"||receipt.key===largeKey||receipt.key===WORKSPACE_RECEIPT)return;
  const raw=await snapshotIO("get",receipt.key);
  if(typeof raw!=="string"||!Array.isArray(JSON.parse(raw)))throw Error("Invalid workspace recovery snapshot");
  const previous=largeKey;
  publishSnapshot(receipt.key,raw);
  if(previous)snapshotIO("delete",previous).catch(()=>{});
}
async function drainSnapshots(){
  try{
    while(queuedRaw!==null){
      const raw=queuedRaw,key=crypto.randomUUID();
      queuedRaw=null;inFlightRaw=raw;
      await snapshotIO("put",key,raw);
      const previous=largeKey;
      // If pagehide released ownership, retain the committed receipt instead
      // of deleting the snapshot. The next owner may recover the exact base.
      publishSnapshot(key,raw);
      notifyDurableCloudSnapshot(raw);
      if(previous)snapshotIO("delete",previous).catch(()=>{});
    }
    if(!timer)$("save").textContent="● Saved locally";
  }catch(e){
    queuedRaw=null;
    if(writeOwner&&!storageConflict)blockWorkspace("Storage failed. Your last saved workspace is preserved. Download a recovery backup before reloading.");
  }finally{writing=null;inFlightRaw=null;}
}
async function flushWorkspace(){
  while(writing)await writing;
  requireWritableWorkspace();
}
function notifyDurableCloudSnapshot(raw){
  // Called only after the real durable write/pointer swap; never inspect unsaved editor text.
  queueMicrotask(()=>{try{if(typeof cloudSyncDurable==="function")cloudSyncDurable(raw);}catch{}});
}
function persistProjects(next=projects){
  requireWritableWorkspace();
  const raw=JSON.stringify(next);
  if(writing||raw!==storageBaseline){
    if(!largeKey&&!writing&&raw.length<4000000){
      try{localStorage.setItem(STORE,raw);diskHead=storageBaseline=raw;}
      catch(e){if(e.name!=="QuotaExceededError")throw e;}
    }
    if(writing||raw!==storageBaseline){
      if(!window.indexedDB)throw Error("Large project storage unavailable");
      queuedRaw=raw===inFlightRaw?null:raw;
      $("save").textContent="Saving…";
      if(!writing)writing=drainSnapshots();
    }
  }
  if(!writing&&storageBaseline===raw)notifyDurableCloudSnapshot(raw);
  try{if(project)localStorage.setItem(ACTIVE,project.id)}catch(e){}
}

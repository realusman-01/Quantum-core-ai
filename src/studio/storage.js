// Small workspaces keep the original synchronous format. A large snapshot
// becomes authoritative only after IndexedDB commits and the pointer swaps.
let diskHead=null,largeKey=null,queuedRaw=null,inFlightRaw=null,writing=null,dbReady;
function workspaceDatabase(){
  if(!dbReady)dbReady=new Promise((resolve,reject)=>{
    const req=indexedDB.open("qc-studio-local-v2",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("snapshots");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=req.onblocked=()=>reject(Error("Cannot open project storage"));
  });
  return dbReady;
}
async function snapshotIO(action,key,value){
  const db=await workspaceDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("snapshots",action==="get"?"readonly":"readwrite");
    const store=tx.objectStore("snapshots");
    const req=action==="put"?store.put(value,key):store[action](key);
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error||Error("Storage transaction aborted"));
  });
}
async function drainSnapshots(){
  try{
    while(queuedRaw!==null){
      const raw=queuedRaw,key=crypto.randomUUID();
      queuedRaw=null;inFlightRaw=raw;
      await snapshotIO("put",key,raw);
      try{
        requireWritableWorkspace();
        const head=JSON.stringify({studioStorage:2,key});
        localStorage.setItem(STORE,head);
        diskHead=head;
      }catch(e){snapshotIO("delete",key).catch(()=>{});throw e;}
      const previous=largeKey;
      largeKey=key;storageBaseline=raw;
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

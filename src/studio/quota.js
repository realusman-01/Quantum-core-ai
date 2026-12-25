// Serialize only the short read/CAS section for the same account on this
// instance. The database compare-and-swap is still authoritative across hosts.
const quotaWaiters=new Map();
async function withAccountQuota(id,signal,work){
  signal?.throwIfAborted();
  let waiting=quotaWaiters.get(id);
  if(!waiting){
    if(quotaWaiters.size>=1024)return false;
    waiting=new Set();
    quotaWaiters.set(id,waiting);
  }else{
    if(waiting.size>=31)return false;
    const ready=await new Promise(resolve=>{
      const done=ok=>{
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        waiting.delete(done);
        resolve(ok);
      };
      const cancel=()=>done(false);
      const timer=setTimeout(cancel,5000);
      signal?.addEventListener('abort',cancel,{once:true});
      waiting.add(done);
    });
    if(!ready)return false;
  }
  try{
    signal?.throwIfAborted();
    return await work();
  }finally{
    const next=waiting.values().next().value;
    if(next)next(true);
    else quotaWaiters.delete(id);
  }
}

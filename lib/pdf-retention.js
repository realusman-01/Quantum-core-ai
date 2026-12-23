import { timingSafeEqual } from 'node:crypto';

// Only uploads created after this policy is deployed in production get this marker.
// Existing quantum-pdfs/<timestamp>-... names are never eligible for cleanup.
export const PDF_RETENTION_DAYS=7;
export const PDF_RETENTION_MS=PDF_RETENTION_DAYS*86400000;
export const RETAINED_PDF_PREFIX='quantum-pdfs/ret7v1-';
const MARKED_PDF=/^quantum-pdfs\/ret7v1-(\d{13})-[A-Za-z0-9._-]{1,150}\.pdf$/;
const PAGE_LIMIT=500,MAX_PAGES=20,MAX_DELETES=1000,DELETE_BATCH=100;

export function pdfUploadPath(safeName,{now=Date.now(),production=false}={}) {
  return (production?RETAINED_PDF_PREFIX:'quantum-pdfs/')+now+'-'+safeName;
}
export function isExpiredRetainedPdf(blob,now=Date.now()) {
  if(!blob||typeof blob.pathname!=='string'||!Number.isFinite(now))return false;
  const marker=blob.pathname.match(MARKED_PDF);
  if(!marker)return false;
  const uploadedAt=blob.uploadedAt instanceof Date?blob.uploadedAt.getTime():typeof blob.uploadedAt==='string'?Date.parse(blob.uploadedAt):NaN;
  const namedAt=Number(marker[1]);const cutoff=now-PDF_RETENTION_MS;
  // Both independently recorded times must be old enough. Missing or invalid metadata fails closed.
  return namedAt>0&&Number.isFinite(uploadedAt)&&uploadedAt>0&&namedAt<=cutoff&&uploadedAt<=cutoff;
}
export async function cleanExpiredPdfs({listBlobs,deleteBlobs,now=Date.now()}) {
  if(!Number.isFinite(now))throw new Error('Invalid cleanup clock');
  const candidates=new Set(),seenCursors=new Set();let cursor,scanned=0,pages=0,hasMore=true,limited=false;
  // Collect candidates before deletion so a changing listing cannot skip later pages.
  while(hasMore&&pages<MAX_PAGES&&candidates.size<MAX_DELETES){
    const page=await listBlobs({prefix:RETAINED_PDF_PREFIX,limit:PAGE_LIMIT,...(cursor?{cursor}:{})});
    if(!page||!Array.isArray(page.blobs)||typeof page.hasMore!=='boolean')throw new Error('Invalid Blob listing');
    pages++;scanned+=page.blobs.length;
    for(const blob of page.blobs){
      if(isExpiredRetainedPdf(blob,now)){
        if(candidates.size>=MAX_DELETES){limited=true;break;}
        candidates.add(blob.pathname);
      }
    }
    hasMore=page.hasMore;
    if(hasMore){if(typeof page.cursor!=='string'||!page.cursor||seenCursors.has(page.cursor))throw new Error('Invalid Blob listing cursor');seenCursors.add(page.cursor);cursor=page.cursor;}
  }
  const eligible=[...candidates];let deleted=0;
  for(let i=0;i<eligible.length;i+=DELETE_BATCH){const batch=eligible.slice(i,i+DELETE_BATCH);await deleteBlobs(batch);deleted+=batch.length;}
  return {scanned,deleted,limited:limited||hasMore};
}
function permitted(auth,secret){
  if(typeof secret!=='string'||!secret)return false;
  const expected=Buffer.from('Bearer '+secret),actual=Buffer.from(auth||'');
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function createPdfCleanupHandler({listBlobs,deleteBlobs,env=()=>process.env,clock=()=>Date.now(),logger=console}){
  return async request=>{
    if(request.method!=='GET')return reply({ok:false,error:'Method not allowed.'},405);
    const config=env();
    if(!config.CRON_SECRET)return reply({ok:false,error:'Cleanup unavailable.'},503);
    if(!permitted(request.headers.get('authorization'),config.CRON_SECRET))return reply({ok:false,error:'Unauthorized.'},401);
    // Preview and development may share the production Blob token; never delete from them.
    if(config.VERCEL_ENV!=='production')return reply({ok:false,error:'Cleanup is production-only.'},403);
    try{
      const result=await cleanExpiredPdfs({listBlobs,deleteBlobs,now:clock()});
      logger.info('[PDF retention]',result);return reply({ok:true,...result});
    }catch{logger.error('[PDF retention] Cleanup failed; will retry on the next scheduled run.');return reply({ok:false,error:'Cleanup failed.'},503);}
  };
}

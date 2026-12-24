import { PDF_RETENTION_MS } from './pdf-retention.js';
import { createHmac, timingSafeEqual } from 'node:crypto';

const config = () => {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new HttpError(503, 'Service temporarily unavailable.');
  return { url, key };
};
export class HttpError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
export function header(req,name) {
  return typeof req.headers?.get==='function' ? (req.headers.get(name)||'') : (typeof req.headers?.[name.toLowerCase()]==='string' ? req.headers[name.toLowerCase()] : '');
}
export async function boundedFetch(url, options={}, timeout=8000) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeout);
  try { return await fetch(url,{...options,signal:controller.signal}); }
  catch { throw new HttpError(503,'Service temporarily unavailable. Please retry.'); }
  finally { clearTimeout(timer); }
}
const svcHeaders = key=>({apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'});
export function validGuestId(id) { return typeof id==='string' && /^[A-Za-z0-9_-]{12,180}$/.test(id); }
export async function endpointIdentity(req,guestId,{guestAllowed=true,anonymousAllowed=true}={}) {
  const auth=header(req,'authorization');
  if (auth) {
    const bearer=auth.match(/^Bearer\s+([^\s]+)$/i);
    if (!bearer || bearer[1].length>8192) throw new HttpError(401,'Invalid sign-in session.');
    const {url,key}=config();
    const result=await boundedFetch(url+'/auth/v1/user',{headers:{apikey:key,Authorization:'Bearer '+bearer[1]}});
    if (result.status===401||result.status===403) throw new HttpError(401,'Your sign-in session expired. Please sign in again.');
    if (!result.ok) throw new HttpError(503,'Could not verify sign-in session. Please retry.');
    const user=await result.json().catch(()=>null);
    if (!user || typeof user.id!=='string' || !user.id) throw new HttpError(401,'Invalid sign-in session.');
    if(!anonymousAllowed&&user.is_anonymous!==false)throw new HttpError(401,'Sign in with a verified account to run code.');
    const bans=await boundedFetch(url+'/rest/v1/blocked_users?select=ban_type,expires_at&user_id=eq.'+encodeURIComponent(user.id),{headers:svcHeaders(key)});
    if(!bans.ok) throw new HttpError(503,'Could not verify account status. Please retry.');
    const rows=await bans.json().catch(()=>null);
    if (!Array.isArray(rows)) throw new HttpError(503,'Could not verify account status. Please retry.');
    if(rows.some(x=>x.ban_type==='permanent'||(x.ban_type==='temporary'&&(!x.expires_at||Date.parse(x.expires_at)>Date.now())))) throw new HttpError(403,'This account is restricted.');
    return {kind:'user',id:user.id};
  }
  if (!guestAllowed) throw new HttpError(401,'Sign in with Google to continue.');
  if (!validGuestId(guestId)) throw new HttpError(400,'Guest session unavailable. Refresh the page and try again.');
  return {kind:'guest',id:guestId};
}
function signature(label,value,key) { return createHmac('sha256',key).update(label+'\0'+value).digest('hex'); }
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export async function consumeRateLimit(req,identity,scope,limit,{windowMs=86400000}={}) {
  if(!/^[A-Za-z0-9_-]{1,32}$/.test(scope)||!Number.isInteger(limit)||limit<1)throw new HttpError(503,'Service temporarily unavailable.');
  const {url,key}=config();
  // Vercel supplies this header; absent it, share an anonymous bucket (fail safe).
  const ip=header(req,'x-vercel-forwarded-for').split(',')[0].trim().slice(0,128)||'unknown';
  const subject=identity?.kind==='user'?'user:'+identity.id:'guest-ip:'+ip;
  const bucket='aux_'+scope+'_'+Math.floor(Date.now()/windowMs)+'_'+signature('quota',subject,key);
  const response=await boundedFetch(url+'/rest/v1/rpc/consume_guest_message',{method:'POST',headers:svcHeaders(key),body:JSON.stringify({p_guest_id:bucket})});
  const count=response.ok?await response.json().catch(()=>null):null;
  if(!Number.isInteger(count)||count<1)throw new HttpError(503,'Could not verify request quota. Please retry.');
  if(count>limit)throw new HttpError(429,'Request limit reached. Please try again later.');
}
const PDF_PATH=/^quantum-pdfs\/[A-Za-z0-9._-]{1,180}\.pdf$/i;
export function signPdfReference(pathname,identity,{now=Date.now(),ttl=PDF_RETENTION_MS}={}) {
  if(!PDF_PATH.test(pathname))throw new HttpError(503,'Could not create PDF reference.');
  const {key}=config();const expiry=Math.floor((now+ttl)/1000);
  return expiry+'.'+signature('pdf-ref-v1',JSON.stringify([pathname,identity.kind,identity.id,expiry]),key);
}
export function verifyPdfReference(reference,pathname,identity,{now=Date.now()}={}) {
  if(typeof pathname!=='string'||!PDF_PATH.test(pathname)||typeof reference!=='string'||!identity||!['guest','user'].includes(identity.kind)||typeof identity.id!=='string'||!identity.id) return false;
  const m=reference.match(/^(\d{10})\.([0-9a-f]{64})$/);if(!m||Number(m[1])*1000<=now) return false;
  try {const {key}=config(); return same(m[2],signature('pdf-ref-v1',JSON.stringify([pathname,identity.kind,identity.id,Number(m[1])]),key));} catch{return false;}
}
export function safeError(error) { return error instanceof HttpError ? {status:error.status,message:error.message}:{status:503,message:'Service temporarily unavailable. Please retry.'}; }

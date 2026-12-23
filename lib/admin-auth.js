import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = '__Host-qc_admin';
const MAX_AGE = 30 * 60;
const MINUTE = 60 * 1000;

function config() {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.SUPABASE_SECRET_KEY;
  if (!password || !secret) throw new Error('Admin authentication is not configured.');
  // Changing either underlying secret invalidates outstanding sessions.
  const signingKey = createHmac('sha256', secret).update('quantum-admin:v1\0').update(password).digest();
  return { password, signingKey };
}

export function isSameOrigin(req) {
  const origin = req.headers?.origin;
  const site = req.headers?.['sec-fetch-site'];
  if (site === 'cross-site') return false;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers?.host; } catch { return false; }
}

export function parseBody(req) {
  let value = req.body;
  if (typeof value === 'string') value = JSON.parse(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid request body.');
  return value;
}

export function noStore(res) {
  res.setHeader('Cache-Control','no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
}

export function verifyPassword(candidate) {
  if (typeof candidate !== 'string' || candidate.length > 1024) return false;
  const { password } = config();
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(candidate),hash(password));
}

function sign(value, key) {
  return createHmac('sha256', key).update(value).digest('base64url');
}

export function issueAdminSession(res, now = Date.now()) {
  const {signingKey} = config();
  const expires = Math.floor(now / 1000) + MAX_AGE;
  const body = 'v1.' + expires + '.' + randomBytes(24).toString('base64url');
  const token = body + '.' + sign(body,signingKey);
  res.setHeader('Set-Cookie',COOKIE_NAME+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+MAX_AGE);
}

export function clearAdminSession(res) {
  res.setHeader('Set-Cookie',COOKIE_NAME+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
}

export function hasAdminSession(req, now = Date.now()) {
  try {
    const {signingKey} = config();
    const cookie = String(req.headers?.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE_NAME+'='));
    if (!cookie) return false;
    const token = cookie.slice(COOKIE_NAME.length+1);
    const parts = token.split('.');
    if (parts.length!==4 || parts[0]!=='v1' || !/^\d{10,12}$/.test(parts[1]) || !/^[A-Za-z0-9_-]{32}$/.test(parts[2]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[3])) return false;
    const expiry=Number(parts[1]), current=Math.floor(now/1000);
    if (!Number.isSafeInteger(expiry) || expiry<=current || expiry>current+MAX_AGE) return false;
    const expected=Buffer.from(sign(parts.slice(0,3).join('.'),signingKey),'base64url'), provided=Buffer.from(parts[3],'base64url');
    return provided.length===expected.length && timingSafeEqual(expected,provided);
  } catch { return false; }
}

export async function adminDatabase(path,{method='GET',body,prefer}={}) {
  const base=process.env.SUPABASE_URL, key=process.env.SUPABASE_SECRET_KEY;
  if(!base||!key)throw new Error('Database service is not configured.');
  const headers={apikey:key,Authorization:'Bearer '+key,Accept:'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(prefer)headers.Prefer=prefer;
  const res=await fetch(base.replace(/\/$/,'')+'/rest/v1/'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  if(!res.ok){console.warn('[Quantum Admin] Database operation failed:',res.status);throw new Error('Database operation failed. Please retry.');}
  if(res.status===204)return null;
  const raw=await res.text();if(!raw)return null;
  try{return JSON.parse(raw)}catch{throw new Error('Database returned an invalid response.');}
}

export async function allowAdminLogin(req, now=Date.now()) {
  const {signingKey} = config();
  // Vercel sets the forwarded client IP; hash it before persisting any rate-limit key.
  const ip=String(req.headers?.['x-vercel-forwarded-for']||req.headers?.['x-forwarded-for']||'unknown').split(',')[0].trim().slice(0,100);
  const slot=Math.floor(now/(15*MINUTE));
  const key='admin_login_'+slot+'_'+createHmac('sha256',signingKey).update(ip).digest('hex').slice(0,40);
  const globalKey='admin_login_global_'+slot;
  const [perIP, global]=await Promise.all([key,globalKey].map(p_guest_id=>adminDatabase('rpc/consume_guest_message',{method:'POST',body:{p_guest_id}})));
  if(!Number.isInteger(Number(perIP))||!Number.isInteger(Number(global))||Number(perIP)<1||Number(global)<1)throw new Error('Could not verify login protection.');
  return Number(perIP)<=10&&Number(global)<=100;
}

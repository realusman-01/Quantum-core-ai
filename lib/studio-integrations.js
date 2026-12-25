import {createHash,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {HttpError,consumeRateLimit} from './endpoint-security.js';
import {adapter as supabase} from './integrations/supabase.js';
import {adapter as sentry} from './integrations/sentry.js';
import {adapter as figma} from './integrations/figma.js';
import {adapter as cloudflare} from './integrations/cloudflare.js';
const BASE='https://quantum-core-ai.vercel.app';
const providers=new Map([supabase,sentry,figma,cloudflare].map(a=>[a.id,a]));
const destinations={supabase:['https://api.supabase.com','/v1/oauth/authorize'],sentry:['https://sentry.io','/oauth/authorize/'],figma:['https://www.figma.com','/oauth'],cloudflare:['https://dash.cloudflare.com','/oauth2/auth']};
const MAX_SESSION_SECONDS=3600, MAX_COOKIE=3650;
const fail=(status,message)=>new HttpError(status,message);
const tokenPattern=/^[\x21-\x7e]{1,2500}$/;
const secret=()=>process.env.STUDIO_INTEGRATIONS_SESSION_SECRET||process.env.GITHUB_SESSION_SECRET||'';
const configured=a=>secret().length>=32&&a?.configured()===true;
// Sentry's organization consent is temporarily unavailable. Enable new
// authorizations only after a successful provider-side QA check; existing
// owner-bound sessions and all other providers remain unaffected.
const authorizationPaused=a=>a.id==='sentry'&&process.env.SENTRY_STUDIO_AUTHORIZATION_ENABLED!=='true';
const pausedMessage='Sentry connection is temporarily unavailable due to a provider authorization issue.';
const cookieName=(id,kind)=>'__Host-qc_integ_'+id+'_'+kind;
const cookie=(name,value,ttl)=>name+'='+value+'; Path=/; Max-Age='+ttl+'; HttpOnly; Secure; SameSite=Lax';
const readCookies=req=>Object.fromEntries((req.headers.get('cookie')||'').split(';').map(x=>{const i=x.indexOf('=');return i<0?['','']:[x.slice(0,i).trim(),x.slice(i+1).trim()];}));
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers}});
const redirect=(id,status,cookies=[])=>{const headers=new Headers({'Location':'/studio.html?integration='+encodeURIComponent(id)+'&integrationStatus='+encodeURIComponent(status),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});for(const c of cookies)headers.append('Set-Cookie',c);return new Response(null,{status:303,headers});};
const random=()=>randomBytes(32).toString('base64url');
const key=id=>{if(secret().length<32)throw fail(503,'Account integrations are not configured yet.');return createHash('sha256').update('quantum-studio-integrations/v1\0'+id+'\0'+secret()).digest();};
const same=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
function seal(id,v){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(id),iv);c.setAAD(Buffer.from(id));const bytes=Buffer.concat([c.update(JSON.stringify(v),'utf8'),c.final()]);const value=[iv,c.getAuthTag(),bytes].map(b=>b.toString('base64url')).join('.');if(value.length>MAX_COOKIE)throw fail(413,'The provider session exceeds the safe size limit.');return value;}
function open(id,value){try{if(typeof value!=='string'||value.length>MAX_COOKIE)return null;const pieces=value.split('.');if(pieces.length!==3||pieces.some(x=>!x||!/^[A-Za-z0-9_-]+$/.test(x)))return null;const [iv,tag,data]=pieces.map(x=>Buffer.from(x,'base64url'));if([iv,tag,data].some((b,i)=>b.toString('base64url')!==pieces[i])||iv.length!==12||tag.length!==16)return null;const d=createDecipheriv('aes-256-gcm',key(id),iv);d.setAAD(Buffer.from(id));d.setAuthTag(tag);const res=JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));return res?.provider===id&&Number.isSafeInteger(res.exp)&&res.exp>Date.now()?res:null;}catch{return null;}}
function session(req,a,owner){const s=open(a.id,readCookies(req)[cookieName(a.id,'session')]);return configured(a)&&s?.kind==='session'&&s.owner===owner&&typeof s.sid==='string'&&typeof s.token==='string'&&tokenPattern.test(s.token)?s:null;}
const callback=id=>BASE+'/api/github?provider='+id;
const safeText=(text,limit=180)=>String(typeof text==='string'?text:'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,limit);
const credentialLine=/(?:\b(?:authorization|password|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|private[_ -]?key)\s*[:=]|\bBearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|sb_secret_[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,}))/i;
const clean=(value,limit)=>credentialLine.test(String(value||''))?'[Potential credential omitted]':safeText(value,limit);
function selectionLocator(value){if(value==null)return '';if(typeof value!=='string'||value.length>350||/[\x00-\x1f\x7f]/.test(value))throw fail(400,'Invalid integration locator.');return value.trim();}
function validateResult(a,details){
 if(!details||typeof details.title!=='string'||!Array.isArray(details.lines))throw fail(502,'The provider did not return a valid overview.');
 let available=2800;const lines=[];for(const line of details.lines.slice(0,50)){if(typeof line!=='string')continue;const value=clean(line,220);if(value.length+1>available)break;lines.push(value);available-=value.length+1;}
 return {title:clean(details.title,180)||a.label,lines,note:'Read-only metadata. Not automatically sent to AI. Open the provider dashboard for full details.'};
}
function makeSession(a,owner,result){const token=result?.accessToken;const expires=Number(result?.expiresIn);if(typeof token!=='string'||!tokenPattern.test(token)||!Number.isFinite(expires)||expires<1)throw fail(403,'The provider did not issue a valid expiring access token.');const binding=result.binding??null;if(binding!==null&&(typeof binding!=='object'||Array.isArray(binding)||JSON.stringify(binding).length>1200))throw fail(403,'The provider returned an unsupported authorization scope.');const ttl=Math.min(MAX_SESSION_SECONDS,Math.floor(expires));return {ttl,value:seal(a.id,{kind:'session',provider:a.id,owner,sid:random(),token,binding,exp:Date.now()+ttl*1000})};}
function authUrl(a,params){const u=new URL(a.authorize(params)),expected=destinations[a.id];if(!expected||u.origin!==expected[0]||u.pathname!==expected[1]||u.username||u.password||u.hash||u.searchParams.get('state')!==params.state)throw fail(503,'The provider authorization destination is unavailable.');return u.href;}
export const isStudioIntegrationProvider=id=>providers.has(id);
export async function studioIntegrationCallback(req){
 const u=new URL(req.url),id=u.searchParams.get('provider'),a=providers.get(id);if(!a)return json({error:'Unknown integration.'},404);
 const clear=cookie(cookieName(id,'oauth'),'',0);
 if(u.origin!==BASE||!configured(a)||a.authKind!=='oauth')return redirect(id,'unavailable',[clear]);
 if(authorizationPaused(a))return redirect(id,'provider-paused',[clear]);
 const state=u.searchParams.get('state'),code=u.searchParams.get('code'),s=open(id,readCookies(req)[cookieName(id,'oauth')]);
 if(!s||s.kind!=='oauth'||typeof s.owner!=='string'||!s.owner||!same(s.state,state)||u.searchParams.getAll('state').length!==1||u.searchParams.getAll('code').length!==1||typeof code!=='string'||!code||code.length>2048||u.searchParams.has('error'))return redirect(id,'authorization-failed',[clear]);
 try{const result=await a.exchange({code,redirectUri:callback(id),verifier:s.verifier,installationId:u.searchParams.get('installationId'),orgSlug:u.searchParams.get('orgSlug')});const created=makeSession(a,s.owner,result);return redirect(id,'connected',[clear,cookie(cookieName(id,'session'),created.value,created.ttl)]);}catch{return redirect(id,'authorization-failed',[clear]);}
}
export async function studioIntegrationAction(req,identity,body){
 const action=body?.action;if(!['integration_catalog','integration_authorize','integration_disconnect','integration_list','integration_inspect'].includes(action))throw fail(400,'Unknown integration operation.');
 if(identity?.kind!=='user'||typeof identity.id!=='string')throw fail(401,'Sign in to use account integrations.');
 if(new URL(req.url).origin!==BASE)throw fail(403,'Account integrations are available only in production.');
 if(action==='integration_catalog')return json({providers:[...providers.values()].map(a=>({id:a.id,label:a.label,description:a.description,configured:configured(a),connected:Boolean(session(req,a,identity.id)),authorizationPaused:authorizationPaused(a),authKind:a.authKind,locatorLabel:a.locatorLabel||null,locatorPlaceholder:a.locatorPlaceholder||null,locatorRequired:a.locatorRequired===true||a.id==='figma'}))});
 const a=providers.get(body.provider);if(!a)throw fail(400,'Unknown integration.');
 if(action==='integration_disconnect'){const h=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});h.append('Set-Cookie',cookie(cookieName(a.id,'session'),'',0));h.append('Set-Cookie',cookie(cookieName(a.id,'oauth'),'',0));return Response.json({connected:false},{headers:h});}
 if(!configured(a))throw fail(503,'This integration is awaiting the app owner’s read-only authorization setup.');
 if(action==='integration_authorize'){
  if(authorizationPaused(a))throw fail(503,pausedMessage);
  if(a.authKind!=='oauth')throw fail(503,'Browser authorization is not available for this provider.');
  await consumeRateLimit(req,identity,'studio_integrations_oauth',12);
  const state=random(),verifier=random(),challenge=createHash('sha256').update(verifier).digest('base64url');
  const authorizeUrl=authUrl(a,{redirectUri:callback(a.id),state,challenge});
  const value=seal(a.id,{kind:'oauth',provider:a.id,owner:identity.id,state,verifier,exp:Date.now()+10*60000});
  return json({authorizeUrl},200,{'Set-Cookie':cookie(cookieName(a.id,'oauth'),value,600)});
 }
 const s=session(req,a,identity.id);if(!s)throw fail(401,'Connect this account to Studio again.');
 await consumeRateLimit(req,identity,'studio_integrations_read',60);
 try{
  if(action==='integration_list'){
   const locator=selectionLocator(body.locator),rows=await a.list({accessToken:s.token,locator,binding:s.binding});
   if(!Array.isArray(rows))throw fail(502,'Invalid provider resource list.');
   const resources=[];const seen=new Set();for(const row of rows.slice(0,40)){if(typeof row?.id!=='string'||!row.id||row.id.length>220||seen.has(row.id)||typeof row.label!=='string')continue;seen.add(row.id);resources.push({label:clean(row.label,160)||a.label,detail:clean(row.detail,180),ref:seal(a.id,{kind:'resource',provider:a.id,owner:s.owner,sid:s.sid,id:row.id,locator,exp:Math.min(s.exp,Date.now()+15*60000)})});}return json({resources});
  }
  const ref=open(a.id,body.ref);if(!ref||ref.kind!=='resource'||ref.owner!==s.owner||ref.sid!==s.sid||typeof ref.id!=='string')throw fail(403,'Select an authorized resource again.');
  const details=await a.inspect({accessToken:s.token,id:ref.id,locator:ref.locator,binding:s.binding});return json(validateResult(a,details));
 }catch(error){const status=[400,401,403,404,413,429,502,503].includes(error?.status)?error.status:502;const messages={400:'Invalid resource selection. Check the provider instructions.',401:'Provider authorization expired. Reconnect.',403:'Provider read access is unavailable. Check the authorized resources and scopes.',404:'The selected resource is unavailable or no longer authorized.',413:'Provider response exceeds safe limits.',429:'Provider rate limit reached. Try again later.',502:'The provider could not complete this read-only request.',503:'Provider unavailable. Try again later.'};throw fail(status,error instanceof HttpError?(clean(error.message,200)||messages[status]):messages[status]);}
}

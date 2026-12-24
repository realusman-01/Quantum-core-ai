import {HttpError} from '../endpoint-security.js';
// Cloudflare self-managed OAuth (June 2026), read-only zone/DNS metadata.
// App-owner registration must allow exactly Zone Read and DNS Read.
const AUTHORIZE='https://dash.cloudflare.com/oauth2/auth';
const TOKEN='https://dash.cloudflare.com/oauth2/token';
const API='https://api.cloudflare.com/client/v4';
const SCOPES=Object.freeze(['zone.read','dns.read']);
const ZONE_LIMIT=50, DNS_LIMIT=30, READ_LIMIT=2*1024*1024;
const err=(message,status=400)=>new HttpError(status,message);
const ID=/^[a-f0-9]{32}$/i;
const OAUTH_VALUE=/^[A-Za-z0-9._~+/-]{16,2000}={0,2}$/;
const PKCE=/^[A-Za-z0-9_-]{43}$/;
const VERIFIER=/^[A-Za-z0-9._~-]{43,128}$/;
const OAUTH_STATE=/^[A-Za-z0-9._~-]{16,300}$/;
const CONTROL=/[\x00-\x20\x7f]/;
const ZONE_STATUS=new Set(['active','pending','initializing','moved','deactivated','deleted']);
const DNS_TYPES=new Set(['A','AAAA','CAA','CERT','CNAME','DNSKEY','DS','HTTPS','LOC','MX','NAPTR','NS','OPENPGPKEY','PTR','SMIMEA','SRV','SSHFP','SVCB','TLSA','URI']);
function config(){
 const id=process.env.STUDIO_CLOUDFLARE_CLIENT_ID;
 const secret=process.env.STUDIO_CLOUDFLARE_CLIENT_SECRET;
 return typeof id==='string'&&/^[A-Za-z0-9._~-]{8,160}$/.test(id)&&typeof secret==='string'&&/^[\x21-\x7e]{16,512}$/.test(secret)?{id,secret}:null;
}
function safeCallback(value){
 if(typeof value!=='string'||value.length>500)throw err('Invalid Cloudflare callback configuration.',500);
 let u;try{u=new URL(value);}catch{throw err('Invalid Cloudflare callback configuration.',500);}
 if(u.origin!=='https://quantum-core-ai.vercel.app'||!u.pathname.startsWith('/api/')||u.username||u.password||u.hash)throw err('Invalid Cloudflare callback configuration.',500);
 return value;
}
function exactScope(value){
 if(typeof value!=='string'||value.length>200)return false;
 const values=value.trim().split(/\s+/);
 return values.length===SCOPES.length&&SCOPES.every(s=>values.includes(s));
}
function tokenOk(token){return typeof token==='string'&&OAUTH_VALUE.test(token);}
function domain(value,record=false){
 // Cloudflare reports punycode record names. No raw HTML, URLs, IP addresses,
 // control characters, free-form descriptions, or record content.
 if(typeof value!=='string'||value.length<3||value.length>253||CONTROL.test(value))return null;
 const name=value.toLowerCase();
 // DNS names can accidentally embed literal addresses or token-shaped labels.
 // Exclude such labels even though record values are never requested for display.
 if(/(?:^|\.)(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?:\.|$)/.test(name)||/(?:cfk_|cfat_|cfut_|cfoat_|sb_secret_|github_pat_|ghp_|sk-)[a-z0-9_-]{16,}/i.test(name))return null;
 const parts=name.split('.');
 if(parts.length<2||!/[a-z]/.test(parts.at(-1)))return null;
 const rule=record?/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/:/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
 if(parts.some((p,i)=>record&&i===0&&p==='*'?false:!rule.test(p)))return null;
 return name;
}
function locatorName(locator){
 if(locator==null||locator==='')return null;
 if(typeof locator!=='string'||locator.length>253)throw err('Enter an exact Cloudflare zone domain.');
 const clean=locator.trim();
 if(!clean)return null;
 const name=domain(clean);
 if(!name)throw err('Enter an exact Cloudflare zone domain (example.com), not a URL.');
 return name;
}
function status(v){return ZONE_STATUS.has(v)?v:'unknown';}
async function cappedJson(response,limit=READ_LIMIT){
 if(!response?.body?.getReader)throw err('Cloudflare returned an invalid response.',502);
 const header=response.headers?.get('content-length');
 if(header&&+header>limit){try{void response.body.cancel().catch(()=>{});}catch{}throw err('Cloudflare response exceeds the inspection limit.',502);}
 const reader=response.body.getReader();
 const chunks=[];let size=0;
 try{
  for(;;){
   const part=await reader.read();if(part.done)break;
   size+=part.value?.byteLength||0;
   if(size>limit){void reader.cancel().catch(()=>{});throw err('Cloudflare response exceeds the inspection limit.',502);}
   chunks.push(part.value);
  }
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch(e){if(e?.status===502)throw e;throw err('Cloudflare returned an invalid response.',502);}
 finally{try{reader.releaseLock();}catch{}}
}
async function send(url,options,fetchImpl){
 try{return await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});}
 catch{throw err('Cloudflare is unavailable. Try again shortly.',502);}
}
async function read(path,query,accessToken,fetchImpl){
 if(!tokenOk(accessToken))throw err('Connect Cloudflare again.',401);
 const url=new URL(API+path);
 for(const [k,v] of Object.entries(query))if(v!==null&&v!==undefined)url.searchParams.set(k,String(v));
 const response=await send(url.href,{method:'GET',headers:{Authorization:'Bearer '+accessToken,Accept:'application/json'}},fetchImpl);
 if(!response.ok){try{void response.body?.cancel().catch(()=>{});}catch{}throw err('Cloudflare access or capacity is unavailable. Check the authorized account or reconnect.',[401,403,404,429].includes(response.status)?response.status:502);}
 const data=await cappedJson(response);
 if(data?.success!==true||!Array.isArray(data.result))throw err('Cloudflare returned an invalid read response.',502);
 return data;
}
async function zones({accessToken,locator,fetchImpl=globalThis.fetch}){
 const name=locatorName(locator);
 const data=await read('/zones',{page:1,per_page:ZONE_LIMIT,name,order:'name',direction:'asc'},accessToken,fetchImpl);
 const rows=[];const seen=new Set();
 for(const z of data.result.slice(0,ZONE_LIMIT)){
  if(typeof z?.id!=='string'||!ID.test(z.id))continue;
  const d=domain(z.name),id=z.id.toLowerCase();
  if(!d||name&&d!==name||seen.has(id))continue;
  seen.add(id);rows.push({id,label:d,detail:'Zone status: '+status(z.status)});
 }
 return rows;
}
async function inspect({accessToken,id,locator,fetchImpl=globalThis.fetch}){
 if(typeof id!=='string'||!ID.test(id))throw err('Select an authorized Cloudflare zone.',403);
 // Recheck membership on every inspection; no caller-supplied IDs or
 // previously selected listing may authorize access after account revocation.
 const selected=(await zones({accessToken,locator,fetchImpl})).find(z=>z.id===id.toLowerCase());
 if(!selected)throw err('Select an authorized Cloudflare zone again.',403);
 const lines=[selected.detail,'Read-only zone overview. DNS values, TXT records, comments and account details are omitted.'];
 let records;
 try{records=await read('/zones/'+selected.id+'/dns_records',{page:1,per_page:DNS_LIMIT,order:'name',direction:'asc'},accessToken,fetchImpl);}
 catch(e){
  // DNS read may be unavailable even when zone listing works. Distinguish
  // permission denial from an empty DNS zone; never attempt broader scopes.
  if(e?.status!==403)throw e;
  lines.push('DNS overview unavailable: Cloudflare did not authorize DNS records for this zone.');
  return {title:selected.label,lines};
 }
 const total=records.result_info?.total_count;
 if(Number.isSafeInteger(total)&&total>=0&&total<=1000000000)lines.push('Reported DNS record count: '+total+'.');
 lines.push('Showing safe metadata from the first '+Math.min(records.result.length,DNS_LIMIT)+' DNS records (up to '+DNS_LIMIT+').');
 for(const row of records.result.slice(0,DNS_LIMIT)){
  const d=domain(row?.name,true);
  // Reject unexpected out-of-zone names and all TXT records (no TXT names
  // or text can leak into the preview). Only a fixed record type and proxy flag.
  if(!d||d!==selected.label&&!d.endsWith('.'+selected.label)||!DNS_TYPES.has(row?.type))continue;
  let state='proxy not reported';
  if(row.proxiable===false)state='not proxiable';
  else if(row.proxied===true)state='proxied';
  else if(row.proxied===false)state='DNS only';
  lines.push(row.type+' '+d+' ('+state+')');
 }
 if(records.result.length===0)lines.push('Cloudflare returned no DNS records.');
 else if(!lines.some(line=>line.match(/^(?:A|AAAA|CAA|CERT|CNAME|DNSKEY|DS|HTTPS|LOC|MX|NAPTR|NS|OPENPGPKEY|PTR|SMIMEA|SRV|SSHFP|SVCB|TLSA|URI) /)))lines.push('No displayable DNS metadata in this bounded result.');
 return {title:selected.label,lines};
}
export const adapter=Object.freeze({
 id:'cloudflare',label:'Cloudflare',
 description:'Inspect authorized domains and bounded read-only DNS metadata; no DNS values or changes.',
 setupUrl:'https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/',
 authKind:'oauth',
 locatorLabel:'Exact zone domain (optional)',
 locatorPlaceholder:'example.com',
 configured:()=>Boolean(config()),
 authorize({redirectUri,state,challenge}){
  const c=config();if(!c)throw err('Cloudflare connection is awaiting owner setup.',503);
  if(typeof state!=='string'||!OAUTH_STATE.test(state)||typeof challenge!=='string'||!PKCE.test(challenge))throw err('Invalid Cloudflare OAuth state.',400);
  const url=new URL(AUTHORIZE);
  url.search=new URLSearchParams({response_type:'code',client_id:c.id,redirect_uri:safeCallback(redirectUri),scope:SCOPES.join(' '),state,code_challenge:challenge,code_challenge_method:'S256'}).toString();
  return url.href;
 },
 async exchange({code,redirectUri,verifier,fetchImpl=globalThis.fetch}){
  const c=config();if(!c)throw err('Cloudflare connection is awaiting owner setup.',503);
  if(typeof code!=='string'||!code||code.length>512||CONTROL.test(code)||typeof verifier!=='string'||!VERIFIER.test(verifier))throw err('Invalid Cloudflare authorization code.',403);
  const body=new URLSearchParams({grant_type:'authorization_code',code,client_id:c.id,client_secret:c.secret,redirect_uri:safeCallback(redirectUri),code_verifier:verifier});
  const response=await send(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body},fetchImpl);
  if(!response.ok){try{void response.body?.cancel().catch(()=>{});}catch{}throw err('Cloudflare authorization failed or expired. Reconnect.',response.status===429?429:403);}
  const data=await cappedJson(response,65536);
  // Fail closed on absent or expanded grant. Do not retain any refresh token.
  // Session is capped to one hour even if upstream advertises a longer token.
  if(!exactScope(data?.scope)||typeof data?.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||!tokenOk(data.access_token)||!Number.isSafeInteger(Number(data.expires_in))||Number(data.expires_in)<=0)throw err('Cloudflare did not return the exact read-only OAuth grant.',403);
  return {accessToken:data.access_token,expiresIn:Math.min(3600,Number(data.expires_in))};
 },
 list:zones,inspect
});

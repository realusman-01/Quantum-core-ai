import { HttpError } from '../endpoint-security.js';

// Platform Management OAuth, not Supabase Auth for individual application users.
// The integration intentionally exposes only two fixed, read-only GET routes.
const API = 'https://api.supabase.com';
const NEEDED = new Set(['projects:read', 'database:read']);
const projectRef = val => typeof val === 'string' && /^[a-z]{20}$/.test(val);
const identifier = val => typeof val === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(val);
const object = val => val && typeof val === 'object' && !Array.isArray(val);
const own = (obj,key) => object(obj) && Object.hasOwn(obj,key) ? obj[key] : undefined;
const err = (status,message) => new HttpError(status,message);
const credential = /(?:sb_secret_|sbp_|sbp_fc|eyJ[A-Za-z0-9_-]{15,}|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{12,}|sk-[A-Za-z0-9_-]{12,}|-----BEGIN|https?:\/\/|postgres(?:ql)?:\/\/|\bBearer\s|\b(?:password|token|api[_ -]?key|secret)\s*[:=])/i;
const redact = value => credential.test(value);
function safeLabel(value, fallback='Supabase project') {
  if(typeof value !== 'string' || redact(value)) return fallback;
  return value.replace(/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069<>]/g,' ').trim().slice(0,90)||fallback;
}
function config() {
  const { STUDIO_SUPABASE_CLIENT_ID: id, STUDIO_SUPABASE_CLIENT_SECRET: secret } = process.env;
  if(typeof id !== 'string'||! /^[A-Za-z0-9_-]{10,160}$/.test(id)||typeof secret!=='string'||secret.length<16||secret.length>512||/[^\x21-\x7e]|:/.test(secret)) return null;
  return {id,secret};
}
function requireConfig() {
  const cfg=config();
  if(!cfg) throw err(503,'Supabase connection is awaiting the app owner’s OAuth setup.');
  return cfg;
}
function validateCallback(redirectUri) {
  // The caller supplies the single, server-controlled production callback URL.
  let u;
  try {u=new URL(redirectUri);}catch{throw err(400,'Invalid Supabase authorization callback.');}
  if(u.origin!=='https://quantum-core-ai.vercel.app'||u.username||u.password||u.hash||typeof redirectUri!=='string'||redirectUri.length>250||!u.pathname.startsWith('/api/'))throw err(400,'Invalid Supabase authorization callback.');
  return redirectUri;
}
const validToken = t => typeof t==='string' && t.length>=16 && t.length<=2400 && /^\S+$/.test(t) && /^[\x21-\x7e]+$/.test(t);
function activeToken(token) {
  if(!validToken(token)) throw err(401,'Reconnect Supabase to continue.');
  return token;
}
async function boundedJson(path, options, limit) {
  // Relative paths are constructed by fixed route callers only, with validated project refs.
  let res;
  const fail=()=>err(502,'Supabase returned unavailable or oversized metadata.');
  try {res=await fetch(API+path,{...options,redirect:'error',signal:AbortSignal.timeout(14000)});}catch{throw fail();}
  if(!res.ok) {
    try { await res.body?.cancel(); } catch {}
    const status=[401,403,404,429].includes(res.status)?res.status:502;
    throw err(status,status===429?'Supabase request limit reached. Try again later.':status===401||status===403?'Supabase access is unavailable. Reconnect with only the required read permissions.':'Supabase metadata is unavailable for this project.');
  }
  const size=Number(res.headers.get('content-length')||0);
  if(size>limit||!res.body){try{await res.body?.cancel();}catch{}throw fail();}
  const reader=res.body.getReader(); const chunks=[];let bytes=0;
  try {
    while(true){const {value,done}=await reader.read(); if(done)break;bytes+=value.byteLength;if(bytes>limit){await reader.cancel();throw fail();}chunks.push(Buffer.from(value));}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }catch{throw fail();}finally{try{reader.releaseLock();}catch{}}
}
function read(path,token,limit) {
  return boundedJson(path,{method:'GET',headers:{Authorization:'Bearer '+activeToken(token),Accept:'application/json'}},limit);
}
const statusNames = new Set(['INACTIVE','ACTIVE_HEALTHY','ACTIVE_UNHEALTHY','COMING_UP','UNKNOWN','GOING_DOWN','INIT_FAILED','REMOVED','RESTORING','UPGRADING','PAUSING','RESTORE_FAILED','RESTARTING','PAUSE_FAILED','RESIZING','PROMOTING','RIGHTSIZING']);
function projectInfo(p) {
  const region=typeof p.region==='string'&&/^[a-z]{2}-[a-z]{2,16}-\d$/.test(p.region)?p.region:'Region unspecified';
  const status=statusNames.has(p.status)?p.status:'UNKNOWN';
  return {id:p.ref,label:safeLabel(p.name),detail:`${region} · ${status}`};
}
function projectBinding(binding) {
  if(!object(binding)||!Array.isArray(binding.projectRefs)||!binding.projectRefs.length||binding.projectRefs.length>10||!binding.projectRefs.every(projectRef)||new Set(binding.projectRefs).size!==binding.projectRefs.length)throw err(403,'Reconnect Supabase and select specific projects.');
  return new Set(binding.projectRefs);
}
async function grantedProjects(token, locator, binding) {
  const allowed=projectBinding(binding);
  if(locator!==undefined&&locator!==null&&locator!==''&&!projectRef(locator))throw err(400,'Invalid Supabase project reference.');
  const response=await read('/v1/projects',token,1024*1024);
  if(!Array.isArray(response))throw err(502,'Supabase returned an invalid project list.');
  const seen=new Set(),projects=[];
  for(const p of response){if(!object(p)||!projectRef(p.ref)||!allowed.has(p.ref)||seen.has(p.ref)||locator&&locator!==p.ref)continue;seen.add(p.ref);projects.push(projectInfo(p));if(projects.length===50)break;}
  return projects;
}
const types=new Set(['string','number','integer','boolean','object','array','null']);
const formats=new Set(['uuid','date','date-time','time','int32','int64','float','double','byte','binary']);
function propertyType(p) {
  // Fixed vocabulary only; descriptions, defaults, enum values, examples, refs
  // and vendor extensions might carry data or instructions and are never returned.
  const t=own(p,'type'), f=own(p,'format');
  return types.has(t)?t+(formats.has(f)?` (${f})`:''):'unspecified type';
}
function summarizePublicSpec(spec) {
  if(!object(spec)||!object(spec.paths))throw err(502,'Supabase did not return supported public schema metadata.');
  const defs=object(spec.definitions)?spec.definitions:own(own(spec,'components'),'schemas');
  if(defs!==undefined&&!object(defs))throw err(502,'Supabase did not return supported public schema definitions.');
  const lines=[]; let omitted=false, count=0;
  for(const path of Object.keys(spec.paths).sort()){
    // Exclude RPC endpoints, nonstandard identifiers, and arbitrary nested paths.
    const name=path.startsWith('/')?path.slice(1):'';
    if(path==='/'||path.startsWith('/rpc/')||!object(own(spec.paths,path)?.get))continue;
    if(!identifier(name)||redact(name)||!object(own(defs,name))){omitted=true;continue;}
    if(count++>=30||lines.length>=48){omitted=true;break;}
    const properties=own(own(defs,name),'properties');
    const fields=object(properties)?Object.keys(properties).sort():[];
    if(fields.length){
      const safe=[];
      for(const field of fields){if(!identifier(field)||redact(field)){omitted=true;continue;}if(safe.length>=12){omitted=true;break;}safe.push(`${field}: ${propertyType(own(properties,field))}`);}
      // Split columns into small lines, never emit a truncated token or value.
      lines.push(`Relation ${name}`);
      let current='  Columns: ';
      for(const val of safe){const part=(current==='  Columns: '?'':', ')+val;if(current.length+part.length>170){lines.push(current);current='  Columns: '+val;}else current+=part;}
      if(current!=='  Columns: ')lines.push(current);
    } else {lines.push(`Relation ${name} — no column metadata returned`);}
  }
  if(!lines.length)lines.push('No readable, supported relation metadata was returned for the public schema.');
  if(omitted||lines.length>48) return [...lines.slice(0,48),'Some relations or columns were omitted from this bounded preview.'];
  return lines;
}
export const adapter=Object.freeze({
  id:'supabase',label:'Supabase',description:'Read-only project and exposed public schema metadata. No table records, secrets or SQL execution.',setupUrl:'https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration',authKind:'oauth',
  configured:()=>Boolean(config()),
  authorize({redirectUri,state,challenge}){
    const cfg=requireConfig();validateCallback(redirectUri);
    if(typeof state!=='string'||!state||state.length>3500||typeof challenge!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(challenge))throw err(400,'Invalid Supabase authorization request.');
    // Scopes are configured in the Supabase OAuth app dashboard, not this URL.
    return API+'/v1/oauth/authorize?'+new URLSearchParams({client_id:cfg.id,redirect_uri:redirectUri,response_type:'code',state,code_challenge:challenge,code_challenge_method:'S256'});
  },
  async exchange({code,redirectUri,verifier}){
    const cfg=requireConfig();validateCallback(redirectUri);
    if(typeof code!=='string'||!code||code.length>1024||/[^\x21-\x7e]/.test(code)||typeof verifier!=='string'||! /^[A-Za-z0-9_~.\-]{43,128}$/.test(verifier))throw err(400,'Invalid Supabase authorization response.');
    const token=await boundedJson('/v1/oauth/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(cfg.id+':'+cfg.secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier})},32*1024);
    if(!object(token)||!validToken(token.access_token)||token.token_type!=='Bearer'||!Number.isSafeInteger(token.expires_in)||token.expires_in<1||token.expires_in>86400||typeof token.scope!=='string')throw err(403,'Supabase did not provide a verified read-only OAuth token.');
    const granted=new Set(token.scope.trim().split(/\s+/));
    if(granted.size!==NEEDED.size||[...NEEDED].some(scope=>!granted.has(scope)))throw err(403,'Authorize only Projects: Read and Database: Read in the Supabase app settings.');
    if(!Array.isArray(token.project_refs)||!token.project_refs.length||token.project_refs.length>10||!token.project_refs.every(projectRef)||new Set(token.project_refs).size!==token.project_refs.length)throw err(403,'Select specific Supabase projects; organization-wide authorization is not accepted.');
    // Fresh app sessions use only the access token; no refresh or database key stored.
    return {accessToken:token.access_token,expiresIn:Math.min(token.expires_in,8*3600),binding:{projectRefs:token.project_refs}};
  },
  list({accessToken,locator,binding}){return grantedProjects(accessToken,locator,binding);},
  async inspect({accessToken,id,locator,binding}){
    if(!projectRef(id))throw err(400,'Invalid Supabase project reference.');
    // Never trust a caller-provided ref. The provider returns only the currently
    // granted projects; recheck membership before retrieving any schema detail.
    const projects=await grantedProjects(accessToken,locator,binding);
    const chosen=projects.find(p=>p.id===id);
    if(!chosen)throw err(403,'Select an authorized Supabase project again.');
    const spec=await read('/v1/projects/'+id+'/database/openapi?schema=public',accessToken,2*1024*1024);
    const lines=summarizePublicSpec(spec);
    return {title:chosen.label,lines:[`Project reference: ${id}`,chosen.detail,'Public schema — exposed PostgREST relation metadata only; does not represent every table or validate RLS.',...lines]};
  }
});

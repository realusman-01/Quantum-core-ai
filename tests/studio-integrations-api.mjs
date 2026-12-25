import assert from 'node:assert/strict';
import handler from '../api/github.js';
const BASE='https://quantum-core-ai.vercel.app/api/github',origin=new URL(BASE).origin;
const providers=['supabase','sentry','figma','cloudflare'];
const env={supabase:['STUDIO_SUPABASE_CLIENT_ID','STUDIO_SUPABASE_CLIENT_SECRET'],sentry:['SENTRY_STUDIO_CLIENT_ID','SENTRY_STUDIO_CLIENT_SECRET'],figma:['FIGMA_STUDIO_CLIENT_ID','FIGMA_STUDIO_CLIENT_SECRET'],cloudflare:['STUDIO_CLOUDFLARE_CLIENT_ID','STUDIO_CLOUDFLARE_CLIENT_SECRET']};
const scopes={supabase:'projects:read database:read',sentry:'org:read project:read event:read',figma:'file_metadata:read file_content:read',cloudflare:'zone.read dns.read'};
const token=id=>'synthetic-provider-token-'+id+'-never-return';
const project='abcdefghijklmnopqrst',zone='a'.repeat(32),figmaFile='abcDEF0123456789XYZ';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',GITHUB_SESSION_SECRET:'test-only-integration-session-secret-very-long'});
for(const k of Object.values(env).flat())delete process.env[k];
let user='account-A',calls=[],revoked=false,overscope=false;
const j=(data,status=200)=>Response.json(data,{status});
globalThis.fetch=async(url,opt={})=>{
 const u=new URL(url);calls.push({url:String(url),method:opt.method||'GET'});
 if(u.origin==='https://mock.invalid'){
  if(u.pathname==='/auth/v1/user')return j({id:user});if(u.pathname.includes('blocked_users'))return j([]);if(u.pathname.includes('consume_guest_message'))return j(1);throw Error('Unexpected internal request');
 }
 assert.equal(opt.redirect,'error');assert(opt.signal instanceof AbortSignal);
 const id=u.origin==='https://api.supabase.com'?'supabase':u.origin==='https://sentry.io'?'sentry':u.origin==='https://api.figma.com'?'figma':u.origin==='https://dash.cloudflare.com'||u.origin==='https://api.cloudflare.com'?'cloudflare':null;assert(id);
 if(opt.method==='POST'){
  assert(u.pathname.endsWith('token')||u.pathname.endsWith('token/'));assert.equal(opt.body.get('redirect_uri'),BASE+'?provider='+id);assert.match(opt.body.get('code_verifier'),/^[A-Za-z0-9_-]{43}$/);assert.equal(opt.body.get('code'),'test-code');
  return j({access_token:token(id),token_type:'Bearer',expires_in:7200,scope:scopes[id]+(overscope?' dns.write':''),refresh_token:'never-retain-refresh',...(id==='supabase'?{project_refs:[project]}:{})});
 }
 assert.equal(opt.method||'GET','GET');assert.equal(opt.headers.Authorization||opt.headers.authorization,'Bearer '+token(id));
 if(id==='supabase'){
  if(u.pathname==='/v1/projects')return j(revoked?[]:[{ref:project,name:'QA project',region:'us-east-1',status:'ACTIVE_HEALTHY'},{ref:'tsrqponmlkjihgfedcba',name:'Forbidden project'}]);
  if(u.pathname==='/v1/projects/'+project+'/database/openapi')return j({swagger:'2.0',paths:{'/profiles':{get:{}}},definitions:{profiles:{properties:{id:{type:'integer',example:'PRIVATE_ROW'}}}}});
 }
 if(id==='sentry'){
  if(u.pathname==='/api/0/organizations/')return j([{id:'21',slug:'qa-org',links:{regionUrl:'https://sentry.io'},status:{id:'active'}}]);
  if(u.pathname==='/api/0/organizations/qa-org/projects/')return j([{id:'11',slug:'web-app',hasAccess:true,platform:'javascript-react'}]);
  if(u.pathname==='/api/0/organizations/qa-org/issues/')return j([{id:'81',project:{id:'11',slug:'web-app'},status:'unresolved',issueCategory:'performance',level:'warning',count:'23',title:'PRIVATE_EVENT'}]);
 }
 if(id==='figma'){
  if(u.pathname==='/v1/files/'+figmaFile+'/meta')return j({file:{editorType:'figma',name:'PRIVATE_NAME'}});
  if(u.pathname==='/v1/files/'+figmaFile)return j({name:'PRIVATE_NAME',editorType:'figma',document:{type:'DOCUMENT',children:[{type:'CANVAS',children:[{type:'FRAME',name:'PRIVATE_NAME',absoluteBoundingBox:{width:100,height:200},children:[]}]}]}});
 }
 if(id==='cloudflare'){
  if(u.pathname==='/client/v4/zones')return j({success:true,result:[{id:zone,name:'example.com',status:'active'}]});
  if(u.pathname==='/client/v4/zones/'+zone+'/dns_records')return j({success:true,result:[{type:'A',name:'example.com',content:'198.51.100.7',proxied:true},{type:'TXT',name:'_secret.example.com',content:'PRIVATE_DNS'}]});
 }
 throw Error('Unexpected provider request '+u.pathname);
};
const req=(body,cookie='',auth=true,originHeader=origin)=>new Request(BASE,{method:'POST',headers:{origin:originHeader,...(auth?{authorization:'Bearer mock-session'}:{}),...(cookie?{cookie}:{})},body:JSON.stringify(body)});
const post=(action,provider='',rest={},cookie='',auth=true,originHeader=origin)=>handler.fetch(req({action,provider,...rest},cookie,auth,originHeader));
const catalog=async cookie=>(await (await post('integration_catalog','',{},cookie)).json()).providers;
let r=await post('integration_catalog','',{},'',false);assert.equal(r.status,401);assert.equal(calls.length,0);
r=await post('integration_catalog','',{},'',true,'https://evil.invalid');assert.equal(r.status,403);assert.equal(calls.length,0);
assert((await catalog('')).every(x=>!x.configured&&!x.connected));
assert.equal((await post('integration_authorize','figma')).status,503);
for(const [a,b] of Object.values(env)){process.env[a]='synthetic-client-id';process.env[b]='synthetic-client-secret-12345';}
delete process.env.SENTRY_STUDIO_AUTHORIZATION_ENABLED;
const pausedCatalog=await catalog('');
assert.equal(pausedCatalog.find(x=>x.id==='sentry').configured,true);
assert.equal(pausedCatalog.find(x=>x.id==='sentry').authorizationPaused,true);
assert(pausedCatalog.filter(x=>x.id!=='sentry').every(x=>x.authorizationPaused===false));
const pausedCount=calls.filter(c=>!c.url.includes('mock.invalid')).length;
r=await post('integration_authorize','sentry');assert.equal(r.status,503);assert.match((await r.json()).error,/temporarily unavailable/);assert.equal(r.headers.get('set-cookie'),null);
assert.equal(calls.filter(c=>!c.url.includes('mock.invalid')).length,pausedCount);
process.env.SENTRY_STUDIO_AUTHORIZATION_ENABLED='true';
assert.equal((await catalog('')).find(x=>x.id==='sentry').authorizationPaused,false);
const sessions={},refs={};
for(const id of providers){
 r=await post('integration_authorize',id);assert.equal(r.status,200,await r.clone().text());const data=await r.json(),u=new URL(data.authorizeUrl);assert.equal(u.searchParams.get('redirect_uri'),BASE+'?provider='+id);assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert(!JSON.stringify(data).includes('synthetic-client-secret'));
 const oauth=r.headers.get('set-cookie');assert.match(oauth,/HttpOnly; Secure; SameSite=Lax/);const pair=oauth.split(';')[0];
 let count=calls.length;r=await handler.fetch(new Request(BASE+'?provider='+id+'&code=test-code&state=forged',{headers:{cookie:pair}}));assert.match(r.headers.get('location'),/authorization-failed/);assert.equal(calls.length,count);
 r=await handler.fetch(new Request(BASE+'?provider='+id+'&code=test-code&state='+u.searchParams.get('state'),{headers:{cookie:pair}}));assert.equal(r.headers.get('location'),'/studio.html?integration='+id+'&integrationStatus=connected');
 const session=r.headers.getSetCookie().find(c=>c.startsWith('__Host-qc_integ_'+id+'_session='));assert(session&&session.includes('HttpOnly')&&session.includes('Max-Age=3600'));assert(!session.includes(token(id))&&!session.includes('never-retain-refresh'));sessions[id]=session.split(';')[0];
 const state=await catalog(sessions[id]);assert.equal(state.find(x=>x.id===id).connected,true);assert.equal(state.filter(x=>x.connected).length,1);assert(!JSON.stringify(state).includes(token(id)));
 const locator=id==='figma'?figmaFile:'';
 r=await post('integration_list',id,{locator},sessions[id]);assert.equal(r.status,200,await r.clone().text());const rows=(await r.json()).resources;assert.equal(rows.length,1,JSON.stringify(rows));assert(rows[0].ref&&!JSON.stringify(rows).includes(token(id)));refs[id]=rows[0].ref;
 r=await post('integration_inspect',id,{ref:refs[id]},sessions[id]);assert.equal(r.status,200,await r.clone().text());const overview=await r.json();assert(overview.lines.length);for(const value of ['PRIVATE_ROW','PRIVATE_EVENT','PRIVATE_NAME','PRIVATE_DNS','198.51.100.7',token(id)])assert(!JSON.stringify(overview).includes(value));
 count=calls.filter(c=>!c.url.includes('mock.invalid')).length;r=await post('integration_inspect',id,{ref:refs[id]+'A'},sessions[id]);assert.equal(r.status,403);assert.equal(calls.filter(c=>!c.url.includes('mock.invalid')).length,count);
 user='account-B';assert.equal((await catalog(sessions[id])).find(x=>x.id===id).connected,false);assert.equal((await post('integration_list',id,{locator},sessions[id])).status,401);user='account-A';
}
// A pause after a transaction was started must not exchange its code, but
// a previously established owner-bound read session remains intact.
r=await post('integration_authorize','sentry');const pendingSentry=new URL((await r.json()).authorizeUrl),pendingCookie=r.headers.get('set-cookie').split(';')[0];
delete process.env.SENTRY_STUDIO_AUTHORIZATION_ENABLED;
let pauseCallbackCount=calls.length;
r=await handler.fetch(new Request(BASE+'?provider=sentry&code=test-code&state='+pendingSentry.searchParams.get('state'),{headers:{cookie:pendingCookie}}));
assert.match(r.headers.get('location'),/provider-paused/);assert.equal(calls.length,pauseCallbackCount);assert(r.headers.getSetCookie().every(c=>!c.startsWith('__Host-qc_integ_sentry_session=')));
assert.equal((await catalog(sessions.sentry)).find(x=>x.id==='sentry').connected,true);
assert.equal((await post('integration_list','sentry',{},sessions.sentry)).status,200);
process.env.SENTRY_STUDIO_AUTHORIZATION_ENABLED='true';
const all=Object.values(sessions).join('; ');assert.equal((await catalog(all)).filter(x=>x.connected).length,4);
assert.equal((await post('integration_inspect','cloudflare',{ref:refs.supabase},all)).status,403);
revoked=true;assert.equal((await post('integration_inspect','supabase',{ref:refs.supabase},all)).status,403);revoked=false;
r=await post('integration_authorize','cloudflare');let auth=new URL((await r.json()).authorizeUrl),pair=r.headers.get('set-cookie').split(';')[0];overscope=true;r=await handler.fetch(new Request(BASE+'?provider=cloudflare&code=test-code&state='+auth.searchParams.get('state'),{headers:{cookie:pair}}));assert.match(r.headers.get('location'),/authorization-failed/);assert(!r.headers.getSetCookie().some(c=>c.startsWith('__Host-qc_integ_cloudflare_session=')));overscope=false;
r=await post('integration_disconnect','figma',{},all);assert.equal(r.status,200);assert(r.headers.getSetCookie().every(c=>c.includes('Max-Age=0')));
const now=Date.now;Date.now=()=>now()+3700000;try{assert((await catalog(all)).every(x=>!x.connected));}finally{Date.now=now;}
assert.equal((await post('integration_write','cloudflare',{},all)).status,400);
console.log('Studio integrations API PASS: four OAuth callbacks; PKCE, encrypted owner/session/provider-bound selection, expiry, denied scope, revoke/disconnect, no tokens/data leakage or mutation.');

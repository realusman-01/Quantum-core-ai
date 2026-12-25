import assert from 'node:assert/strict';
import handler from '../api/github.js';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

const BASE='https://quantum-core-ai.vercel.app/api/github',ORIGIN=new URL(BASE).origin;
const pilotOwner='11111111-1111-4111-8111-111111111111',otherOwner='22222222-2222-4222-8222-222222222222';
const writeEnv={STUDIO_SUPABASE_WRITE_PILOT_OWNER_ID:pilotOwner,STUDIO_SUPABASE_WRITE_ENABLED:'true',STUDIO_SUPABASE_WRITE_CLIENT_ID:'synthetic-write-client-id',STUDIO_SUPABASE_WRITE_CLIENT_SECRET:'synthetic-write-client-secret-123',STUDIO_SUPABASE_WRITE_SESSION_SECRET:'synthetic-separate-write-session-secret-123456789'};
const envNames=[...Object.keys(writeEnv),'SUPABASE_URL','SUPABASE_SECRET_KEY','STUDIO_SUPABASE_CLIENT_ID','STUDIO_SUPABASE_CLIENT_SECRET','GITHUB_SESSION_SECRET','STUDIO_INTEGRATIONS_SESSION_SECRET'];
const prev=Object.fromEntries(envNames.map(k=>[k,process.env[k]]));const originalFetch=globalThis.fetch;
const project='abcdefghijklmnopqrst',other='tsrqponmlkjihgfedcba',writeToken='synthetic-write-token-never-return';
const callback=BASE+'?provider=supabase-write';const spec={table:'qa_items',columns:[{name:'id',type:'uuid',required:true,primaryKey:true},{name:'description',type:'text',required:false,primaryKey:false},{name:'created_at',type:'timestamptz',required:false,primaryKey:false}]};
const okToken={access_token:writeToken,refresh_token:'never-store-this-refresh-token',expires_in:7200,token_type:'Bearer',scope:'projects:read database:read database:write',project_refs:[project]};
const j=(data,status=200)=>Response.json(data,{status});
const validColumns=[{name:'id',type:'uuid',required:true,primary_key:true,has_default:false,identity:'',generated:''},{name:'description',type:'text',required:false,primary_key:false,has_default:false,identity:'',generated:''},{name:'created_at',type:'timestamp with time zone',required:false,primary_key:false,has_default:false,identity:'',generated:''}];
let user=pilotOwner,anonymous=false,oauthData={...okToken},occupied=false,healthy=true,revoked=false,behavior='success',assertedResult=null,createdMarker=null,writeCount=0,previewSql='',readbackOverride=null,quotaFailure=false,advanceBeforeWrite=false,calls=[],counts=new Map();
function alterSyntheticPlan(value,patch){const key=createHash('sha256').update('qc-supabase-write/v1\0'+writeEnv.STUDIO_SUPABASE_WRITE_SESSION_SECRET).digest(),[iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64url'));const d=createDecipheriv('aes-256-gcm',key,iv);d.setAAD(Buffer.from('qc-sb-write-v1'));d.setAuthTag(tag);const plan=JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));const nextIv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nextIv);c.setAAD(Buffer.from('qc-sb-write-v1'));const encrypted=Buffer.concat([c.update(JSON.stringify({...plan,...patch}),'utf8'),c.final()]);return [nextIv,c.getAuthTag(),encrypted].map(x=>x.toString('base64url')).join('.');}
function reset(){occupied=false;healthy=true;revoked=false;behavior='success';assertedResult=null;createdMarker=null;writeCount=0;previewSql='';readbackOverride=null;quotaFailure=false;advanceBeforeWrite=false;calls=[];counts.clear();}
const providerCalls=()=>calls.filter(c=>c.origin==='https://api.supabase.com');
function setWriteConfig(value){for(const [k,v] of Object.entries(writeEnv)){if(value)process.env[k]=v;else delete process.env[k];}}
const post=(body,cookie='',auth=true,origin=ORIGIN)=>handler.fetch(new Request(BASE,{method:'POST',headers:{...(origin===null?{}:{origin}),...(auth?{Authorization:'Bearer app-auth'}:{}),...(cookie?{cookie}:{})},body:JSON.stringify(body)}));
const action=(name,data={},cookie='',auth=true,origin=ORIGIN)=>post({action:'supabase_write_'+name,...data},cookie,auth,origin);
const cookiePair=(r,name)=>r.headers.getSetCookie().find(x=>x.startsWith(name+'='))?.split(';')[0]||'';
async function oauthStart(){const r=await action('authorize');assert.equal(r.status,200,await r.clone().text());const response=await r.json(),u=new URL(response.authorizeUrl);assert.equal(u.origin,'https://api.supabase.com');assert.equal(u.pathname,'/v1/oauth/authorize');assert.equal(u.searchParams.get('client_id'),writeEnv.STUDIO_SUPABASE_WRITE_CLIENT_ID);assert.equal(u.searchParams.get('redirect_uri'),callback);assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.match(u.searchParams.get('code_challenge'),/^[A-Za-z0-9_-]{43}$/);assert(!response.authorizeUrl.includes(writeEnv.STUDIO_SUPABASE_WRITE_CLIENT_SECRET));return {url:u,pair:cookiePair(r,'__Host-qc_sb_write_oauth')};}
async function finishOAuth(start,{state=start.url.searchParams.get('state')}={}){return handler.fetch(new Request(callback+'&state='+encodeURIComponent(state)+'&code=synthetic-code',{headers:{cookie:start.pair}}));}
async function connect(){const start=await oauthStart(),r=await finishOAuth(start);assert.equal(r.headers.get('location'),'/studio.html?integration=supabase&supabaseWriteStatus=connected');const ck=r.headers.getSetCookie().find(x=>x.startsWith('__Host-qc_sb_write_session='));assert.match(ck,/Max-Age=600; HttpOnly; Secure; SameSite=Lax/);assert(!ck.includes(writeToken)&&!ck.includes('never-store'));return ck.split(';')[0];}
async function review(cookie,newSpec=spec){const r=await action('review',{spec:newSpec},cookie);assert.equal(r.status,200,await r.clone().text());const p=await r.json();assert.equal(p.project.ref,project);assert.equal(p.table,'public.'+newSpec.table);assert.equal(p.confirmation,'CREATE '+newSpec.table);assert.match(p.operationId,/^[a-f0-9]{32}$/);assert(p.expiresAt<=Date.now()+180000);assert(!JSON.stringify(p).includes(writeToken));assert.match(p.sql,/^DO \$qc_create_table\$/);assert.match(p.sql,/CREATE TABLE public\."qa_items"/);assert.match(p.sql,/ENABLE ROW LEVEL SECURITY/);assert.match(p.sql,/FORCE ROW LEVEL SECURITY/);assert.match(p.sql,/REVOKE ALL PRIVILEGES.*FROM PUBLIC, anon, authenticated, service_role/);assert.match(p.sql,/pg_catalog\.has_any_column_privilege/);assert.match(p.sql,/COMMENT ON TABLE.*Quantum Studio reviewed create-table/);assert(!p.sql.includes('CREATE TABLE IF NOT EXISTS'));assert(!p.sql.includes('CREATE POLICY'));previewSql=p.sql;return p;}
async function execute(p,cookie,confirmation=p.confirmation){return action('execute',{plan:p.plan,confirmation},cookie);}
try{
 Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'synthetic-app-secret',STUDIO_SUPABASE_CLIENT_ID:'synthetic-read-client-id',STUDIO_SUPABASE_CLIENT_SECRET:'synthetic-read-client-secret',GITHUB_SESSION_SECRET:'synthetic-github-session-key-length-atleast32',STUDIO_INTEGRATIONS_SESSION_SECRET:'synthetic-integration-session-key-length-atleast32'});setWriteConfig(false);
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url);const method=options.method||'GET';calls.push({origin:u.origin,path:u.pathname,method});
  if(u.origin==='https://mock.invalid'){
   if(u.pathname==='/auth/v1/user')return j({id:user,is_anonymous:anonymous});if(u.pathname.includes('blocked_users'))return j([]);
   if(u.pathname.includes('consume_guest_message')){const {p_guest_id:key}=JSON.parse(options.body);if(quotaFailure&&key.includes('sb_write_once'))return j({},503);const n=(counts.get(key)||0)+1;counts.set(key,n);return j(n);}
   throw Error('Unexpected app endpoint');
  }
  assert.equal(u.origin,'https://api.supabase.com');assert.equal(options.redirect,'error');assert(options.signal instanceof AbortSignal);
  if(u.pathname==='/v1/oauth/token'){
   assert.equal(method,'POST');assert.equal(options.headers.Authorization,'Basic '+Buffer.from(writeEnv.STUDIO_SUPABASE_WRITE_CLIENT_ID+':'+writeEnv.STUDIO_SUPABASE_WRITE_CLIENT_SECRET).toString('base64'));assert.equal(options.body.get('redirect_uri'),callback);assert.equal(options.body.get('grant_type'),'authorization_code');assert.match(options.body.get('code_verifier'),/^[A-Za-z0-9_-]{43}$/);return j(oauthData);
  }
  assert.equal(options.headers.Authorization,'Bearer '+writeToken);
  if(u.pathname==='/v1/projects'){assert.equal(method,'GET');return j(revoked?[]:[{ref:project,name:'QA Project',status:healthy?'ACTIVE_HEALTHY':'INACTIVE'},{ref:other,name:'Other project',status:'ACTIVE_HEALTHY'}]);}
  assert.equal(method,'POST');const body=JSON.parse(options.body);assert.equal(body.disable_statement_timeout,false);
  if(u.pathname==='/v1/projects/'+project+'/database/query/read-only'){
   if(body.query.startsWith('SELECT EXISTS(')){assert.match(body.query,/pg_catalog\.pg_class/);assert.match(body.query,/n\.nspname='public'/);if(advanceBeforeWrite){const real=advanceBeforeWrite;Date.now=()=>real()+181000;}return j([{occupied}],201);}
   assert(body.query.startsWith('SELECT c.relkind'));assert.match(body.query,/pg_catalog\.pg_attribute/);assert.match(body.query,/pg_catalog\.pg_policies/);
   if(readbackOverride!==null)return j(readbackOverride,201);
   return j(createdMarker?[{kind:'r',rls:true,force_rls:true,marker:createdMarker,no_policies:true,no_client_grants:true,columns:validColumns}]:[],201);
  }
  assert.equal(u.pathname,'/v1/projects/'+project+'/database/query');assert.equal(body.query,previewSql);assert.equal(body.read_only,false);writeCount++;
  if(behavior==='success'||behavior==='lost-ack'){createdMarker=body.query.match(/IS '(Quantum Studio reviewed create-table [a-f0-9]{32})'/)[1];occupied=true;}
  if(behavior==='lost-ack')throw Error('response lost');
  return j({},201);
 };
 assert.equal((await action('status',{},'',false)).status,401);anonymous=true;assert.equal((await action('status')).status,401);anonymous=false;assert.equal((await action('status',{},'',true,'https://evil.invalid')).status,403);assert.equal((await action('status',{},'',true,null)).status,403);
 const status=await (await action('status')).json();assert.deepEqual(status,{configured:false,connected:false,project:null});assert.equal((await action('authorize')).status,503);
 let r=await action('draft',{spec});assert.equal(r.status,200,await r.clone().text());let d=await r.json();assert.equal(d.draft,true);assert.match(d.sql,/CREATE TABLE public\."qa_items"/);assert(!d.plan);assert.equal(providerCalls().length,0);
 const attacks=[{...spec,table:'a"; DROP TABLE public.victims; --'},{...spec,table:'pg_special'},{...spec,table:'auth.users'},{...spec,table:'qa_items\n'},{...spec,columns:[{...spec.columns[0],name:'ctid'}]},{...spec,columns:[{...spec.columns[0],type:'text); DROP TABLE public.users;'}]},{...spec,columns:[{...spec.columns[0],type:'constructor'}]},{...spec,columns:[{...spec.columns[0],required:'true'}]},{...spec,columns:[{...spec.columns[0],required:false}]},{...spec,columns:[spec.columns[0],spec.columns[0]]},{...spec,columns:[spec.columns[0],{...spec.columns[0],name:'second'}]},{...spec,columns:[{...spec.columns[0],default:'now()'}]}, {...spec,columns:Array.from({length:9},(_,i)=>({name:'col'+i,type:'text',required:false,primaryKey:false}))},{...spec,sql:'DROP TABLE anyone'}];
 for(const invalid of attacks){r=await action('draft',{spec:invalid});assert.equal(r.status,400,await r.clone().text());}
 assert.equal((await action('draft',{spec,sql:'malicious'})).status,400);assert.equal(providerCalls().length,0);
 setWriteConfig(true);process.env.STUDIO_SUPABASE_WRITE_PILOT_OWNER_ID='invalid-uuid';assert.equal((await (await action('status')).json()).configured,false);assert.equal((await action('authorize')).status,503);setWriteConfig(true);process.env.STUDIO_SUPABASE_WRITE_CLIENT_ID=process.env.STUDIO_SUPABASE_CLIENT_ID;assert.equal((await (await action('status')).json()).configured,false);setWriteConfig(true);
 let start=await oauthStart();let n=providerCalls().length;r=await finishOAuth(start,{state:'forged-state'});assert.match(r.headers.get('location'),/authorization-failed/);assert.equal(providerCalls().length,n);
 start=await oauthStart();n=providerCalls().length;process.env.STUDIO_SUPABASE_WRITE_PILOT_OWNER_ID=otherOwner;r=await finishOAuth(start);assert.match(r.headers.get('location'),/authorization-failed/);assert.equal(providerCalls().length,n);setWriteConfig(true);
 for(const invalid of [{scope:'projects:read database:read database:write secrets:read'},{scope:'projects:read database:read'},{project_refs:null},{project_refs:[project,other]},{project_refs:[]},{project_refs:['invalid']},{expires_in:0},{token_type:'wrong'}]){
  counts.clear();start=await oauthStart();oauthData={...okToken,...invalid};r=await finishOAuth(start);assert.match(r.headers.get('location'),/authorization-failed/);assert(!r.headers.getSetCookie().some(x=>x.startsWith('__Host-qc_sb_write_session=')&&!x.includes('Max-Age=0')));
 }
 counts.clear();oauthData={...okToken};const session=await connect();assert.deepEqual(await (await action('status',{},session)).json(),{configured:true,connected:true,project:{ref:project}});
 user=otherOwner;assert.deepEqual(await (await action('status',{},session)).json(),{configured:false,connected:false,project:null});const beforeOther=providerCalls().length;assert.equal((await action('authorize')).status,403);assert.equal((await action('review',{spec},session)).status,403);assert.equal((await action('execute',{plan:'opaque',confirmation:'CREATE qa_items'},session)).status,403);assert.equal((await action('draft',{spec})).status,200);assert.equal(providerCalls().length,beforeOther);user=pilotOwner;assert.equal((await action('review',{spec},'__Host-qc_integ_supabase_session=some-read-cookie')).status,401);
 reset();let p=await review(session);assert.deepEqual(providerCalls().map(c=>c.path),['/v1/projects','/v1/projects/'+project+'/database/query/read-only']);assert.equal(writeCount,0);
 assert.equal((await execute(p,session,'create '+spec.table)).status,400);assert.equal((await action('execute',{plan:p.plan,confirmation:p.confirmation,sql:'anything'},session)).status,400);assert.equal((await action('execute',{plan:p.plan,confirmation:p.confirmation,project:other},session)).status,400);assert.equal(writeCount,0);
 r=await execute({...p,plan:p.plan+'x'},session);assert.equal(r.status,403);r=await execute({...p,plan:alterSyntheticPlan(p.plan,{sqlHash:'0'.repeat(64)})},session);assert.equal(r.status,403);user=otherOwner;assert.equal((await execute(p,session)).status,403);user=pilotOwner;
 const differentSession=await connect();assert.equal((await execute(p,differentSession)).status,403);oauthData={...okToken,project_refs:[other]};const differentProject=await connect();assert.equal((await execute(p,differentProject)).status,403);oauthData={...okToken};assert.equal(writeCount,0);
 r=await execute(p,session);assert.equal(r.status,200,await r.clone().text());d=await r.json();assert.equal(d.status,'verified');assert.equal(d.operationId,p.operationId);assert.equal(d.project,project);assert.equal(writeCount,1);assert(!JSON.stringify(d).includes(writeToken));assert([...counts.keys()].some(x=>x.startsWith('aux_sb_write_once_0_')));
 const beforeCheck=providerCalls().length;
 assert.equal((await action('verify',{plan:p.plan},differentSession)).status,403);
 assert.equal((await action('verify',{plan:p.plan,sql:'invalid'},session)).status,400);
 assert.equal((await action('verify',{plan:p.plan+'x'},session)).status,403);
 assert.equal(providerCalls().length,beforeCheck);
 const checked=await action('verify',{plan:p.plan},session);
 assert.equal(checked.status,200);assert.equal((await checked.json()).status,'verified');
 assert.deepEqual(providerCalls().slice(beforeCheck).map(c=>c.path),['/v1/projects','/v1/projects/'+project+'/database/query/read-only']);
 assert.equal(writeCount,1);
 const after=providerCalls().length;r=await execute(p,session);assert.equal(r.status,429);assert.equal(writeCount,1);assert.equal(providerCalls().length,after);
 reset();p=await review(session);const concurrent=await Promise.all([execute(p,session),execute(p,session)]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,429]);assert.equal(writeCount,1);
 reset();occupied=true;r=await action('review',{spec},session);assert.equal(r.status,409);assert.equal(writeCount,0);
 reset();p=await review(session);occupied=true;r=await execute(p,session);assert.equal(r.status,409);assert.equal(writeCount,0);occupied=false;assert.equal((await execute(p,session)).status,429);
 reset();revoked=true;r=await action('review',{spec},session);assert.equal(r.status,403);assert.equal(writeCount,0);
 reset();healthy=false;r=await action('review',{spec},session);assert.equal(r.status,403);assert.equal(writeCount,0);
 reset();p=await review(session);const oldNow=Date.now;Date.now=()=>oldNow()+181000;try{assert.equal((await execute(p,session)).status,403);}finally{Date.now=oldNow;}assert.equal(writeCount,0);
 reset();p=await review(session);const realNow=Date.now;advanceBeforeWrite=realNow;try{assert.equal((await execute(p,session)).status,403);}finally{Date.now=realNow;advanceBeforeWrite=false;}assert.equal(writeCount,0);
 reset();p=await review(session);quotaFailure=true;r=await execute(p,session);assert.equal(r.status,503);assert.equal(writeCount,0);
 reset();p=await review(session);behavior='fake-success';r=await execute(p,session);assert.equal((await (await action('verify',{plan:p.plan},session)).json()).status,'unconfirmed');assert.equal(writeCount,1);assert.equal(r.status,502);assert.equal((await r.json()).status,'unconfirmed');assert.equal(writeCount,1);assert.equal((await execute(p,session)).status,429);assert.equal(writeCount,1);
 reset();p=await review(session);behavior='lost-ack';r=await execute(p,session);assert.equal(r.status,200);assert.equal((await r.json()).status,'verified');assert.equal(writeCount,1);
 for(const bad of ['rls','force_rls','no_policies','no_client_grants','columns','marker']){
  reset();p=await review(session);readbackOverride=[{kind:'r',rls:true,force_rls:true,no_policies:true,no_client_grants:true,columns:validColumns,marker:'Quantum Studio reviewed create-table '+p.operationId,[bad]:bad==='columns'?[]:false}];r=await execute(p,session);assert.equal(r.status,502);assert.equal((await r.json()).status,'unconfirmed');assert.equal(writeCount,1);
 }
 reset();r=await action('disconnect',{},session);assert.equal(r.status,200);assert(r.headers.getSetCookie().every(c=>c.includes('Max-Age=0')));
 console.log('Supabase safe Write PASS: feature gate, verified account/origin, separate app and one-project grant, strict specifications, exact reviewed SQL, session/account/project/expiry/replay, durable claim, existing relation/race checks, verified receipt and unconfirmed failure without retry.');
} finally {globalThis.fetch=originalFetch;for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}

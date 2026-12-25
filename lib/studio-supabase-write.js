import {createHash,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {HttpError,consumeRateLimit} from './endpoint-security.js';

// Separate, opt-in pilot. Never imports or accepts the read-only account token.
// The only remote write this module can produce is a single atomic, server-built
// CREATE TABLE statement for one explicitly granted project. SQL is never accepted.
const BASE='https://quantum-core-ai.vercel.app',API='https://api.supabase.com';
const CALLBACK=BASE+'/api/github?provider=supabase-write';
const OAUTH_COOKIE='__Host-qc_sb_write_oauth',SESSION_COOKIE='__Host-qc_sb_write_session';
const MAX_SESSION=600,PLAN_MS=180000,MAX_SEAL=3650;
const SCOPES=new Set(['projects:read','database:read','database:write']);
const TYPES=Object.freeze({text:['pg_catalog.text','text'],integer:['pg_catalog.int4','integer'],bigint:['pg_catalog.int8','bigint'],boolean:['pg_catalog.bool','boolean'],uuid:['pg_catalog.uuid','uuid'],timestamptz:['pg_catalog.timestamptz','timestamp with time zone'],numeric:['pg_catalog.numeric','numeric'],jsonb:['pg_catalog.jsonb','jsonb'],date:['pg_catalog.date','date']});
const ID=/^[a-z][a-z0-9_]{0,47}$(?![\s\S])/;
const REF=/^[a-z]{20}$(?![\s\S])/;
const RANDOM=/^[A-Za-z0-9_-]{43}$(?![\s\S])/;
const NONCE=/^[a-f0-9]{32}$(?![\s\S])/;
const TOKEN=/^[\x21-\x7e]{16,2400}$(?![\s\S])/;
const ACCOUNT_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/;
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const fail=(status,message)=>new HttpError(status,message);
const rand=()=>randomBytes(32).toString('base64url');
const nonce=()=>randomBytes(16).toString('hex');
const now=()=>Date.now();
const own=(v,key)=>Object.hasOwn(v,key);
const exact=(v,keys)=>obj(v)&&Object.keys(v).length===keys.length&&keys.every(k=>own(v,k));
const validRef=v=>typeof v==='string'&&REF.test(v);
const validId=v=>typeof v==='string'&&ID.test(v)&&!v.startsWith('pg_');
const safeLabel=v=>typeof v==='string'&&!/(?:sb_secret_|sbp_|eyJ[A-Za-z0-9_-]{15,}|https?:\/\/|postgres(?:ql)?:\/\/|\bBearer\s)/i.test(v)?v.replace(/[\x00-\x1f\x7f<>\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,90)||'Selected Supabase project':'Selected Supabase project';
function configured(){
 const {STUDIO_SUPABASE_WRITE_ENABLED:enabled,STUDIO_SUPABASE_WRITE_CLIENT_ID:id,STUDIO_SUPABASE_WRITE_CLIENT_SECRET:clientSecret,STUDIO_SUPABASE_WRITE_SESSION_SECRET:sessionSecret,STUDIO_SUPABASE_WRITE_PILOT_OWNER_ID:pilotOwner}=process.env;
 return enabled==='true'&&typeof pilotOwner==='string'&&ACCOUNT_UUID.test(pilotOwner)&&typeof id==='string'&&/^[A-Za-z0-9_-]{10,160}$(?![\s\S])/.test(id)&&id!==process.env.STUDIO_SUPABASE_CLIENT_ID&&typeof clientSecret==='string'&&clientSecret.length>=16&&clientSecret.length<=512&&!/[^\x21-\x7e]|:/.test(clientSecret)&&clientSecret!==process.env.STUDIO_SUPABASE_CLIENT_SECRET&&typeof sessionSecret==='string'&&sessionSecret.length>=32&&sessionSecret.length<=256&&![process.env.STUDIO_INTEGRATIONS_SESSION_SECRET,process.env.GITHUB_SESSION_SECRET,process.env.SUPABASE_SECRET_KEY,clientSecret].includes(sessionSecret)?{id,clientSecret,sessionSecret,pilotOwner}:null;
}
function requireConfig(){const c=configured();if(!c)throw fail(503,'Write pilot is awaiting separate owner authorization and configuration. SQL draft mode is available.');return c;}
function ownerConfigured(owner){const c=configured();return Boolean(c&&typeof owner==='string'&&same(owner,c.pilotOwner));}
function requireOwnerConfig(owner){const c=requireConfig();if(typeof owner!=='string'||!same(owner,c.pilotOwner))throw fail(403,'Remote Write pilot is not enabled for this account. SQL draft mode is available.');return c;}
function key(){return createHash('sha256').update('qc-supabase-write/v1\0'+requireConfig().sessionSecret).digest();}
function seal(v){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from('qc-sb-write-v1'));const data=Buffer.concat([cipher.update(JSON.stringify(v),'utf8'),cipher.final()]);const s=[iv,cipher.getAuthTag(),data].map(b=>b.toString('base64url')).join('.');if(s.length>MAX_SEAL)throw fail(413,'Write session exceeds safe limits.');return s;}
function open(s){try{if(typeof s!=='string'||s.length>MAX_SEAL)return null;const parts=s.split('.');if(parts.length!==3||parts.some(x=>!x||!/^[A-Za-z0-9_-]+$/.test(x)))return null;const [iv,tag,data]=parts.map(x=>Buffer.from(x,'base64url'));if([iv,tag,data].some((b,i)=>b.toString('base64url')!==parts[i])||iv.length!==12||tag.length!==16)return null;const d=createDecipheriv('aes-256-gcm',key(),iv);d.setAAD(Buffer.from('qc-sb-write-v1'));d.setAuthTag(tag);const out=JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));return obj(out)&&Number.isSafeInteger(out.exp)&&out.exp>now()?out:null;}catch{return null;}}
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers}});
const cookie=(name,value,ttl)=>name+'='+value+'; Path=/; Max-Age='+ttl+'; HttpOnly; Secure; SameSite=Lax';
const cookies=req=>Object.fromEntries((req.headers.get('cookie')||'').split(';').map(x=>{const i=x.indexOf('=');return i<0?['','']:[x.slice(0,i).trim(),x.slice(i+1).trim()];}));
const redirect=(status,setCookies=[])=>{const h=new Headers({'Location':'/studio.html?integration=supabase&supabaseWriteStatus='+encodeURIComponent(status),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});for(const c of setCookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h});};
const same=(a,b)=>{if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
function session(req,owner){if(!ownerConfigured(owner))return null;const s=open(cookies(req)[SESSION_COOKIE]);return s?.kind==='session'&&s.owner===owner&&RANDOM.test(s.sid||'')&&validRef(s.project)&&typeof s.token==='string'&&TOKEN.test(s.token)?s:null;}

// Bound response size, fixed official route, no redirects or provider body logging.
async function provider(path,{token,method='GET',body,auth,maxBytes=1024*1024}={}){
 let res;
 try{res=await fetch(API+path,{method,redirect:'error',headers:{Authorization:auth||'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':body instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json'}:{})},...(body?{body:body instanceof URLSearchParams?body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});}catch{throw fail(502,'Supabase request could not be confirmed.');}
 if(!res.ok){try{await res.body?.cancel();}catch{}const status=[401,403,404,429].includes(res.status)?res.status:502;throw fail(status,status===429?'Supabase request limit reached.':status===401||status===403?'Supabase grant is unavailable. Reconnect if needed.':'Supabase request could not be confirmed.');}
 try{
  if(!res.body||Number(res.headers.get('content-length')||0)>maxBytes)throw Error();
  const reader=res.body.getReader(),chunks=[];let n=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>maxBytes){await reader.cancel();throw Error();}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  return {status:res.status,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))};
 }catch{try{await res.body?.cancel();}catch{}throw fail(502,'Supabase response could not be verified.');}
}
export async function supabaseWriteCallback(req){
 const url=new URL(req.url),clear=cookie(OAUTH_COOKIE,'',0);
 if(req.method!=='GET'||url.origin!==BASE||url.pathname!=='/api/github'||url.searchParams.get('provider')!=='supabase-write'||!configured())return redirect('unavailable',[clear]);
 const state=url.searchParams.get('state'),code=url.searchParams.get('code'),s=open(cookies(req)[OAUTH_COOKIE]);
 if(!s||s.kind!=='oauth'||typeof s.owner!=='string'||!ownerConfigured(s.owner)||!RANDOM.test(s.verifier||'')||!same(s.state,state)||url.searchParams.getAll('state').length!==1||url.searchParams.getAll('code').length!==1||typeof code!=='string'||!code||code.length>1024||/[^\x21-\x7e]/.test(code)||url.searchParams.has('error'))return redirect('authorization-failed',[clear]);
 try{
  const cfg=requireOwnerConfig(s.owner),{data}=await provider('/v1/oauth/token',{method:'POST',auth:'Basic '+Buffer.from(cfg.id+':'+cfg.clientSecret).toString('base64'),body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:CALLBACK,code_verifier:s.verifier}),maxBytes:32768});
  if(!obj(data)||typeof data.access_token!=='string'||!TOKEN.test(data.access_token)||data.token_type!=='Bearer'||!Number.isSafeInteger(data.expires_in)||data.expires_in<1||data.expires_in>86400||typeof data.scope!=='string'||!Array.isArray(data.project_refs)||data.project_refs.length!==1||!validRef(data.project_refs[0]))throw Error();
  const granted=new Set(data.scope.trim().split(/\s+/));if(granted.size!==SCOPES.size||[...SCOPES].some(x=>!granted.has(x)))throw Error();
  const ttl=Math.min(data.expires_in,MAX_SESSION);const value=seal({kind:'session',owner:s.owner,sid:rand(),project:data.project_refs[0],token:data.access_token,exp:now()+ttl*1000});
  return redirect('connected',[clear,cookie(SESSION_COOKIE,value,ttl)]);
 }catch{return redirect('authorization-failed',[clear,cookie(SESSION_COOKIE,'',0)]);}
}

function normalizeSpec(input){
 if(!exact(input,['table','columns'])||!validId(input.table)||!Array.isArray(input.columns)||input.columns.length<1||input.columns.length>8)throw fail(400,'Use a new lowercase table name and 1–8 supported columns.');
 const seen=new Set();let pks=0;const columns=[];
 for(const c of input.columns){
  if(!exact(c,['name','type','required','primaryKey'])||!validId(c.name)||typeof c.type!=='string'||!own(TYPES,c.type)||typeof c.required!=='boolean'||typeof c.primaryKey!=='boolean'||seen.has(c.name)||c.primaryKey&&!c.required||c.primaryKey&&++pks>1)throw fail(400,'Use unique lowercase column names, supported types and at most one required primary key.');
  // Avoid reserved PostgreSQL system column names, regardless of quoting.
  if(['tableoid','cmax','xmax','cmin','xmin','ctid','oid'].includes(c.name))throw fail(400,'A PostgreSQL system column name is not allowed.');
  seen.add(c.name);columns.push({name:c.name,type:c.type,required:c.required,primaryKey:c.primaryKey});
 }
 return {table:input.table,columns};
}
const tableName=spec=>'public."'+spec.table+'"';
const marker=id=>'Quantum Studio reviewed create-table '+id;
const roles=['anon','authenticated','service_role'];
const privileges='SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER';
const columnPrivileges='SELECT, INSERT, UPDATE, REFERENCES';
const hasPrivilege=(role,table)=>`(pg_catalog.has_table_privilege('${role}', '${table}', '${privileges}') OR pg_catalog.has_any_column_privilege('${role}', '${table}', '${columnPrivileges}') OR CASE WHEN pg_catalog.current_setting('server_version_num')::pg_catalog.int4>=170000 THEN pg_catalog.has_table_privilege('${role}', '${table}', 'MAINTAIN') ELSE false END)`;
const safeGrantCondition=(table)=>roles.map(role=>hasPrivilege(role,table)).join(' OR ');
const expectedColumns=spec=>spec.columns.map(c=>({name:c.name,type:TYPES[c.type][1],required:c.required,primary_key:c.primaryKey,has_default:false,identity:'',generated:''}));
const columnMetadata=()=>`COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name', a.attname, 'type', pg_catalog.format_type(a.atttypid,a.atttypmod), 'required', a.attnotnull, 'primary_key', EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid=c.oid AND i.indisprimary AND a.attnum=ANY(i.indkey::pg_catalog.int2[])), 'has_default', a.atthasdef, 'identity', a.attidentity, 'generated', a.attgenerated) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped), '[]'::pg_catalog.jsonb)`;
const sqlDigest=sql=>createHash('sha256').update(sql,'utf8').digest('hex');
function buildSql(spec,id){
 const name=tableName(spec);
 const columns=spec.columns.map(c=>`    "${c.name}" ${TYPES[c.type][0]}${c.required?' NOT NULL':''}${c.primaryKey?' PRIMARY KEY':''}`).join(',\n');
 return `DO $qc_create_table$\nBEGIN\n  PERFORM pg_catalog.set_config('search_path', 'pg_catalog', true);\n  PERFORM pg_catalog.set_config('lock_timeout', '5000', true);\n  CREATE TABLE ${name} (\n${columns}\n  );\n  ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY;\n  ALTER TABLE ${name} FORCE ROW LEVEL SECURITY;\n  REVOKE ALL PRIVILEGES ON TABLE ${name} FROM PUBLIC, anon, authenticated, service_role;\n  COMMENT ON TABLE ${name} IS '${marker(id)}';\n  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${spec.table}' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity AND ${columnMetadata()}='${JSON.stringify(expectedColumns(spec))}'::pg_catalog.jsonb)\n     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='${spec.table}')\n     OR ${safeGrantCondition(name)} THEN\n    RAISE EXCEPTION 'Quantum Studio table safety checks failed';\n  END IF;\nEND;\n$qc_create_table$;`;
}
function readbackSql(spec){
 const name=tableName(spec);
 return `SELECT c.relkind::pg_catalog.text AS kind, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls, pg_catalog.obj_description(c.oid, 'pg_class') AS marker,\n  NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='${spec.table}') AS no_policies,\n  NOT (${safeGrantCondition(name)}) AS no_client_grants,\n  ${columnMetadata()} AS columns\nFROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace\nWHERE n.nspname='public' AND c.relname='${spec.table}';`;
}
function validReadback(data,spec,id){
 if(!Array.isArray(data)||data.length!==1||!obj(data[0]))return false;const r=data[0];
 if(r.kind!=='r'||r.rls!==true||r.force_rls!==true||r.marker!==marker(id)||r.no_policies!==true||r.no_client_grants!==true||!Array.isArray(r.columns)||r.columns.length!==spec.columns.length)return false;
 return r.columns.every((c,i)=>obj(c)&&c.name===spec.columns[i].name&&c.type===TYPES[spec.columns[i].type][1]&&c.required===spec.columns[i].required&&c.primary_key===spec.columns[i].primaryKey&&c.has_default===false&&c.identity===''&&c.generated==='');
}
async function chosenProject(s){
 const {data}=await provider('/v1/projects',{token:s.token});
 if(!Array.isArray(data))throw fail(502,'Supabase project grant could not be checked.');
 const rows=data.filter(row=>obj(row)&&row.ref===s.project);if(rows.length!==1)throw fail(403,'The explicitly selected project is no longer authorized.');
 if(rows[0].status!=='ACTIVE_HEALTHY')throw fail(403,'The selected project must be active and healthy before reviewing writes.');
 return {ref:s.project,label:safeLabel(rows[0].name)};
}
async function readQuery(s,query){
 const response=await provider('/v1/projects/'+s.project+'/database/query/read-only',{token:s.token,method:'POST',body:{query,disable_statement_timeout:false},maxBytes:65536});
 if(response.status!==201||!Array.isArray(response.data))throw fail(502,'Supabase read-back could not be verified.');return response.data;
}
async function assertNew(s,spec){
 // Never rely on exposed PostgREST schema to prove a relation name is free.
 const data=await readQuery(s,`SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${spec.table}') AS occupied;`);
 if(data.length!==1||!obj(data[0])||typeof data[0].occupied!=='boolean')throw fail(502,'Table availability could not be verified.');
 if(data[0].occupied)throw fail(409,'A relation with this name already exists. Existing relations are never changed.');
}
function audit(id,status,s){
 // Structured operational receipt in the deployment log; never SQL, names,
 // account identifiers or provider tokens. The durable one-use claim is separate.
 console.info('[Supabase Write]',{operationId:id,status,projectDigest:createHash('sha256').update('qc-sb-receipt\0'+s.project).digest('hex').slice(0,16)});
}
function receipt(id,s,spec,status){return {operationId:id,project:s.project,table:'public.'+spec.table,status,checkedAt:new Date(now()).toISOString(),...(status==='verified'?{message:'Creation and security settings were verified. Studio did not insert any rows.'}:{message:'Creation could not be confirmed. Do not retry blindly. Inspect the selected project in the Supabase dashboard before creating a new plan.'})};}

export async function supabaseWriteAction(req,identity,body){
 const actions=new Set(['supabase_write_status','supabase_write_authorize','supabase_write_disconnect','supabase_write_draft','supabase_write_review','supabase_write_execute','supabase_write_verify']);
 const action=body?.action;if(!actions.has(action))throw fail(400,'Unsupported Supabase write action.');
 if(identity?.kind!=='user'||typeof identity.id!=='string'||!identity.id)throw fail(401,'Sign in with a verified account to use this pilot.');
 const reqUrl=new URL(req.url);if(req.method!=='POST'||reqUrl.origin!==BASE||reqUrl.pathname!=='/api/github'||req.headers.get('origin')!==BASE)throw fail(403,'Write pilot is available only from the Quantum Studio production origin.');
 const owner=identity.id,s=session(req,owner);
 if(action==='supabase_write_status')return json({configured:ownerConfigured(owner),connected:Boolean(s),project:s?{ref:s.project}:null});
 if(action==='supabase_write_disconnect'){
  const h=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});h.append('Set-Cookie',cookie(SESSION_COOKIE,'',0));h.append('Set-Cookie',cookie(OAUTH_COOKIE,'',0));return Response.json({connected:false},{headers:h});
 }
 if(action==='supabase_write_draft'){
  if(!exact(body,['action','spec']))throw fail(400,'Only a structured new-table specification is permitted.');
  await consumeRateLimit(req,identity,'sb_write_draft',20);
  const spec=normalizeSpec(body.spec);
  return json({draft:true,sql:buildSql(spec,'draft-only'),message:'SQL draft only. No database has been accessed or changed. Review the intended project manually.'});
 }
 requireOwnerConfig(owner);
 if(action==='supabase_write_authorize'){
  if(!exact(body,['action']))throw fail(400,'Invalid authorization request.');
  await consumeRateLimit(req,identity,'sb_write_oauth',6);
  const cfg=requireOwnerConfig(owner),state=rand(),verifier=rand(),challenge=createHash('sha256').update(verifier).digest('base64url');
  const value=seal({kind:'oauth',owner,state,verifier,exp:now()+5*60000});
  return json({authorizeUrl:API+'/v1/oauth/authorize?'+new URLSearchParams({client_id:cfg.id,redirect_uri:CALLBACK,response_type:'code',state,code_challenge:challenge,code_challenge_method:'S256'})},200,{'Set-Cookie':cookie(OAUTH_COOKIE,value,300)});
 }
 if(!s)throw fail(401,'Connect the separate, single-project Write pilot session first.');
 if(action==='supabase_write_review'){
  if(!exact(body,['action','spec']))throw fail(400,'Only a structured new-table specification is permitted.');
  const spec=normalizeSpec(body.spec);await consumeRateLimit(req,identity,'sb_write_review',12);
  const project=await chosenProject(s);await assertNew(s,spec);
  const id=nonce(),sql=buildSql(spec,id),exp=Math.min(s.exp,now()+PLAN_MS);
  const plan=seal({kind:'plan',owner,sid:s.sid,project:s.project,id,spec,sqlHash:sqlDigest(sql),exp});
  return json({project,table:'public.'+spec.table,operationId:id,sql,plan,expiresAt:exp,confirmation:'CREATE '+spec.table});
 }
 const verifying=action==='supabase_write_verify';
 if(!exact(body,verifying?['action','plan']:['action','plan','confirmation']))throw fail(400,'An exact reviewed plan and explicit confirmation are required.');
 const p=open(body.plan);
 if(!p||p.kind!=='plan'||p.owner!==owner||p.sid!==s.sid||p.project!==s.project||typeof p.id!=='string'||!NONCE.test(p.id)||p.exp>s.exp||p.exp>now()+PLAN_MS)throw fail(403,'The reviewed plan expired or belongs to another account/session. Review again.');
 const spec=normalizeSpec(p.spec),sql=buildSql(spec,p.id);
 if(!same(p.sqlHash,sqlDigest(sql)))throw fail(403,'The reviewed SQL is no longer identical. Review a fresh plan.');
 if(verifying){
  // A lost response can be reconciled without resubmitting DDL. Use the
  // existing read budget and bind to the exact unexpired reviewed operation.
  await consumeRateLimit(req,identity,'sb_write_review',12);
  await chosenProject(s);
  if(p.exp<=now()||s.exp<=now()||!ownerConfigured(owner))throw fail(403,'Review expired. Inspect the dashboard.');
  const verified=validReadback(await readQuery(s,readbackSql(spec)),spec,p.id);
  return json(receipt(p.id,s,spec,verified?'verified':'unconfirmed'));
 }
 if(body.confirmation!=='CREATE '+spec.table)throw fail(400,'Type the exact confirmation from the reviewed plan.');
 // Durable single-use claim through the existing atomic quota RPC. The unique
 // owner/session/plan identity and effectively non-rolling window prevent a
 // replay across day boundaries or separate serverless instances.
 await consumeRateLimit(req,identity,'sb_write_execute',3);
 await consumeRateLimit(req,{kind:'user',id:JSON.stringify([owner,s.sid,p.id])},'sb_write_once',1,{windowMs:Number.MAX_SAFE_INTEGER});
 audit(p.id,'claimed',s);
 try{await chosenProject(s);await assertNew(s,spec);if(p.exp<=now()||s.exp<=now()||!ownerConfigured(owner))throw fail(403,'The plan expired or access changed before execution. Review again.');}catch(error){audit(p.id,'preflight_rejected',s);throw error;}
 // No blind retry: exactly one mutating request, even on timeout, malformed
 // provider acknowledgment, or network failure. Always perform a separate
 // read-only confirmation with the operation marker and exact schema/settings.
 let providerAcknowledged=false;
 try{const r=await provider('/v1/projects/'+s.project+'/database/query',{token:s.token,method:'POST',body:{query:sql,read_only:false,disable_statement_timeout:false},maxBytes:65536});providerAcknowledged=r.status===201;}catch{}
 let verified=false;
 try{verified=validReadback(await readQuery(s,readbackSql(spec)),spec,p.id);}catch{}
 if(verified){audit(p.id,providerAcknowledged?'verified':'verified_after_uncertain_ack',s);return json(receipt(p.id,s,spec,'verified'));}
 audit(p.id,'unconfirmed',s);return json(receipt(p.id,s,spec,'unconfirmed'),502);
}

// Optional isolated PostgreSQL-WASM exercise. Install PGlite in a disposable
// directory and set STUDIO_PGLITE_MODULE to its dist/index.js file. Never
// points at a real Supabase project or network/database connection.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import handler from '../api/github.js';
if(!process.env.STUDIO_PGLITE_MODULE)throw Error('Set STUDIO_PGLITE_MODULE to an isolated @electric-sql/pglite/dist/index.js');
const {PGlite}=await import(pathToFileURL(process.env.STUDIO_PGLITE_MODULE).href);
const db=new PGlite();
const BASE='https://quantum-core-ai.vercel.app/api/github',ORIGIN=new URL(BASE).origin,project='abcdefghijklmnopqrst';
const pilotOwner='11111111-1111-4111-8111-111111111111';
const oldFetch=globalThis.fetch,env={STUDIO_SUPABASE_WRITE_PILOT_OWNER_ID:pilotOwner,SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'synthetic-app-key',STUDIO_SUPABASE_WRITE_ENABLED:'true',STUDIO_SUPABASE_WRITE_CLIENT_ID:'isolated-test-client-id',STUDIO_SUPABASE_WRITE_CLIENT_SECRET:'isolated-test-secret-abcdefghijklmnop',STUDIO_SUPABASE_WRITE_SESSION_SECRET:'isolated-test-session-secret-abcdefghijklmnop'},oldEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
const j=(data,status=200)=>Response.json(data,{status});let mutations=0;const counter=new Map();
const post=(body,cookie='')=>handler.fetch(new Request(BASE,{method:'POST',headers:{origin:ORIGIN,authorization:'Bearer mock-auth',cookie},body:JSON.stringify(body)}));
try{
 Object.assign(process.env,env);
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;');
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url);
  if(u.origin==='https://mock.invalid'){
   if(u.pathname==='/auth/v1/user')return j({id:pilotOwner,is_anonymous:false});if(u.pathname.includes('blocked_users'))return j([]);
   if(u.pathname.includes('consume_guest_message')){const id=JSON.parse(options.body).p_guest_id,n=(counter.get(id)||0)+1;counter.set(id,n);return j(n);}throw Error('Unexpected app request');
  }
  assert.equal(u.origin,'https://api.supabase.com');
  if(u.pathname==='/v1/oauth/token')return j({access_token:'synthetic-token-long-enough',expires_in:600,token_type:'Bearer',scope:'projects:read database:read database:write',project_refs:[project]});
  if(u.pathname==='/v1/projects')return j([{ref:project,status:'ACTIVE_HEALTHY',name:'Isolated PostgreSQL test'}]);
  try{const sql=JSON.parse(options.body).query;
   if(u.pathname==='/v1/projects/'+project+'/database/query/read-only'){const r=await db.query(sql);return j(r.rows,201);}
   if(u.pathname==='/v1/projects/'+project+'/database/query'){mutations++;await db.exec(sql);return j({},201);}
  }catch(error){console.log('Local PostgreSQL response:',error.message);return j({},500);}
  throw Error('Unexpected provider path');
 };
 const oauth=await post({action:'supabase_write_authorize'});assert.equal(oauth.status,200);const a=new URL((await oauth.json()).authorizeUrl),ck=oauth.headers.get('set-cookie').split(';')[0];
 const exchanged=await handler.fetch(new Request(BASE+'?provider=supabase-write&state='+a.searchParams.get('state')+'&code=local-code',{headers:{cookie:ck}}));assert.match(exchanged.headers.get('location'),/connected/);const session=exchanged.headers.getSetCookie().find(c=>c.startsWith('__Host-qc_sb_write_session')).split(';')[0];
 const columns=[{name:'id',type:'uuid',required:true,primaryKey:true},{name:'score',type:'integer',required:false,primaryKey:false},{name:'created_at',type:'timestamptz',required:false,primaryKey:false},{name:'data',type:'jsonb',required:false,primaryKey:false}];
 async function review(table){const r=await post({action:'supabase_write_review',spec:{table,columns}},session);assert.equal(r.status,200,await r.clone().text());return r.json();}
 async function execute(p){return post({action:'supabase_write_execute',plan:p.plan,confirmation:p.confirmation},session);}
 let plan=await review('studio_local_test');let result=await execute(plan);assert.equal(result.status,200,await result.clone().text());assert.equal((await result.json()).status,'verified');assert.equal(mutations,1);
 const count=await db.query('SELECT COUNT(*)::integer AS n FROM public.studio_local_test');assert.equal(count.rows[0].n,0);
 await db.exec('SET ROLE anon;');await assert.rejects(db.query('SELECT * FROM public.studio_local_test'),/permission denied/);await db.exec('RESET ROLE;');
 for(const role of ['anon','authenticated','service_role']){const grant=await db.query(`SELECT pg_catalog.has_table_privilege('${role}','public.studio_local_test','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS allowed`);assert.equal(grant.rows[0].allowed,false);}
 assert.equal((await post({action:'supabase_write_review',spec:{table:'studio_local_test',columns}},session)).status,409);
 // A customer-defined inherited default grant must fail the in-transaction
 // safety assertion; the table must not exist afterwards.
 await db.exec('CREATE ROLE inherited_extra; GRANT inherited_extra TO anon; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO inherited_extra;');
 plan=await review('studio_unsafe_default');result=await execute(plan);assert.equal(result.status,502,await result.clone().text());assert.equal((await result.json()).status,'unconfirmed');assert.equal(mutations,2);
 const exists=await db.query("SELECT to_regclass('public.studio_unsafe_default') IS NOT NULL AS occupied");assert.equal(exists.rows[0].occupied,false);
 assert.equal((await execute(plan)).status,429);assert.equal(mutations,2);
 console.log('Local PostgreSQL PASS: exact generated DDL executes atomically; empty relation, forced RLS, no client grants, role permission denial, existing-table rejection and inherited-privilege rollback.');
}finally{globalThis.fetch=oldFetch;for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await db.close();}

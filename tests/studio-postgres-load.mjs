// Optional integration test. Always create a new local cluster with a random password on
// loopback. This script accepts no connection URL or production credentials.
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {Client}=createRequire(import.meta.url)('pg');
const dir=mkdtempSync(join(tmpdir(),'qc-pg-')),data=join(dir,'data');
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:dir,env:{PATH:process.env.PATH,LANG:'C',HOME:dir},timeout:30000,stdio:'pipe'});
const source=file=>readFileSync(new URL('../supabase/'+file,import.meta.url),'utf8');
const clients=[];
let started=false;
try{
 assert.match(dir,/^\/[a-zA-Z0-9/._-]+$/);
 const port=await new Promise((resolve,reject)=>{
  const server=createServer();server.on('error',reject);
  server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));});
 });
 const password=crypto.randomUUID(),pw=join(dir,'secret');
 writeFileSync(pw,password,{mode:0o600});
 run('initdb',['-D',data,'-U','tester','-A','scram-sha-256','--pwfile',pw,'--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',join(dir,'test.log'),'-o',"-h 127.0.0.1 -p "+port+" -c unix_socket_directories='' ",'-w','start']);
 started=true;
 const connect=async()=>{
  const c=new Client({host:'127.0.0.1',port,password,user:'tester',database:'postgres',ssl:false,statement_timeout:8000,connectionTimeoutMillis:4000});
  await c.connect();clients.push(c);return c;
 };
 const db=await connect();
 assert.equal((await db.query('show data_directory')).rows[0].data_directory,data);
 await db.query('create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key,email text);');
 for(const migration of ['20261224193518_studio_collaboration','20261224201618_studio_team_workspaces_live'])await db.query(source('migrations/'+migration+'.sql'));
 for(const suite of ['studio_collaboration','studio_team_workspaces_live'])await db.query(source('tests/'+suite+'.sql'));
 const [a,b,t,p]=Array.from({length:4},()=>crypto.randomUUID());
 await db.query('insert into auth.users(id) values ($1),($2)',[a,b]);
 await db.query('set role service_role');
 const rpc=async(c,method,params)=>(await c.query('select public.studio_'+method+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') as result',params)).rows[0].result;
 const start=await rpc(db,'collab',[a,'create',p,null,null,null,'Concurrency',{'a.txt':'start'}]);
 let revision=start.project.revision;
 for(const [actor,op,pid,rev,member,role,name] of [[a,'create',null,null,null,null,'Test'],[a,'link',p,revision],[a,'invite',null,null,b,'editor'],[b,'accept']]){
  const result=await rpc(db,'team',[actor,op,t,pid,rev,member,role,name,null]);
  assert.ok(result.ok||result.team,result.error);
 }
 const writers=await Promise.all(Array.from({length:20},async()=>{const c=await connect();await c.query('set role service_role');return c;}));
 const timings=[];
 for(let i=0;i<10;i++){
  const results=await Promise.all(writers.map(async(c,n)=>{
   const started=performance.now(),files={'a.txt':i+'-'+n};
   const result=n%2?await rpc(c,'team',[b,'publish',t,p,revision,null,null,'Concurrency',files]):await rpc(c,'collab',[a,'publish',p,revision,null,null,'Concurrency',files]);
   timings.push(performance.now()-started);return result;
  }));
  const winner=results.findIndex(r=>r.project);
  assert.notEqual(winner,-1);
  assert.equal(results.filter(r=>r.error==='conflict').length,19);
  revision=results[winner].project.revision;
  const read=await rpc(db,'team',[b,'read',t,p,revision,null,null,null,null]);
  assert.deepEqual(read.files,{'a.txt':i+'-'+winner});
 }
 timings.sort((a,b)=>a-b);
 console.log('Local PostgreSQL role and access tests, 20 clients, 200 competing direct/team publishes, 10 commits, 190 conflicts, p95 '+timings[189].toFixed(1)+' ms PASS');
}catch(error){try{console.error(readFileSync(join(dir,'test.log'),'utf8').slice(-1500));}catch{}throw error;}finally{
 await Promise.allSettled(clients.map(c=>c.end()));
 if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
 rmSync(dir,{recursive:true,force:true});
}

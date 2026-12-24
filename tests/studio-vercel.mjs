import assert from 'node:assert/strict';
import {studioVercelConfig,startStudioVercel,completeStudioVercel,currentVercelSession,studioVercelProjects,studioVercelDeployments,studioVercelLogs,VERCEL_CALLBACK} from '../lib/studio-vercel.js';
import {signSnapshot} from '../lib/github-studio.js';
const envKeys=['VERCEL_STUDIO_INTEGRATION_ID','VERCEL_STUDIO_INTEGRATION_SECRET','VERCEL_STUDIO_INTEGRATION_SLUG','VERCEL_STUDIO_SESSION_SECRET'];
for(const k of envKeys)delete process.env[k];assert.equal(studioVercelConfig(),null);assert.throws(()=>startStudioVercel('a'),/setup/);
Object.assign(process.env,{VERCEL_STUDIO_INTEGRATION_ID:'oac_syntheticid',VERCEL_STUDIO_INTEGRATION_SECRET:'synthetic-vercel-secret',VERCEL_STUDIO_INTEGRATION_SLUG:'quantum-studio-test',VERCEL_STUDIO_SESSION_SECRET:'synthetic-session-key-separate-at-least-32',SUPABASE_SECRET_KEY:'synthetic'});
const install='icfg_installation123',team='team_team12345',project='prj_project123',deployment='dpl_deploy12345',head='a'.repeat(40),repo='example/demo';
let calls=[],mode='normal';
const j=(v,s=200)=>Response.json(v,{status:s});
const fetchImpl=async(url,opt={})=>{
 const u=new URL(url);calls.push({url,method:opt.method,body:opt.body});assert.equal(u.origin,'https://api.vercel.com');assert.equal(opt.redirect,'error');
 if(u.pathname==='/v2/oauth/access_token'){
  const form=new URLSearchParams(opt.body);assert.equal(form.get('client_id'),'oac_syntheticid');assert.equal(form.get('client_secret'),'synthetic-vercel-secret');
  if(form.has('code')){assert.equal(form.get('redirect_uri'),VERCEL_CALLBACK);return j({installation_id:install,team_id:team,access_token:'NEVER_REUSE_EXCHANGE_TOKEN'});}
  assert.equal(form.get('grant_type'),'client_credentials');assert.equal(form.get('installation_id'),install);return j({access_token:'short-lived-synthetic',expires_in:3600,installation_id:install});
 }
 assert.equal(opt.method,'GET');assert.equal(opt.headers.Authorization,'Bearer short-lived-synthetic');assert.equal(u.searchParams.get('teamId'),team);
 if(u.pathname==='/v9/projects')return j({projects:[{id:project,name:'Demo',link:{type:'github',org:'example',repo:'demo'}},{id:'invalid/../../',name:'bad'}]});
 if(u.pathname==='/v9/projects/'+project)return j({id:project,name:'Demo',link:{type:'github',org:'example',repo:mode==='different'?'different':'demo'}});
 if(u.pathname==='/v6/deployments'){
  assert.equal(u.searchParams.get('projectId'),project);assert.equal(u.searchParams.get('meta-githubCommitSha'),mode==='different'?null:head);
  return j({deployments:[{uid:deployment,projectId:project,state:'READY',target:'production',created:123,meta:{githubCommitSha:head,secret:'DO_NOT_EXPOSE'}},{uid:'dpl_other123',projectId:'prj_other123',state:'READY',target:'production',meta:{githubCommitSha:head}},{uid:'dpl_wrongsha123',state:'READY',target:'production',meta:{githubCommitSha:'b'.repeat(40)}}]});
 }
 if(u.pathname==='/v13/deployments/'+deployment)return j({id:deployment,projectId:project});
 if(u.pathname==='/v3/deployments/'+deployment+'/events')return j([{text:'Build completed'},{text:'API_KEY=secret-value'}]);
 throw Error('Unexpected '+url);
};
const start=startStudioVercel('owner-a'),auth=new URL(start.authorizeUrl);
assert.equal(auth.origin,'https://vercel.com');assert.equal(auth.pathname,'/integrations/quantum-studio-test/new');assert(!start.cookie.includes('owner-a'));
await assert.rejects(completeStudioVercel({cookie:start.cookie,state:'wrong',code:'test',fetchImpl}),/state/);assert.equal(calls.length,0);
const sessionCookie=await completeStudioVercel({cookie:start.cookie,state:auth.searchParams.get('state'),code:'synthetic-code',fetchImpl});assert(!sessionCookie.includes('NEVER_REUSE_EXCHANGE_TOKEN'));assert(!sessionCookie.includes(install));
const session=currentVercelSession(sessionCookie,'owner-a');assert(session);assert.equal(currentVercelSession(sessionCookie,'owner-b'),null);
const projects=await studioVercelProjects(session,fetchImpl);assert.equal(projects.projects.length,1);assert(!JSON.stringify(projects).includes('short-lived-synthetic'));assert(!projects.projects[0].ref.includes(project));
const snapshot={repo,branch:'main',baseBranch:'main',head,tree:'b'.repeat(40),writable:false,manifest:[]};snapshot.signature=signSnapshot(snapshot,'owner-a');
const result=await studioVercelDeployments({session,ref:projects.projects[0].ref,snapshot,fetchImpl});assert.equal(result.exactCommit,head);assert.equal(result.deployments.length,1);assert.equal(result.deployments[0].state,'READY');assert(!JSON.stringify(result).includes('DO_NOT_EXPOSE'));
const logs=await studioVercelLogs({session,ref:result.deployments[0].logRef,fetchImpl});assert(logs.lines.includes('Build completed'));assert(logs.lines.includes('[Potential credential-related log line omitted]'));assert(!JSON.stringify(logs).includes('secret-value'));
let before=calls.length;await assert.rejects(studioVercelDeployments({session:{...session,owner:'owner-b'},ref:projects.projects[0].ref,snapshot:null,fetchImpl}),/authorized/);assert.equal(calls.length,before);
await assert.rejects(studioVercelDeployments({session,ref:projects.projects[0].ref,snapshot:{...snapshot,head:'c'.repeat(40)},fetchImpl}),/verified/);assert.equal(calls.length,before);
mode='different';const unlinked=await studioVercelDeployments({session,ref:projects.projects[0].ref,snapshot,fetchImpl});assert.equal(unlinked.exactCommit,null);
assert(calls.every(c=>c.method==='GET'||c.url==='https://api.vercel.com/v2/oauth/access_token'));
console.log('Vercel integration PASS: configuration fails closed, state and owner binding, short-lived tokens only, authorized project and deployment selection, exact commit isolation, explicit redacted logs, read-only API.');

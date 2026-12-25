import assert from 'node:assert/strict';
import handler from '../api/github.js';
const A='a1700000-0000-4000-8000-000000000001',B='b1700000-0000-4000-8000-000000000002',C='c1700000-0000-4000-8000-000000000003',T='a1700000-0000-4000-8000-000000000020',P='a1700000-0000-4000-8000-000000000010',R='a1700000-0000-4000-8000-000000000011',N='a1700000-0000-4000-8000-000000000012';
let actor=A,anonymous=false,banned=false,quota=1,calls=[],override=null;
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'synthetic-server-key'});
const json=(v,status=200)=>Response.json(v,{status});
const team=role=>({id:T,owner:A,name:'Private Team',role,state:'active',updatedAt:'2026-12-25T00:00:00Z'});
const project=(role,rev=R)=>({id:P,team:T,owner:A,name:'Shared',revision:rev,role,updatedAt:'2026-12-25T00:00:00Z'});
globalThis.fetch=async(path,opt={})=>{
 if(path.includes('/auth/v1/user'))return json({id:actor,is_anonymous:anonymous});
 if(path.includes('blocked_users'))return json(banned?[{ban_type:'permanent'}]:[]);
 if(path.includes('consume_guest_message'))return json(quota);
 if(!path.endsWith('/rpc/studio_team')&&!path.endsWith('/rpc/studio_live'))throw Error('Unexpected upstream');
 const p=JSON.parse(opt.body);calls.push({path,p});assert.equal(p.p_actor,actor);assert.equal(opt.headers.apikey,'synthetic-server-key');assert.equal(opt.headers.Authorization,'Bearer synthetic-server-key');
 if(override){const val=override;override=null;return json(val);}
 if(path.endsWith('/studio_live'))return json(actor===C?{error:'unavailable'}:{projectId:P,teamId:p.p_team,scope:p.p_scope,role:actor===A?'owner':'editor',revision:R,activeCount:2});
 if(p.p_action==='list')return json({teams:actor===C?[]:[team(actor===A?'owner':'editor')]});
 if(p.p_action==='create')return json({team:team('owner')});
 if(p.p_action==='projects')return json(actor===C?{error:'unavailable'}:{projects:[project(actor===A?'owner':'editor')]});
 if(p.p_action==='read')return json(actor===C?{error:'unavailable'}:{project:project(actor===A?'owner':'editor'),files:{'index.html':'safe'}});
 if(p.p_action==='publish')return json(actor===C?{error:'forbidden'}:p.p_revision===R?{project:project(actor===A?'owner':'editor',N)}:{error:'conflict'});
 return json({ok:true});
};
const req=(body,{auth=true,origin='https://quantum-core-ai.vercel.app'}={})=>handler.fetch(new Request('https://quantum-core-ai.vercel.app/api/github',{method:'POST',headers:{Origin:origin,...(auth?{Authorization:'Bearer synthetic-user'}:{})},body:JSON.stringify(body)}));
let r=await req({action:'team_list'},{auth:false});assert.equal(r.status,401);
r=await req({action:'team_list'},{origin:'https://evil.invalid'});assert.equal(r.status,403);
anonymous=true;r=await req({action:'live_watch',scope:'direct',teamId:null,projectId:P});assert.equal(r.status,401);anonymous=false;
banned=true;r=await req({action:'team_list'});assert.equal(r.status,403);banned=false;
const malformed=[
 {action:'team_list',actor:B},{action:'team_invite',teamId:T,memberId:A,role:'editor'},
 {action:'team_invite',teamId:T,memberId:B,role:'owner'},{action:'team_read',teamId:'bad',projectId:P,revision:R},
 {action:'live_watch',scope:'direct',teamId:T,projectId:P},{action:'live_watch',scope:'team',teamId:null,projectId:P},
 {action:'live_watch',scope:'team',teamId:T,projectId:P,files:{a:'private'}},
 {action:'team_create',teamId:T,name:'sba_'+'a'.repeat(32)},
 {action:'team_publish',teamId:T,projectId:P,revision:R,name:'Shared',files:{'.env':'private'}}
];
for(const body of malformed){r=await req(body);assert.equal(r.status,400,JSON.stringify(body));}
assert.equal(calls.length,0);
quota=101;r=await req({action:'live_watch',scope:'team',teamId:T,projectId:P});assert.equal(r.status,429);assert.equal(calls.length,0);quota=1;
r=await req({action:'team_create',teamId:T,name:'Private Team'});assert.equal(r.status,200);
r=await req({action:'team_list'});let data=await r.json();assert.equal(data.accountId,A);assert.equal(data.teams[0].role,'owner');assert(!JSON.stringify(data).includes('synthetic-server'));
r=await req({action:'team_link',teamId:T,projectId:P,revision:R});assert.equal(r.status,200);assert.equal(calls.at(-1).p.p_project,P);assert.equal(calls.at(-1).p.p_revision,R);
actor=B;r=await req({action:'team_projects',teamId:T});data=await r.json();assert.equal(data.projects[0].role,'editor');
r=await req({action:'team_read',teamId:T,projectId:P,revision:R});data=await r.json();assert.equal(data.files['index.html'],'safe');
r=await req({action:'team_publish',teamId:T,projectId:P,revision:R,name:'Shared',files:{'index.html':'new'}});data=await r.json();assert.equal(data.project.revision,N);
r=await req({action:'team_publish',teamId:T,projectId:P,revision:N,name:'Shared',files:{'index.html':'stale'}});assert.equal(r.status,409);
r=await req({action:'live_watch',scope:'team',teamId:T,projectId:P});data=await r.json();assert.equal(data.accountId,B);assert.equal(data.activeCount,2);assert(!Object.hasOwn(data,'files'));assert.equal(r.headers.get('Cache-Control'),'no-store');
override={projectId:P,teamId:T,scope:'team',role:'editor',revision:R,activeCount:2,files:{a:'unsafe'}};r=await req({action:'live_watch',scope:'team',teamId:T,projectId:P});assert.equal(r.status,503);
override={projectId:P,teamId:T,scope:'team',role:'editor',revision:R,activeCount:999};r=await req({action:'live_watch',scope:'team',teamId:T,projectId:P});assert.equal(r.status,503);
override={project:project('editor'),files:{'.env':'private'}};r=await req({action:'team_read',teamId:T,projectId:P,revision:R});assert.equal(r.status,400);
actor=C;r=await req({action:'team_read',teamId:T,projectId:P,revision:R});assert.equal(r.status,404);
r=await req({action:'live_watch',scope:'team',teamId:T,projectId:P});assert.equal(r.status,404);
r=await req({action:'team_publish',teamId:T,projectId:P,revision:R,name:'Shared',files:{a:'forged'}});assert.equal(r.status,403);
console.log('Team/live API: verified account, exact identity, scope/role/request validation, quota, server-only RPC, credential rejection, CAS, no raw presence/file leakage PASS');
const lease={action:'team_draft_ticket',scope:'team',teamId:T,projectId:P,revision:R,room:'a'.repeat(64)};
assert.equal((await req(lease)).status,404);
actor=A;
const originalNow=Date.now;let now=1000000;Date.now=()=>now;
try{
 const owner=await (await req(lease)).json();
 assert.match(owner.topic,/^[a-f0-9]{64}$/);assert.notEqual(owner.topic,owner.key);
 assert.equal(owner.ttl,20000);
 actor=B;
 const editor=await (await req(lease)).json();
 assert.equal(editor.key,owner.key);assert.equal(editor.topic,owner.topic);
 now+=20000;
 const renewed=await (await req(lease)).json();
 assert.equal(renewed.topic,editor.topic);assert.notEqual(renewed.key,editor.key);
 for(const extra of [{scope:'direct',teamId:null},{room:'b'.repeat(64)}]){
  const other=await (await req({...lease,...extra})).json();
  assert.notEqual(other.topic,editor.topic);assert.notEqual(other.key,renewed.key);
 }
 assert.equal((await req({...lease,revision:N})).status,409);
 override={projectId:P,teamId:T,scope:'team',role:'viewer',revision:R,activeCount:2};
 assert.equal((await req(lease)).status,403);
 for(const extra of [{room:'bad'},{files:{}},{account:A}])assert.equal((await req({...lease,...extra})).status,400);
 quota=101;assert.equal((await req(lease)).status,429);
}finally{Date.now=originalNow;}
console.log('Shared draft server: editor-only, scope isolation, key renewal, revision and quota passed');

import assert from 'node:assert/strict';
import handler from '../api/github.js';
import {validateCollaborationSnapshot} from '../lib/studio-collaboration.js';
const A='c1600000-0000-4000-8000-000000000001',B='c1600000-0000-4000-8000-000000000002',C='c1600000-0000-4000-8000-000000000003',P='c1600000-0000-4000-8000-000000000010',R='c1600000-0000-4000-8000-000000000011',NEXT='c1600000-0000-4000-8000-000000000012';
const url='https://quantum-core-ai.vercel.app/api/github';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'synthetic-server-key'});
let actor=A,anonymous=false,banned=false,quota=1,rpc=[],override=null;
const summary=(role='owner',revision=R)=>({id:P,owner:A,name:'Test website',revision,role,state:'active',updatedAt:'2026-12-25T00:00:00Z'});
const j=(v,status=200)=>Response.json(v,{status});
globalThis.fetch=async(path,opt={})=>{
 if(path.includes('/auth/v1/user'))return j({id:actor,is_anonymous:anonymous});
 if(path.includes('blocked_users'))return j(banned?[{ban_type:'permanent'}]:[]);
 if(path.includes('consume_guest_message'))return j(quota);
 if(path.endsWith('/rpc/studio_collab')){
  assert.equal(opt.headers.apikey,'synthetic-server-key');assert.equal(opt.headers.Authorization,'Bearer synthetic-server-key');
  const p=JSON.parse(opt.body);rpc.push(p);assert.equal(p.p_actor,actor);
  if(override){const value=override;override=null;return j(value);}
  if(p.p_action==='list')return j({projects:actor===A?[summary()]:actor===B?[summary('editor')]:[]});
  if(p.p_action==='create')return j({project:summary()});
  if(p.p_action==='read')return j(actor===C?{error:'unavailable'}:{project:summary(actor===A?'owner':'editor',p.p_revision),files:{'index.html':'safe'}});
  if(p.p_action==='publish')return j(actor===C?{error:'forbidden'}:p.p_revision===R?{project:summary(actor===A?'owner':'editor',NEXT)}:{error:'conflict'});
  if(p.p_action==='members')return j(actor===A?{members:[{id:B,role:'editor',state:'active'}]}:{error:'forbidden'});
  return j({ok:true});
 }
 throw Error('Unexpected upstream '+path);
};
const req=(body,{auth=true,origin='https://quantum-core-ai.vercel.app'}={})=>handler.fetch(new Request(url,{method:'POST',headers:{Origin:origin,...(auth?{Authorization:'Bearer synthetic-user-token'}:{})},body:JSON.stringify(body)}));
let r=await req({action:'collab_list'},{auth:false});assert.equal(r.status,401);
r=await req({action:'collab_list'},{origin:'https://evil.invalid'});assert.equal(r.status,403);
anonymous=true;r=await req({action:'collab_list'});assert.equal(r.status,401);anonymous=false;
banned=true;r=await req({action:'collab_list'});assert.equal(r.status,403);banned=false;
r=await req({action:'collab_list',actor:B});assert.equal(r.status,400);
r=await req({action:'collab_invite',projectId:P,memberId:A,role:'editor'});assert.equal(r.status,400);
r=await req({action:'collab_invite',projectId:P,memberId:B,role:'owner'});assert.equal(r.status,400);
r=await req({action:'collab_read',projectId:'../evil',revision:R});assert.equal(r.status,400);
for(const files of [{'.env':'secret'},{'.git/config':'private'}, {'src/.git/config':'private'}, {'../test':'bad'}, {'a%2fhidden':'bad'},{'secret.json':'private'},{'normal.js':'const token="synthetic-secret-123"'},{'notes.txt':'sba_'+'a'.repeat(32)},{'auth.js':'Bearer '+'x'.repeat(40)},JSON.parse('{"__proto__":"bad"}'),{'okay.js':2},{}]){
 r=await req({action:'collab_create',projectId:P,name:'Test website',files});assert.equal(r.status,400,JSON.stringify(files));
}
r=await req({action:'collab_create',projectId:P,name:'Test website',files:{'index.html':'💥'.repeat(180000)}});assert.equal(r.status,413);
assert.equal(rpc.length,0,'untrusted request must never reach database RPC');
quota=999;r=await req({action:'collab_list'});assert.equal(r.status,429);assert.equal(rpc.length,0);quota=1;
r=await req({action:'collab_create',projectId:P,name:'Test website',files:{'index.html':'safe'}});assert.equal(r.status,200);let data=await r.json();assert.equal(data.project.id,P);assert(!JSON.stringify(data).includes('synthetic-server-key'));
r=await req({action:'collab_list'});data=await r.json();assert.equal(data.accountId,A);assert.equal(data.projects[0].role,'owner');assert.equal(r.headers.get('Cache-Control'),'no-store');assert(!('files' in data.projects[0]));
r=await req({action:'collab_invite',projectId:P,memberId:B,role:'editor'});assert.equal(r.status,200);assert.equal(rpc.at(-1).p_member,B);assert.equal(rpc.at(-1).p_role,'editor');
actor=B;r=await req({action:'collab_list'});data=await r.json();assert.equal(data.accountId,B);assert.equal(data.projects[0].role,'editor');
r=await req({action:'collab_members',projectId:P});assert.equal(r.status,403);
r=await req({action:'collab_read',projectId:P,revision:R});data=await r.json();assert.equal(data.files['index.html'],'safe');
r=await req({action:'collab_publish',projectId:P,revision:R,name:'Test website',files:{'index.html':'new'}});data=await r.json();assert.equal(data.project.revision,NEXT);assert.equal(rpc.at(-1).p_revision,R);
r=await req({action:'collab_publish',projectId:P,revision:NEXT,name:'Test website',files:{'index.html':'stale'}});assert.equal(r.status,409);
actor=C;r=await req({action:'collab_read',projectId:P,revision:R});assert.equal(r.status,404);
r=await req({action:'collab_publish',projectId:P,revision:R,name:'Test website',files:{'index.html':'forged'}});assert.equal(r.status,403);
override={project:summary(),files:{'.env':'unsafe'}};r=await req({action:'collab_read',projectId:P,revision:R});assert.equal(r.status,503);
actor=A;override={project:summary(),files:{'.env':'unsafe'}};r=await req({action:'collab_read',projectId:P,revision:R});assert.equal(r.status,400);
assert.doesNotThrow(()=>validateCollaborationSnapshot('Unicode',{ 'src/مثال.js':'const x = "hello";'}));
console.log('Collaboration API: verified real-account gate, same-origin, identity binding, action allowlist, payload exclusions, quota, conflict and permission errors, no secret exposure PASS');

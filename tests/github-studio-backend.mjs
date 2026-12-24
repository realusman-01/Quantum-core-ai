import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {repoName,safeTrackedPath,importRepository,verifySnapshot,commitRepository,sealSession,openSession,signSnapshot,LIMITS} from '../lib/github-studio.js';
Object.assign(process.env,{SUPABASE_SECRET_KEY:'synthetic-backend-secret',GITHUB_APP_CLIENT_ID:'test-id',GITHUB_APP_CLIENT_SECRET:'test-secret',GITHUB_APP_SLUG:'test-quantum',GITHUB_SESSION_SECRET:'synthetic-session-key-that-is-at-least-32-bytes'});
const sha=(n)=>n.repeat(40);
const hash=text=>createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex');
const owner='user-a',repo='example/demo',head=sha('1'),tree=sha('2'),nextTree=sha('3'),commit=sha('4'),op='a'.repeat(32),work='qc-studio/'+op;
const good={path:'src/app.js',mode:'100644',type:'blob',sha:hash('let x=1;'),size:8};
const privateFile={path:'.env',mode:'100644',type:'blob',sha:sha('5'),size:10};
const binary={path:'logo.png',mode:'100644',type:'blob',sha:sha('6'),size:99};
const workflow={path:'.github/workflows/ci.yml',mode:'100644',type:'blob',sha:sha('7'),size:50};
const entries=[good,privateFile,binary,workflow];
let calls=[],heads={},trees={},commitBody=null,remoteOps=0,expectedParent=head;let authToken='mock';
const j=(v,s=200)=>Response.json(v,{status:s});
function reset(){calls=[];heads={main:{sha:head,commit:{tree:{sha:tree},message:'Base'},parents:[]}};trees={[tree]:entries};commitBody=null;remoteOps=0;expectedParent=head;}
reset();
const bytes=new Uint8Array(24);bytes.set([0x50,0x4b]);
const fetchImpl=async (url,opt={})=>{
 calls.push({url,method:opt.method||'GET',body:opt.body?JSON.parse(opt.body):null,authorization:opt.headers?.Authorization});
 const path=new URL(url).pathname,method=opt.method||'GET';
 if(url.startsWith('https://codeload.github.com/')){assert.equal(opt.headers?.Authorization,undefined);return new Response(bytes);}
 if(path==='/repos/example/demo')return j({full_name:repo,default_branch:'main',private:false,permissions:{push:true}});
 if(path==='/user/installations')return j({installations:[{id:1}]});
 if(path==='/user/installations/1/repositories')return j({repositories:[{full_name:repo,permissions:{push:true},default_branch:'main'}]});
 if(path.startsWith('/repos/example/demo/git/ref/heads/')){
  const branch=decodeURIComponent(path.slice('/repos/example/demo/git/ref/heads/'.length));return heads[branch]?j({ref:'refs/heads/'+branch,object:{type:'commit',sha:heads[branch].sha}}):j({message:'Reference does not exist'},404);
 }
 if(path.startsWith('/repos/example/demo/commits/')){
  const id=decodeURIComponent(path.slice('/repos/example/demo/commits/'.length));const found=Object.values(heads).find(x=>x.sha===id);return found?j(found):j({message:'No commit found for SHA'},422);
 }
 if(path.startsWith('/repos/example/demo/git/trees/')&&method==='GET'){
  const id=path.split('/').at(-1);return j({truncated:false,tree:trees[id]||[]});
 }
 if(path.startsWith('/repos/example/demo/zipball/'))return new Response(null,{status:302,headers:{location:'https://codeload.github.com/example/demo/zip/'+head}});
 if(path==='/repos/example/demo/git/blobs'){remoteOps++;const text=Buffer.from(JSON.parse(opt.body).content,'base64').toString();return j({sha:hash(text)});}
 if(path==='/repos/example/demo/git/trees'&&method==='POST'){
  remoteOps++;const data=JSON.parse(opt.body);assert.equal(data.base_tree,tree);
  const m=new Map(entries.map(x=>[x.path,x]));for(const op of data.tree){if(op.sha===null)m.delete(op.path);else m.set(op.path,{...op,type:'blob'});}trees[nextTree]=[...m.values()];return j({sha:nextTree});
 }
 if(path==='/repos/example/demo/git/commits'&&method==='POST'){remoteOps++;commitBody=JSON.parse(opt.body);assert.deepEqual(commitBody.parents,[expectedParent]);return j({sha:commit});}
 if(path==='/repos/example/demo/git/refs'&&method==='POST'){remoteOps++;const data=JSON.parse(opt.body);assert.equal(data.ref,'refs/heads/'+work);heads[work]={sha:commit,commit:{tree:{sha:nextTree},message:commitBody.message},parents:[{sha:expectedParent}]};return j({ref:data.ref,object:{sha:commit}});}
 throw Error('Unexpected '+method+' '+url);
};
for(const value of ['https://github.com/example/demo','example/demo','https://github.com/example/demo.git'])assert.equal(repoName(value),repo);
for(const value of ['https://evil.invalid/example/demo','https://github.com@evil.invalid/example/demo','https://github.com/example/demo/tree/main','../demo','https://github.com/example/demo?secret=1'])assert.throws(()=>repoName(value));
for(const path of ['src/app.js','index.html','README.md','nested/data.json'])assert(safeTrackedPath(path),path);
for(const path of ['../secret','.env','.github/workflows/ci.yml','logo.png','node_modules/a.js','a/.git/file.txt','foo%2fbar.js','__proto__/x.js'])assert(!safeTrackedPath(path),path);
const publicImport=await importRepository({repo,branch:'',owner,fetchImpl});assert.equal(publicImport.snapshot.writable,false);assert.equal(publicImport.omitted,3);assert.equal(publicImport.snapshot.manifest.length,1);assert(verifySnapshot(publicImport.snapshot,owner));assert(!verifySnapshot(publicImport.snapshot,'other'));
assert(calls.filter(c=>c.url.includes('github.com')).every(c=>c.authorization===undefined));
reset();const authenticated=await importRepository({repo,branch:'main',owner,token:authToken,fetchImpl});assert(authenticated.snapshot.writable);const snap=authenticated.snapshot;
assert(!verifySnapshot({...snap,manifest:[...snap.manifest,privateFile]},owner));assert(!verifySnapshot({...snap,head:sha('a')},owner));
const changes=[{type:'write',path:'src/app.js',content:'let x=2;'},{type:'write',path:'src/new.json',content:'{"ok":true}'}];
await assert.rejects(commitRepository({snapshot:snap,changes:[{type:'delete',path:'.env'}],token:authToken,owner,operationId:op,fetchImpl}),/protected|untracked/);
await assert.rejects(commitRepository({snapshot:snap,changes:[{type:'write',path:'src/bad.js',content:'let a = ;'}],token:authToken,owner,operationId:op,fetchImpl}),/syntax/);
assert.equal(remoteOps,0);
// Only a definitive 404 from the exact work-branch reference permits creation.
const refRejected=async(url,opt)=>url.endsWith('/git/ref/heads/'+work)?j({message:'Validation failed'},422):fetchImpl(url,opt);
await assert.rejects(commitRepository({snapshot:snap,changes,token:authToken,owner,operationId:op,fetchImpl:refRejected}),/rejected/);assert.equal(remoteOps,0);
const refExistsButCommitMissing=async(url,opt)=>url.endsWith('/git/ref/heads/'+work)?j({ref:'refs/heads/'+work,object:{type:'commit',sha:commit}}):url.endsWith('/commits/'+commit)?j({},404):fetchImpl(url,opt);
await assert.rejects(commitRepository({snapshot:snap,changes,token:authToken,owner,operationId:op,fetchImpl:refExistsButCommitMissing}),/not found/);assert.equal(remoteOps,0);
const receipt=await commitRepository({snapshot:snap,changes,message:'QA implementation',token:authToken,owner,operationId:op,fetchImpl});assert.equal(receipt.snapshot.branch,work);assert.equal(receipt.snapshot.head,commit);assert.equal(heads.main.sha,head);assert(trees[nextTree].some(x=>x.path==='.env'&&x.sha===privateFile.sha));assert(trees[nextTree].some(x=>x.path==='logo.png'&&x.sha===binary.sha));assert.equal(receipt.snapshot.manifest.length,2);assert(verifySnapshot(receipt.snapshot,owner));assert(calls.every(c=>!(c.method==='PATCH'&&c.url.endsWith('/main'))));
assert(calls.some(c=>c.url.endsWith('/git/ref/heads/'+work)));assert(!calls.some(c=>c.url.includes('/commits/qc-studio')));
const before=remoteOps;const recovered=await commitRepository({snapshot:snap,changes,message:'QA implementation',token:authToken,owner,operationId:op,fetchImpl});assert(recovered.recovered);assert.equal(recovered.snapshot.head,receipt.snapshot.head);assert.equal(remoteOps,before);
await assert.rejects(commitRepository({snapshot:snap,changes:[{type:'write',path:'src/app.js',content:'let x=3;'}],token:authToken,owner,operationId:op,fetchImpl}),/did not match/);assert.equal(remoteOps,before);
// A user may merge and delete a work branch in GitHub while keeping Studio open.
const removedBranch='qc-studio/'+'b'.repeat(32),mergedHead=sha('c');
const deletedSnapshot={...snap,branch:removedBranch,head:sha('b')};deletedSnapshot.signature=signSnapshot(deletedSnapshot,owner);
reset();heads.main.sha=mergedHead;expectedParent=mergedHead;
const continued=await commitRepository({snapshot:deletedSnapshot,changes,token:authToken,owner,operationId:op,fetchImpl});
assert.equal(continued.snapshot.branch,work);assert.equal(continued.snapshot.baseBranch,'main');assert.equal(heads.main.sha,mergedHead);assert.deepEqual(commitBody.parents,[mergedHead]);assert(verifySnapshot(continued.snapshot,owner));
assert(calls.every(c=>!(c.method==='PATCH'&&c.url.endsWith('/main'))));
const continuedWrites=remoteOps;const replay=await commitRepository({snapshot:deletedSnapshot,changes,token:authToken,owner,operationId:op,fetchImpl});assert(replay.recovered);assert.equal(remoteOps,continuedWrites);
reset();heads.main.sha=mergedHead;heads.main.commit.tree.sha=sha('e');
await assert.rejects(commitRepository({snapshot:deletedSnapshot,changes,token:authToken,owner,operationId:op,fetchImpl}),/base branch has different files/);assert.equal(remoteOps,0);
reset();const collision={...deletedSnapshot,branch:work};collision.signature=signSnapshot(collision,owner);
await assert.rejects(commitRepository({snapshot:collision,changes,token:authToken,owner,operationId:op,fetchImpl}),/no longer exists/);assert.equal(remoteOps,0);
const secret=sealSession({owner,token:'some-private-provider-token',exp:Date.now()+10000});assert(!secret.includes('some-private'));assert.equal(openSession(secret)?.owner,owner);assert.equal(openSession(secret.slice(0,-4)+'AAAA'),null);assert.equal(openSession(sealSession({owner,exp:Date.now()-1})),null);
console.log('GitHub backend PASS: URL/path allowlist, public read-only/auth install, verified signed manifest, protected/invalid file rejection, work branch only, preserved omitted files, idempotent interrupted commit recovery, secure encrypted session.');

const {deploymentReport}=await import('../lib/github-studio.js');
const reportFor=async (mode,who=owner)=>deploymentReport({snapshot:snap,owner:who,token:authToken,fetchImpl:async(url,opt)=>{
 assert.equal(opt.method||'GET','GET');
 const revision=mode==='moved'?sha('8'):snap.head;
 if(url.includes('/git/ref/'))return Response.json({ref:'refs/heads/main',object:{type:'commit',sha:revision}});
 if(url.includes('/commits/'))return Response.json({sha:revision,commit:{tree:{sha:tree}}});
 if(url.includes('/statuses?'))return Response.json([{state:'success',target_url:'https://example.invalid/private'}]);
 if(url.includes('/deployments?'))return mode==='denied'?new Response('',{status:403}):Response.json([{id:1,sha:head,environment:'Preview'},{id:2,sha:sha('8')}]);
 return Response.json({default_branch:'main',private:mode==='private'});
}});
assert.deepEqual(await reportFor('ok'),{head,current:true,publicDefault:true,deployments:[{environment:'Preview',state:'success'}]});
assert.equal((await reportFor('private')).publicDefault,false);
assert.equal((await reportFor('moved')).current,false);
assert.equal((await reportFor('denied')).unavailable,true);
await assert.rejects(reportFor('ok','another-owner'),e=>e.status===403);
console.log('Deployment status, current revision, access checks PASS');

const {repositoryOverview}=await import('../lib/github-studio.js');
const workSnapshot={...snap,branch:'qc-studio/'+'1'.repeat(32),baseBranch:'main'};workSnapshot.signature=signSnapshot(workSnapshot,owner);
let overviewCalls=[];
const overviewFor=(mode,who=owner,snapshot=workSnapshot,token=authToken)=>repositoryOverview({snapshot,owner:who,token,fetchImpl:async(url,opt)=>{
 overviewCalls.push(url);assert.equal(opt.method||'GET','GET');
 const u=new URL(url),p=decodeURIComponent(u.pathname);
 assert.equal(u.hostname,'api.github.com');
 if(p==='/repos/example/demo')return j({full_name:'example/demo',default_branch:'main',private:mode==='private'});
 if(p.includes('/git/ref/heads/'))return mode==='deleted'?j({},404):j({ref:'refs/heads/'+snapshot.branch,object:{type:'commit',sha:mode==='moved'?sha('8'):snapshot.head}});
 if(p.includes('/commits/'))return j({sha:mode==='moved'?sha('8'):snapshot.head,commit:{tree:{sha:snapshot.tree}}});
 if(p.endsWith('/branches')){assert.equal(u.searchParams.get('per_page'),'20');return j([{name:'main',commit:{sha:head},protected:true},{name:'../bad',commit:{sha:head}},{name:'feature/a',commit:{sha:head}}]);}
 if(p.endsWith('/commits')){assert.equal(u.searchParams.get('sha'),snapshot.head);return j([{sha:head,commit:{message:'first line\nsecret extra',committer:{date:'2026-12-24T00:00:00Z'}},html_url:'https://evil.invalid'}]);}
 if(p.endsWith('/pulls')){assert.equal(u.searchParams.get('head'),'example:'+snapshot.branch);assert.equal(u.searchParams.get('base'),'main');return mode==='denied'?j({},403):j([{number:5,title:'Review',state:'open',head:{ref:snapshot.branch,repo:{full_name:repo}},base:{ref:'main',repo:{full_name:repo}},html_url:'https://evil.invalid'},{number:6,title:'Wrong repo',state:'open',head:{ref:snapshot.branch,repo:{full_name:'other/repo'}},base:{ref:'main',repo:{full_name:repo}}}]);}
 throw Error('Unexpected overview URL');
}});
const overview=await overviewFor('ok');assert(overview.current);assert.equal(overview.remoteHead,workSnapshot.head);assert.deepEqual(overview.branches.map(x=>x.name),['main','feature/a']);assert.deepEqual(overview.commits,[{sha:head,message:'first line',date:'2026-12-24T00:00:00Z'}]);assert.deepEqual(overview.pullRequests,[{number:5,title:'Review',state:'open'}]);assert(!JSON.stringify(overview).includes('evil.invalid'));
assert.equal((await overviewFor('moved')).current,false);assert.equal((await overviewFor('deleted')).remoteHead,null);assert.deepEqual((await overviewFor('denied')).unavailable,['pullRequests']);
const noCalls=overviewCalls.length;await assert.rejects(overviewFor('ok','wrong-owner'),/Reconnect/);await assert.rejects(overviewFor('ok',owner,{...workSnapshot,branch:'other'}),/Reconnect/);assert.equal(overviewCalls.length,noCalls);
await assert.rejects(overviewFor('private',owner,workSnapshot,null),/Connect GitHub/);
console.log('Repository overview PASS: linked revision only, GET only, branch validation, exact PR identity, partial permissions, moved/deleted branch, owner and tamper rejection.');

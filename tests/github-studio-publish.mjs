import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {signSnapshot,publicationPlan,publishRepository,githubVercelStatus,verifySnapshot} from '../lib/github-studio.js';
process.env.SUPABASE_SECRET_KEY='synthetic-publish-test';
const sha=c=>c.repeat(40),hash=text=>createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0').update(text).digest('hex');
const repo='example/demo',owner='owner-a',branch='qc-studio/'+'a'.repeat(32),main=sha('1'),work=sha('2'),mainTree=sha('3'),workTree=sha('4'),nextTree=sha('5'),published=sha('6'),op='b'.repeat(32);
const j=(data,status=200)=>Response.json(data,{status});
const row=(path,text)=>({path,sha:hash(text),mode:'100644',type:'blob',size:Buffer.byteLength(text)});
const page=row('index.html','<h1>Original</h1>'),changed=row('index.html','<h1>Work</h1>'),secret=row('.env','SYNTHETIC_PROTECTED');
let refs,commits,trees,ops,mode,lastCommit;
function reset(selected='normal'){
 mode=selected;ops=[];lastCommit=null;
 refs={main,[branch]:work};commits={[main]:{sha:main,commit:{tree:{sha:mainTree},message:'Main'},parents:[]},[work]:{sha:work,commit:{tree:{sha:workTree},message:'Work'},parents:[{sha:main}]}};
 trees={[mainTree]:[page,secret],[workTree]:[changed,secret]};
 if(mode==='protected_file')trees[workTree][1]=row('.env','CHANGED_PROTECTED');
}
function snapshot(which='work'){
 const s={repo,branch:which==='main'?'main':branch,baseBranch:'main',head:which==='main'?main:work,tree:which==='main'?mainTree:workTree,writable:true,manifest:[which==='main'?page:changed].map(({type,...rest})=>rest)};
 return {...s,signature:signSnapshot(s,owner)};
}
const fetchImpl=async(url,opt={})=>{
 const u=new URL(url),p=decodeURIComponent(u.pathname),method=opt.method||'GET';
 if(method!=='GET')ops.push({p,method,body:JSON.parse(opt.body)});
 if(p==='/repos/example/demo')return j({full_name:repo,private:true,permissions:{push:true}});
 if(p==='/user/installations')return j({installations:[{id:1}]});
 if(p==='/user/installations/1/repositories')return j({repositories:[{full_name:repo,private:true,default_branch:'main',permissions:{push:true}}]});
 if(p.includes('/git/ref/heads/')){const b=p.slice(p.indexOf('/git/ref/heads/')+15);return refs[b]?j({ref:'refs/heads/'+b,object:{type:'commit',sha:refs[b]}}):j({},404);}
 if(p.includes('/compare/'))return j({status:mode==='diverged'?'diverged':'ahead',behind_by:mode==='diverged'?1:0,base_commit:{sha:main},merge_base_commit:{sha:main}});
 if(p.endsWith('/deployments'))return j([{id:1,sha:main,environment:'Production',creator:{login:'vercel[bot]'}},{id:2,sha:main,environment:'Other',creator:{login:'other[bot]'}}]);
 if(p.endsWith('/deployments/1/statuses'))return j([{state:'queued'}]);
 if(p.includes('/commits/')&&p.endsWith('/status'))return j({sha:main,statuses:[{context:'Vercel - project',state:'success',target_url:'https://evil.invalid'},{context:'unrelated',state:'success'}]});
 if(p.includes('/commits/')&&p.endsWith('/check-runs'))return j({check_runs:[{head_sha:main,app:{slug:'vercel'},name:'Vercel build',status:'in_progress'},{head_sha:work,app:{slug:'vercel'},name:'Wrong revision',status:'completed',conclusion:'success'}]});
 if(p.includes('/commits/'))return commits[p.split('/').at(-1)]?j(commits[p.split('/').at(-1)]):j({},404);
 if(p.includes('/git/trees/')&&method==='GET')return j({truncated:false,tree:trees[p.split('/').at(-1)]||[]});
 if(p.endsWith('/git/blobs')){const v=Buffer.from(JSON.parse(opt.body).content,'base64').toString();return j({sha:hash(v)});}
 if(p.endsWith('/git/trees')&&method==='POST'){const body=JSON.parse(opt.body),m=new Map(trees[body.base_tree].map(x=>[x.path,x]));for(const x of body.tree){if(x.sha===null)m.delete(x.path);else m.set(x.path,{...x,size:22});}trees[nextTree]=[...m.values()];return j({sha:nextTree});}
 if(p.endsWith('/git/commits')&&method==='POST'){const b=JSON.parse(opt.body);lastCommit=b;commits[published]={sha:published,commit:{tree:{sha:b.tree},message:b.message},parents:b.parents.map(s=>({sha:s}))};return j({sha:published});}
 if(p.endsWith('/git/refs/heads/main')&&method==='PATCH'){
  const body=JSON.parse(opt.body);assert.equal(body.force,false);
  if(mode==='branch_protected')return j({},403);
  refs.main=body.sha;return j({ref:'refs/heads/main',object:{sha:body.sha}});
 }
 throw Error('Unexpected '+method+' '+p);
};
const params=(snapshot,changes)=>({snapshot,changes,token:'synthetic',owner,fetchImpl});
const newHTML=[{type:'write',path:'index.html',content:'<h1>Published</h1>'}];
reset();const s=snapshot('main'),plan=await publicationPlan(params(s,newHTML));assert.equal(ops.length,0);assert.deepEqual(plan.paths,[{path:'index.html',type:'update'}]);
const receipt=await publishRepository({...params(s,newHTML),plan,operationId:op});assert(receipt.published&&verifySnapshot(receipt.snapshot,owner));assert.equal(receipt.snapshot.branch,'main');assert.equal(refs.main,published);assert.equal(lastCommit.parents[0],main);assert(ops.every(x=>x.p.endsWith('/git/blobs')||x.p.endsWith('/git/trees')||x.p.endsWith('/git/commits')||x.p.endsWith('/git/refs/heads/main')));assert(trees[nextTree].some(e=>e.path==='.env'&&e.sha===secret.sha));
let before=ops.length;const recovered=await publishRepository({...params(s,newHTML),plan,operationId:op});assert(recovered.recovered);assert.equal(ops.length,before);
reset();const w=snapshot(),planW=await publicationPlan(params(w,[]));assert.deepEqual(planW.paths,[{path:'index.html',type:'update'}]);let result=await publishRepository({...params(w,[]),plan:planW,operationId:op});assert.equal(result.snapshot.head,work);assert.equal(refs.main,work);assert.equal(ops.filter(x=>x.method==='PATCH').length,1);assert.equal(ops.length,1);
reset('diverged');await assert.rejects(publicationPlan(params(w,[])),/diverged/);assert.equal(ops.length,0);
reset('protected_file');await assert.rejects(publicationPlan(params(w,[])),/protected/);assert.equal(ops.length,0);
reset('branch_protected');const protectedPlan=await publicationPlan(params(s,newHTML));await assert.rejects(publishRepository({...params(s,newHTML),plan:protectedPlan,operationId:op}),/branch protection/);assert.equal(refs.main,main);
reset();const freshPlan=await publicationPlan(params(s,newHTML));await assert.rejects(publishRepository({...params(s,[{type:'write',path:'index.html',content:'changed since review'}]),plan:freshPlan,operationId:op}),/signed plan/);assert.equal(ops.length,0);
await assert.rejects(publicationPlan({...params(s,newHTML),owner:'wrong'}),/write permission/);assert.equal(ops.length,0);
await assert.rejects(publicationPlan(params(s,[{type:'write',path:'.env',content:'no'}])),/protected/);
await assert.rejects(publicationPlan(params(s,[{type:'write',path:'token.txt',content:'ghp_'+'a'.repeat(36)}])),/credential/);assert.equal(ops.length,0);
const status=await githubVercelStatus({...params(s,[])});assert.equal(status.head,main);assert.deepEqual(status.reports.map(x=>x.state),['READY','BUILDING','QUEUED']);assert(!JSON.stringify(status).includes('evil.invalid'));assert(!JSON.stringify(status).includes('Wrong revision'));
console.log('Main publication PASS: read-only signed review, explicit no-force main commit, work fast-forward, protected paths/branches, changed-plan/owner rejection, exact idempotent recovery, Vercel exact commit reports.');

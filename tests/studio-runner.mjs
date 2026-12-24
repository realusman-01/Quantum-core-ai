import assert from 'node:assert/strict';
import {validateRun,executeStudioRun,handleStudioRun,RUN_LIMITS,runnerPath} from '../lib/studio-runner.js';
const seed={studioTerminal:true,runtime:'node',entry:'src/index.js',files:[{path:'src/index.js',content:'console.log(42)'},{path:'package.json',content:'{"type":"module"}'}],stdin:''};
const input=validateRun(seed);
assert.equal(input.entry,'src/index.js');
for(const path of ['../secret.js','/etc/hosts.txt','a/../../b.js','a\\b.js','.env.js','a/.git/config.txt','credentials.json','node_modules/pkg/a.js','--flag.js','foo.pem'])assert.equal(runnerPath(path),false,path);
for(const bad of [
 {...seed,entry:'does-not-exist.js'}, {...seed,runtime:'bash'}, {...seed,entry:'program.py'},
 {...seed,files:[...seed.files,seed.files[0]]},
 {...seed,files:[...seed.files,{path:'src/index.js/child.js',content:'hello'}]},
 {...seed,files:[{path:'src/index.js',content:'rl_'+'x'.repeat(35)}]},
 {...seed,stdin:'Bearer '+'x'.repeat(32)},
 {...seed,files:[{path:'src/index.js',content:'界'.repeat(30000)}]}
])assert.throws(()=>validateRun(bad));
const fake=(kind='ok')=>{
 const calls=[];
 const sandbox={persistent:false,networkPolicy:kind==='unsafe'?'allow-all':'deny-all',currentSession:{routes:[]},
 async writeFiles(files){calls.push(['files',files]);if(kind==='writeError')throw Error('write error')},
 async runCommand(options){calls.push(['command',options]);if(kind==='output')options.stdout.write(Buffer.alloc(RUN_LIMITS.outputBytes+1,65));else options.stdout.write('42\x1b[0m\n');
 if(kind==='error')throw Error('internal');return {exitCode:0}},
 async stop(){calls.push(['stop']);}};
 return {calls,create:async opts=>{calls.push(['create',opts]);return sandbox}};
};
for(const kind of ['ok','unsafe','writeError','output','error']){
 const f=fake(kind),result=await executeStudioRun(input,{create:f.create});
 const opts=f.calls[0][1];assert.equal(opts.networkPolicy,'deny-all');assert.equal(opts.persistent,false);assert.deepEqual(opts.ports,[]);assert.deepEqual(opts.env,{});assert.equal(opts.timeout,RUN_LIMITS.sessionMs);assert.equal(opts.resources.vcpus,1);
 assert.equal(f.calls.at(-1)[0],'stop');
 assert(result.cleanupConfirmed);assert(!result.stdout.includes('\x1b'));
 if(kind==='ok'){assert.equal(result.state,'exited');assert.equal(result.exitCode,0);assert.match(result.stdout,/42/);const command=f.calls.find(c=>c[0]==='command')[1];assert.equal(command.cmd,'node');assert.equal(command.sudo,false);assert.deepEqual(command.args,['--','/vercel/qc-workspace/src/index.js']);assert.equal(command.timeoutMs,RUN_LIMITS.executionMs);}
 if(kind==='unsafe')assert(!f.calls.some(c=>c[0]==='files'));
 if(kind==='output'){assert.equal(result.state,'output_limit');assert(result.stdout.length<=RUN_LIMITS.outputBytes)}
}
const p=fake(),python=validateRun({runtime:'python',entry:'main.py',files:[{path:'main.py',content:'print(input())'}],stdin:'Hello'});
await executeStudioRun(python,{create:p.create});assert.deepEqual(p.calls.find(c=>c[0]==='command')[1].args,['-E','-B','/vercel/qc-workspace/main.py']);
const calls=[],request=new Request('https://qa.invalid/api/chat',{method:'POST'});
const deps={enabled:true,identity:async(req,guest,opts)=>{assert.equal(opts.guestAllowed,false);assert.equal(opts.anonymousAllowed,false);calls.push('identity');return {kind:'user',id:'synthetic'}},
rate:async(req,identity,scope,limit)=>calls.push([scope,limit]),
execute:async()=>{calls.push('exec');return {state:'exited',exitCode:0,stdout:'42',stderr:'',cleanupConfirmed:true}}};
assert.equal((await handleStudioRun(request,seed,{...deps,enabled:false})).status,503);
assert.equal((await handleStudioRun(request,seed,deps)).status,200);
assert.deepEqual(calls,['identity',['studio_run',3],['studio_run_global',12],'exec']);
calls.length=0;
assert.equal((await handleStudioRun(new Request('https://qa.invalid/api/chat',{method:'POST',headers:{origin:'https://other.invalid'}}),seed,deps)).status,403);
assert.equal(calls.length,0);
const {HttpError}=await import('../lib/endpoint-security.js');
assert.equal((await handleStudioRun(request,seed,{...deps,identity:async()=>{throw new HttpError(401,'Sign in');}})).status,401);
assert.equal((await handleStudioRun(request,seed,{...deps,rate:async()=>{throw new HttpError(429,'Quota');}})).status,429);
assert(!calls.includes('exec'));
console.log('Runner validation, protected files, auth, shared quota, network/persistence policy, output caps and cleanup PASS');

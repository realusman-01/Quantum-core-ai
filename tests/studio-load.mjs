/** Bounded synthetic load test. No real upstream or production traffic. */
import assert from 'node:assert/strict';
import http from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import {readFileSync} from 'node:fs';
import os from 'node:os';
import * as acorn from 'acorn';
import {randomUUID} from 'node:crypto';

// Never use inherited provider credentials. All outbound fetches must match the
// strict synthetic route table; unknown requests are blocked and fail the test.
const nativeFetch=globalThis.fetch;
for(const key of Object.keys(process.env))if(/^(?:SUPABASE|GEMINI|RADOX|INFERAFT|OPENROUTER|ROUTEWAY|XKIRO|TAVILY|STUDIO_|GITHUB_|VERCEL_|SENTRY_|FIGMA_|CLOUDFLARE_|AZURE_)/.test(key))delete process.env[key];
Object.assign(process.env,{SUPABASE_URL:'https://load-mock.invalid',SUPABASE_SECRET_KEY:'synthetic-load-db-key',GEMINI_API_KEY:'synthetic-load-gemini-key'});
const DB='https://load-mock.invalid',GEMINI='https://generativelanguage.googleapis.com',APP='https://quantum-core-ai.vercel.app';
const uid=n=>'a1000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uid(9001),editor=uid(9002),viewer=uid(9003),outsider=uid(9004),projectId='f0000000-0000-4000-8000-000000000001';
const initialRevision='f0000000-0000-4000-8000-000000000002';
let remote;
let limits,counters,attempts,counts,quotaDown=false,providerMode='success',blocked=[],activeUpstream=0,peakUpstream=0,cancelledProvider=0;
const stats=[];
const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal?.aborted)return reject(signal.reason||new Error('aborted'));
 const done=()=>{signal?.removeEventListener('abort',abort);resolve();},abort=()=>{clearTimeout(t);signal?.removeEventListener('abort',abort);reject(signal.reason||new Error('aborted'));},t=setTimeout(done,ms);
 signal?.addEventListener('abort',abort,{once:true});
});
const j=(v,status=200)=>Response.json(v,{status});
const today=()=>new Date().toISOString().slice(0,10);
function reset(mode='success'){
 assert.equal(activeUpstream,0,'previous scenario must fully drain');
 limits=new Map();counters=new Map();attempts=new Map();counts={auth:0,limitsRead:0,limitsWrite:0,quota:0,provider:0,collab:0};
 quotaDown=false;providerMode=mode;peakUpstream=0;cancelledProvider=0;
 remote={name:'Synthetic shared project',revision:initialRevision,files:{'index.html':'<h1>Original</h1>'}};
}
reset();
function rowFor(user){if(!limits.has(user))limits.set(user,{current_usage:0,daily_limit:100,last_reset_date:today()});return limits.get(user);}
function projectFor(actor){return {id:projectId,owner,name:remote.name,revision:remote.revision,role:actor===owner?'owner':actor===editor?'editor':'viewer',state:'active',updatedAt:new Date().toISOString()};}
function deny(url){blocked.push(new URL(url).origin);throw Error('Synthetic harness blocked unrecognized outbound request');}
globalThis.fetch=async(input,opt={})=>{
 const url=new URL(typeof input==='string'||input instanceof URL?input:input.url),method=opt.method||'GET';
 activeUpstream++;peakUpstream=Math.max(peakUpstream,activeUpstream);
 try{
  if(url.origin===DB){
   await sleep(3,opt.signal);
   if(url.pathname==='/auth/v1/user'){
    counts.auth++;const header=opt.headers?.Authorization||opt.headers?.authorization||new Headers(opt.headers).get('authorization')||'';
    const match=/^Bearer load-user-(\d{1,5})$/.exec(header);return match?j({id:uid(Number(match[1])),email:'synthetic@example.invalid',is_anonymous:false}):j({},401);
   }
   if(url.pathname==='/rest/v1/blocked_users')return j([]);
   if(url.pathname==='/rest/v1/user_limits'){
    if(quotaDown)return j({},503);
    const user=url.searchParams.get('user_id')?.replace(/^eq\./,'');assert(/^a1000000-0000-4000-8000-\d{12}$/.test(user));
    const row=rowFor(user);
    if(method==='GET'){counts.limitsRead++;return j([{...row}]);}
    if(method==='PATCH'){
     counts.limitsWrite++;const expected=Number(url.searchParams.get('current_usage')?.replace(/^eq\./,'')),expectedDate=url.searchParams.get('last_reset_date')?.replace(/^eq\./,''),next=JSON.parse(opt.body);
     // The mock performs an atomic compare-and-swap (after an asynchronous
     // network delay). This models PostgREST result semantics, not its speed.
     if(row.current_usage!==expected||row.last_reset_date!==expectedDate)return j([]);
     assert.equal(next.current_usage,row.current_usage+1);Object.assign(row,next);return j([{...row}]);
    }
   }
   if(url.pathname==='/rest/v1/rpc/consume_guest_message'){
    counts.quota++;if(quotaDown)return j({},503);
    const key=JSON.parse(opt.body).p_guest_id;assert.equal(typeof key,'string');const count=(counters.get(key)||0)+1;counters.set(key,count);return j(count);
   }
   if(url.pathname==='/rest/v1/rpc/studio_collab'){
    counts.collab++;assert.equal(opt.headers.Authorization,'Bearer synthetic-load-db-key');
    const p=JSON.parse(opt.body),actor=p.p_actor;assert([owner,editor,viewer,outsider].includes(actor));assert.equal(p.p_project,projectId);
    if(p.p_action==='read'){if(actor===outsider)return j({error:'unavailable'});if(p.p_revision!==remote.revision)return j({error:'conflict'});return j({project:projectFor(actor),files:{...remote.files}});}
    if(p.p_action==='publish'){
     if(![owner,editor].includes(actor))return j({error:'forbidden'});
     if(p.p_revision!==remote.revision)return j({error:'conflict'});
     remote={name:p.p_name,revision:randomUUID(),files:{...p.p_files}};return j({project:projectFor(actor)});
    }
   }
   return deny(url.href);
  }
  if(url.origin===GEMINI&&url.pathname.endsWith(':generateContent')&&method==='POST'){
   counts.provider++;
   const body=JSON.parse(opt.body),text=JSON.stringify(body.contents),marker=(text.match(/LOAD_REQ_[A-Z0-9]+_END/g)||[])[0];assert(marker,'a unique synthetic request marker must survive routing');
   assert(!text.includes('LOAD_SECRET_PRIVATE'),'protected test marker was forwarded');
   const n=(attempts.get(marker)||0)+1;attempts.set(marker,n);
   if(providerMode==='cancel'){
    try{await sleep(250,opt.signal);}catch(error){cancelledProvider++;throw error;}
   }else await sleep(providerMode==='slow'?125:25,opt.signal);
   if(providerMode==='fallback'&&n===1)return j({},503);
   // Intentionally return an edit to read-only Ask on one dedicated wave.
   const edit=providerMode==='unsafe-ask'||marker.includes('BUILD');
   const result={summary:'Synthetic result '+marker,operations:edit?[{type:'write',path:'index.html',content:'<h1>'+marker+'</h1>'}]:[]};
   return j({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(result)}]}}]});
  }
  return deny(url.href);
 }finally{activeUpstream--;}
};
const {default:chat}=await import('../api/chat.js');
const {default:github}=await import('../api/github.js');
const maxRequests=640;let requestCount=0,activeRequests=0,peakRequests=0;
// Local HTTP and real application handlers. The synthetic production origin is
// just a Request object input so existing same-origin protection is exercised;
// no traffic is sent to that host. Only this ephemeral loopback port is used.
const server=http.createServer(async(req,res)=>{
 const stop=new AbortController();res.on('close',()=>{if(!res.writableEnded)stop.abort();});
 activeRequests++;peakRequests=Math.max(peakRequests,activeRequests);
 try{
  if(++requestCount>maxRequests||!['/api/chat','/api/github'].includes(req.url)){res.writeHead(429);res.end();return;}
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>1_400_000){res.writeHead(413);res.end();return;}chunks.push(chunk);}
  const request=new Request(APP+req.url,{method:req.method,headers:req.headers,body:Buffer.concat(chunks),signal:stop.signal});
  const result=await (req.url==='/api/chat'?chat:github).fetch(request);
  const headers=Object.fromEntries(result.headers.entries());delete headers['content-encoding'];delete headers['content-length'];
  res.writeHead(result.status,headers);res.flushHeaders();
  if(result.body)await pipeline(Readable.fromWeb(result.body),res);else res.end();
 }catch(e){if(!stop.signal.aborted){if(!res.headersSent)res.writeHead(500);res.end();}}
 finally{activeRequests--;}
});
server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=1000;
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const marker=(tag,n)=>'LOAD_REQ_'+tag+String(n).padStart(4,'0')+'_END';
const auth=n=>({Authorization:'Bearer load-user-'+n});
function studioBody(id,{guestId,ask=false,task,oversize=false}={}){
 return {studioAgent:true,studioRouting:true,studioReadOnly:ask,mode:'core',...(guestId?{guestId}:{}),studioTask:task||(ask?'Explain this code in one sentence: ':'Add a heading to index.html for ')+id,contents:[{role:'user',parts:[{text:oversize?'x'.repeat(100001):id+'\nSynthetic context: <h1>Initial</h1>'}]}]};
}
async function call(path,body,headers={},signal){
 const start=performance.now(),response=await nativeFetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:APP,...headers},body:JSON.stringify(body),redirect:'error',signal:signal||AbortSignal.timeout(12000)});
 const reader=response.body.getReader(),decoder=new TextDecoder();let text='',firstByte=null;
 for(;;){const {done,value}=await reader.read();if(done)break;if(firstByte===null)firstByte=performance.now()-start;text+=decoder.decode(value,{stream:true});assert(text.length<1_400_000,'bounded response');}
 text+=decoder.decode();const elapsed=performance.now()-start;
 return {status:response.status,text,ms:elapsed,firstByte:firstByte??elapsed,headers:response.headers};
}
function studioResult(r,id,ask=false){
 assert.equal(r.status,200,r.text.slice(0,160));
 const events=r.text.split('\n\n').filter(v=>v.startsWith('data: ')).map(v=>JSON.parse(v.slice(6)));
 assert.equal(events.at(-1)?.type,'done');assert.equal(events.filter(e=>e.type==='done').length,1);assert(!events.some(e=>e.type==='error'));
 const value=JSON.parse(events.filter(e=>e.type==='chunk').map(e=>e.text).join(''));
 assert(value.summary.includes(id),'response isolation');
 assert.deepEqual(value.operations,ask?[]:[{type:'write',path:'index.html',content:'<h1>'+id+'</h1>'}]);
 return value;
}
function pct(values,p){const sorted=[...values].sort((a,b)=>a-b);return sorted.length?Number(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)].toFixed(2)):0;}
const mb=bytes=>Number((bytes/1024/1024).toFixed(2));
async function wave(name,total,concurrency,task){
 assert(concurrency>=1&&concurrency<=32&&total<=80);
 let next=0;const start=performance.now(),before=process.memoryUsage(),loop=monitorEventLoopDelay({resolution:10});loop.enable();
 let peakHeap=before.heapUsed,peakRss=before.rss;const timer=setInterval(()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);},10);
 peakRequests=0;peakUpstream=0;const results=[];
 try{
  await Promise.all(Array.from({length:Math.min(total,concurrency)},async()=>{while(next<total){const i=next++;results.push(await task(i));}}));
 }finally{clearInterval(timer);loop.disable();}
 const elapsed=performance.now()-start,after=process.memoryUsage(),statusCounts={};for(const r of results)statusCounts[r.status]=(statusCounts[r.status]||0)+1;
 const entry={name,total,concurrency,elapsedMs:Number(elapsed.toFixed(2)),requestsPerSec:Number((total/(elapsed/1000)).toFixed(2)),statusCounts,p50Ms:pct(results.map(r=>r.ms),.5),p95Ms:pct(results.map(r=>r.ms),.95),maxMs:pct(results.map(r=>r.ms),1),firstByteP95Ms:pct(results.map(r=>r.firstByte),.95),observedHttpConcurrency:peakRequests,observedUpstreamConcurrency:peakUpstream,eventLoopDelayP95Ms:Number((loop.percentile(95)/1e6).toFixed(2)),rssBeforeMiB:mb(before.rss),rssSamplePeakMiB:mb(Math.max(peakRss,after.rss)),heapBeforeMiB:mb(before.heapUsed),heapSamplePeakMiB:mb(Math.max(peakHeap,after.heapUsed))};
 stats.push(entry);console.log(JSON.stringify(entry));
 assert.equal(results.length,total);assert(entry.maxMs<12000,'bounded request latency');assert(peakUpstream<=concurrency,'no uncontrolled upstream parallelism in this route');
 return results;
}
try{
 // Warm the application and HTTP connection pool separately from timings.
 let id=marker('BUILDWARM',1);let r=await call('/api/chat',studioBody(id),auth(10));studioResult(r,id);assert.equal(counts.provider,1);
 for(const c of [1,4,8,16,32]){
  reset();const rows=await wave('distinct-account-build-and-ask',32,c,async i=>{
   const ask=i%2===1,id=marker(ask?'ASK':'BUILD',c*100+i),r=await call('/api/chat',studioBody(id,{ask}),auth(1000+i));studioResult(r,id,ask);return r;
  });
  assert(rows.every(r=>r.status===200));assert.equal(counts.provider,32);assert.equal(attempts.size,32);assert([...attempts.values()].every(x=>x===1));assert([...limits.values()].every(x=>x.current_usage===1));
  assert(stats.at(-1).p95Ms<5000,'generous local regression ceiling, not production SLO');
 }
 // A longer provider hold makes concurrent in-flight observations meaningful,
 // rather than equating the configured client pool with observed concurrency.
 reset('slow');await wave('held-provider-build-concurrency',32,32,async i=>{const id=marker('BUILDSLOW',i),r=await call('/api/chat',studioBody(id),auth(1500+i));studioResult(r,id);return r;});assert.equal(counts.provider,32);assert.equal(attempts.size,32);assert(stats.at(-1).observedHttpConcurrency>=16,'expected overlapping local requests with a longer mock provider delay');
 reset();await wave('large-context-build',16,8,async i=>{const id=marker('BUILDLARGE',i),body=studioBody(id);body.contents[0].parts[0].text=id+'\n'+'// synthetic project text\n'.repeat(2900);assert(Buffer.byteLength(JSON.stringify(body))<100000);const r=await call('/api/chat',body,auth(1600+i));studioResult(r,id);return r;});assert.equal(counts.provider,16);assert([...attempts.values()].every(n=>n===1));
 reset('fallback');await wave('independent-model-fallback',16,8,async i=>{const id=marker('BUILDFALLBACK',i),r=await call('/api/chat',studioBody(id),auth(2000+i));studioResult(r,id);return r;});assert.equal(counts.provider,32);assert([...attempts.values()].every(x=>x===2));assert([...limits.values()].every(x=>x.current_usage===1));
 reset('unsafe-ask');await wave('read-only-must-discard-provider-edit',12,6,async i=>{const id=marker('ASKUNSAFE',i),r=await call('/api/chat',studioBody(id,{ask:true}),auth(2100+i));assert.equal(r.status,200);const events=r.text.split('\n\n').filter(v=>v.startsWith('data: ')).map(v=>JSON.parse(v.slice(6)));const answer=JSON.parse(events.filter(e=>e.type==='chunk').map(e=>e.text).join(''));assert.deepEqual(answer.operations,[]);assert(!answer.summary.includes('Synthetic result'));assert.equal(events.at(-1).type,'done');return r;});assert.equal(counts.provider,12);
 reset();let limited=await wave('rotating-guest-identities-one-trusted-ip',40,16,async i=>{const id=marker('BUILDGUEST',i),r=await call('/api/chat',studioBody(id,{guestId:'load-guest-identity-'+i.toString().padStart(4,'0')}),{'x-vercel-forwarded-for':'192.0.2.10'});if(r.status===200)studioResult(r,id);return r;});assert.equal(limited.filter(r=>r.status===200).length,25);assert.equal(limited.filter(r=>r.status===429).length,15);assert.equal(counts.provider,25);const buckets=[...counters.keys()].filter(key=>key.startsWith('aux_chat_'));assert.equal(buckets.length,1);assert(!buckets[0].includes('192.0.2.10'));assert.equal(counters.get(buckets[0]),40);
 reset();limited=await wave('one-guest-id-burst',12,12,async i=>{const id=marker('BUILDONEGUEST',i),r=await call('/api/chat',studioBody(id,{guestId:'load-one-guest-identity'}),{'x-vercel-forwarded-for':'192.0.2.11'});if(r.status===200)studioResult(r,id);return r;});assert.equal(limited.filter(r=>r.status===200).length,5);assert.equal(limited.filter(r=>r.status===401).length,7);assert.equal(counts.provider,5);
 reset();const account=uid(555),limitRow=rowFor(account);limitRow.daily_limit=7;
 limited=await wave('same-account-concurrent-quota-cas',24,24,async i=>{const id=marker('BUILDCAS',i),r=await call('/api/chat',studioBody(id),auth(555));if(r.status===200)studioResult(r,id);else assert([429,503].includes(r.status));return r;});
 const accepted=limited.filter(r=>r.status===200).length;assert.equal(accepted,7);assert.equal(limited.filter(r=>r.status===429).length,17);assert.equal(counts.limitsWrite,7);assert.equal(limitRow.current_usage,accepted);assert.equal(counts.provider,accepted);stats.at(-1).quota={dailyLimit:7,accepted,consumed:limitRow.current_usage,casReads:counts.limitsRead,casWrites:counts.limitsWrite,contention503:limited.filter(r=>r.status===503).length};console.log('QUOTA_CAS_DETAIL '+JSON.stringify(stats.at(-1).quota));
 reset();quotaDown=true;limited=await wave('quota-store-outage-fail-closed',12,12,async i=>call('/api/chat',studioBody(marker('BUILDOUTAGE',i),i%2?{guestId:'outage-test-guest-'+i}:{}),i%2?{'x-vercel-forwarded-for':'192.0.2.12'}:auth(3000+i)));assert(limited.every(r=>r.status===503));assert.equal(counts.provider,0);
 reset();limited=await wave('oversized-and-invalid-requests',12,6,async i=>call('/api/chat',studioBody(marker('BUILDINVALID',i),{guestId:'invalid-load-guest-'+i,oversize:i%2===0,...(i%2===1?{task:'Add a heading'}:{})}),i%2?{Authorization:'Bearer invalid-synthetic'}:{'x-vercel-forwarded-for':'192.0.2.13'}));assert(limited.every(r=>[401,413].includes(r.status)));assert.equal(counts.provider,0);assert.equal(counts.quota,0);
 reset();const collabBody=(i)=>({action:'collab_publish',projectId,revision:initialRevision,name:'Synthetic shared project',files:{'index.html':'<h1>Revision '+i+'</h1>'}});
 let conflict=await wave('collaboration-same-revision-publish-race',20,16,async i=>call('/api/github',collabBody(i),auth(i%2?9002:9001)));
 assert.equal(conflict.filter(r=>r.status===200).length,1);assert.equal(conflict.filter(r=>r.status===409).length,19);const winner=conflict.find(r=>r.status===200);assert.equal(JSON.parse(winner.text).project.revision,remote.revision);assert.equal(counts.collab,20);
 const winningFiles={...remote.files};conflict=await wave('collaboration-viewer-outsider-isolation',12,8,async i=>{
  const isViewer=i%2===0;const action=i%3===0?'collab_publish':'collab_read',body=action==='collab_publish'?{...collabBody(i),revision:remote.revision}:{action,projectId,revision:remote.revision};const r=await call('/api/github',body,auth(isViewer?9003:9004));
  if(action==='collab_read'&&isViewer){assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.text).files,winningFiles);}else{assert.equal(r.status,action==='collab_publish'?403:404);assert(!r.text.includes(winningFiles['index.html']));}return r;
 });assert.deepEqual(remote.files,winningFiles);
 // The collaboration write cap is exercised before the storage RPC, even
 // when contention rejects many revisions. The one winning revision stays.
 reset();let collaborationLimited=await wave('collaboration-single-owner-write-cap',56,16,async i=>call('/api/github',collabBody(i),auth(9001)));
 assert.equal(collaborationLimited.filter(r=>r.status===200).length,1);assert.equal(collaborationLimited.filter(r=>r.status===409).length,49);assert.equal(collaborationLimited.filter(r=>r.status===429).length,6);assert.equal(counts.collab,50);
 reset();collaborationLimited=await wave('collaboration-protected-and-invalid-payloads',12,6,async i=>{
  const body=collabBody(i);if(i%4===0)body.files={'.env':'LOAD_SECRET_PRIVATE'};else if(i%4===1)body.files={'index.html':'界'.repeat(240000)};else if(i%4===2)body.projectId='../forged';else body.actor=editor;
  return call('/api/github',body,auth(9001));
 });assert(collaborationLimited.every(r=>[400,413].includes(r.status)));assert.equal(counts.collab,0);assert.equal(counts.quota,0);
 // Eight simultaneous direct aborts (no HTTP wrapper ambiguity): the actual
 // chat handler must stop the mock provider and not start a fallback attempt.
 reset('cancel');const cancels=Array.from({length:8},(_,i)=>({id:marker('BUILDCANCEL',i),control:new AbortController()}));
 const start=performance.now(),responses=await Promise.all(cancels.map(({id,control},i)=>chat.fetch(new Request(APP+'/api/chat',{method:'POST',headers:auth(4000+i),body:JSON.stringify(studioBody(id)),signal:control.signal}))));
 const cancelDeadline=performance.now()+3000;while(counts.provider<8&&performance.now()<cancelDeadline)await sleep(5);assert.equal(counts.provider,8);
 for(const item of cancels)item.control.abort();await Promise.all(responses.map(r=>r.body.cancel()));await sleep(40);assert.equal(cancelledProvider,8);assert.equal(counts.provider,8);assert.equal(activeUpstream,0);const cancelResult={name:'cancellation-storm-direct-handler',total:8,cancelledProvider,providerAttempts:counts.provider,elapsedMs:Number((performance.now()-start).toFixed(2))};stats.push(cancelResult);console.log(JSON.stringify(cancelResult));
 // Run the same production context-indexing code, separately from the network
 // wave. Synthetic code is parsed but never executed. Include a max-size text
 // workspace and multibyte input; count UTF-8 context bytes.
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');globalThis.acorn=acorn;globalThis.StudioParser=Function(read('vendor/studio-parser.js')+';return StudioParser')();
 const {buildContext}=Function('own',read('src/studio/context.js')+'\nreturn {buildContext};')(Object.hasOwn);
 for(const [fileCount,bytesPerFile] of [[10,1000],[100,4000],[300,4000],[300,30000]]){
  const files={'.env':'LOAD_SECRET_PRIVATE'};for(let i=0;i<fileCount-1;i++){
   const next=i+1<fileCount-1?`import {value as next} from './file${i+1}.js';\n`:'';
   const prefix=next+`export const value = ${i};\nexport function test${i}(){return value;}\n`;
   files['src/file'+i+'.js']=prefix+'// synthetic 界\n'.repeat(Math.max(0,Math.floor((bytesPerFile-Buffer.byteLength(prefix))/Buffer.byteLength('// synthetic 界\n'))));
  }
  const bytes=Object.values(files).reduce((n,s)=>n+Buffer.byteLength(s),0);assert(bytes<=10_000_000);const samples=[];let maxContext=0;
  buildContext(files,'src/file0.js','Update test0 in src/file0.js and preserve imports',[]);
  for(let i=0;i<7;i++){const t=performance.now(),result=buildContext(files,'src/file0.js','Update test0 in src/file0.js and preserve imports',[]);samples.push(performance.now()-t);const contextBytes=Buffer.byteLength(result.text);maxContext=Math.max(maxContext,contextBytes);assert(contextBytes<=80000);assert(!result.text.includes('LOAD_SECRET_PRIVATE'));assert(result.sent.has('src/file0.js'));assert.equal(JSON.parse(result.text).manifest.length,fileCount);}
  const contextStats={name:'local-context-index',fileCount,projectBytes:bytes,iterations:samples.length,p50Ms:pct(samples,.5),p95Ms:pct(samples,.95),maxContextBytes:maxContext};stats.push(contextStats);console.log(JSON.stringify(contextStats));assert(contextStats.p95Ms<5000,'generous local context bound');
 }
 assert.deepEqual(blocked,[],'all outbound routes were explicitly mocked');assert(requestCount<=maxRequests);assert.equal(activeUpstream,0);
 console.log(JSON.stringify({name:'complete',result:'PASS',node:process.version,platform:process.platform,arch:process.arch,cpuAvailable:os.availableParallelism(),ramMiB:mb(os.totalmem()),httpRequests:requestCount,maxHttpRequests:maxRequests,maxConcurrency:32,mockedDbDelayMs:3,mockedProviderDelayMs:25,heldProviderDelayMs:125,blockedOutbound:blocked.length,limitations:'Synthetic local HTTP + in-memory atomic mocks; no production latency/capacity, real Supabase SQL locking, internet, cold starts, provider or Android hardware results.'}));
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));globalThis.fetch=nativeFetch;}

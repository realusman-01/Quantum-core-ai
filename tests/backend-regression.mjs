import '../vendor/studio-intent.js';
import {findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError} from '../lib/youtube-video.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {parse as parseJavaScript} from 'acorn';
const secSrc=(await readFile(new URL('../lib/endpoint-security.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/export /g,'');
const chatSrc = (await readFile(new URL('../api/chat.js',import.meta.url),'utf8'))
 .replace(/^import[^\n]*\n/gm,'').replace(/export const config/,'const config').replace('export default {','const handler = {');
const dreamSrc = (await readFile(new URL('../api/dream.js',import.meta.url),'utf8'))
 .replace(/export const runtime/,'const runtime').replace(/export async function /g,'async function ');
const env={SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',GEMINI_API_KEY:'mock',DREAM_SECRET:'mock',TAVILY_API_KEY:'mock'};
const j=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
const valid={summary:'ok',operations:[{type:'write',path:'src/a.js',content:'let x=1;'}]};
const candidate=(payload=valid,reason='STOP')=>({candidates:[{finishReason:reason,content:{parts:[{thought:true,text:'not output'},{text:JSON.stringify(payload)}]}}]});
const body={studioAgent:true,studioTask:'Update the project heading',mode:'fast',guestId:'guest_TEST_1234567890',conversationId:'studio_qa',contents:[{role:'user',parts:[{text:'project context'}]}]};
const req=(payload=body,auth=false,ip='192.0.2.1')=>new Request('https://mock.invalid/api/chat',{method:'POST',headers:{...(auth?{authorization:'Bearer mock'}:{}),'x-vercel-forwarded-for':ip},body:JSON.stringify(payload)});
function mockChat(mock,verify=()=>false) {
 const sec=Function('fetch','process','createHmac','timingSafeEqual',secSrc+'\nreturn {consumeRateLimit,safeError,validGuestId};')(mock,{env},createHmac,timingSafeEqual);
 return Function('fetch','process','get','verifyPdfReference','consumeRateLimit','safeError','validGuestId','parseJavaScript','findYouTubeVideos','analyzeYouTubeVideo','YouTubeVideoError',chatSrc+'\nreturn {handler,studioPayload,safeSearchQuery,verifyStudioSyntax,studioDiagnostic};')(mock,{env},()=>{throw Error('Blob may not be called');},verify,sec.consumeRateLimit,sec.safeError,sec.validGuestId,parseJavaScript,findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError);
}
let calls=[];
let api=mockChat(async (url,opt)=>{
 calls.push([url,opt?.method]);
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('gemini-3.6'))return j({error:'provider'},503);
 if(url.includes('gemini-3.5'))return j(candidate());
 throw Error('Unexpected URL');
});
let out=await (await api.handler.fetch(req())).text();
assert.match(out,/"type":"done"/); assert.match(out,/src\/a.js/);
assert(!out.includes('not output')); assert(calls.every(([url])=>!url.includes('radox')&&!url.includes('conversation_events')));
assert.equal(calls.filter(([url])=>url.includes('generativelanguage')).length,2);
const eventsOf=raw=>raw.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>JSON.parse(line.slice(5)));
const fallbackEvents=eventsOf(out);
assert.deepEqual(fallbackEvents.filter(e=>e.type==='status').map(e=>e.stage),['accepted','generation_request','attempt_rejected','generation_request','proposal_received','syntax_check','patch_ready']);
assert(!out.includes('Writing answer'));assert(fallbackEvents.find(e=>e.stage==='generation_request').status==='Generating implementation');assert(!JSON.stringify(fallbackEvents.filter(e=>e.type==='status')).includes('gemini-3.6-flash'));assert(calls.some(([url])=>url.includes('gemini-3.6-flash')));
assert(fallbackEvents.findIndex(e=>e.stage==='patch_ready')<fallbackEvents.findIndex(e=>e.type==='chunk'));
// The waiting status must arrive while the provider is still pending, not be manufactured after it finishes.
let resolveProvider;const providerGate=new Promise(resolve=>{resolveProvider=resolve;});
api=mockChat(async url=>{if(url.includes('consume_guest_message'))return j(1);if(url.includes('generativelanguage'))return providerGate;throw Error('Unexpected');});
const streamed=await api.handler.fetch(req());const reader=streamed.body.getReader();const decoder=new TextDecoder();let beforeProvider='';
for(let i=0;i<2;i++){const value=await Promise.race([reader.read(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Progress did not arrive before provider completion')),1500))]);assert(!value.done);beforeProvider+=decoder.decode(value.value,{stream:true});}
assert.deepEqual(eventsOf(beforeProvider).map(e=>e.stage),['accepted','generation_request']);assert(!beforeProvider.includes('chunk'));
resolveProvider(j(candidate()));let remainder='';while(true){const r=await reader.read();if(r.done)break;remainder+=decoder.decode(r.value,{stream:true});}
assert(eventsOf(remainder).some(e=>e.type==='done'));assert(eventsOf(remainder).some(e=>e.stage==='patch_ready'));
console.log('Studio live activity order and actual pre-provider progress PASS');

// Safe diagnosis never exposes arbitrary provider fields, paths, JSON or code.
const diagnose=payload=>{try{api.studioPayload(payload);assert.fail('Invalid payload unexpectedly accepted');}catch(error){return api.studioDiagnostic(error);}};
assert.deepEqual(diagnose(candidate(valid,'MAX_TOKENS')),{category:'incomplete_finish',finishReason:'MAX_TOKENS'});
assert.deepEqual(diagnose(candidate(valid,'PRIVATE_PROMPT_OR_KEY')),{category:'incomplete_finish',finishReason:'unknown'});
assert.deepEqual(diagnose({promptFeedback:{blockReason:'SAFETY',blockReasonMessage:'PRIVATE'}}),{category:'prompt_blocked',blockReason:'SAFETY'});
assert.deepEqual(diagnose({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'PRIVATE'}]}}]}),{category:'empty_output'});
assert.deepEqual(diagnose({candidates:[{finishReason:'STOP',content:{parts:[{text:'PRIVATE broken JSON'}]}}]}),{category:'malformed_json'});
assert.deepEqual(diagnose(candidate({summary:'x',operations:[{type:'write',path:'../PRIVATE',content:'PRIVATE'}]})),{category:'path_invalid'});
assert.deepEqual(diagnose(candidate({summary:'x',operations:[{type:'write',path:'valid.js'}]})),{category:'content_invalid'});
assert.deepEqual(diagnose(candidate({summary:'x',operations:[{type:'bad',path:'valid.js'}]})),{category:'operation_invalid'});
assert.deepEqual(diagnose(candidate({summary:'x',operations:[valid.operations[0],valid.operations[0]]})),{category:'path_duplicate'});

for(const payload of [{summary:'ok',operations:[{type:'write',path:'../bad',content:'x'}]},{summary:'ok',operations:[...valid.operations,...valid.operations]}, {summary:'ok',operations:[{type:'write',path:'x',content:3}]}])assert.throws(()=>api.studioPayload(candidate(payload)));
assert.throws(()=>api.studioPayload(candidate(valid,'MAX_TOKENS')));
assert.equal(api.safeSearchQuery('my email is x@example.com',[],false),'');
assert.equal(api.safeSearchQuery('latest weather',[],true),'');
assert.equal(api.safeSearchQuery('latest weather',[],false),'latest weather');
calls=[]; api=mockChat(async url=>{calls.push(url);if(url.includes('consume_guest_message'))return j(1);return j(candidate(valid,'MAX_TOKENS'));});
out=await (await api.handler.fetch(req())).text();assert.match(out,/"type":"error"/);assert(!out.includes('"type":"done"'));assert(!out.includes('"type":"chunk"'));
calls=[]; api=mockChat(async url=>{calls.push(url);if(url.includes('/auth/v1/user'))return j({id:'user_test'});if(url.includes('blocked_users'))return j({error:'db fail'},500);throw Error('Unexpected');});
let resp=await api.handler.fetch(req(body,true));assert.equal(resp.status,503);assert.equal(calls.length,2);
calls=[];api=mockChat(async url=>{calls.push(url);return j(1);});
resp=await api.handler.fetch(req({...body,studioAgent:false,pdfAttachment:{pathname:'quantum-pdfs/test.pdf'}}));assert.equal(resp.status,400);assert.equal(calls.length,0);
// Shared daily IP ceiling (the RPC is stateful, fed different guest IDs).
const counters=new Map();calls=[];
api=mockChat(async(url,opt)=>{
 if(url.includes('consume_guest_message')){const bucket=JSON.parse(opt.body).p_guest_id;calls.push(bucket);const n=(counters.get(bucket)||0)+1;counters.set(bucket,n);return j(n);}
 if(url.includes('generativelanguage'))return j(candidate());
 throw Error('Unexpected URL');
});
for(let n=0;n<25;n++){resp=await api.handler.fetch(req({...body,guestId:'guest_TEST_1234567890_'+n}));assert.equal(resp.status,200);await resp.text();}
resp=await api.handler.fetch(req({...body,guestId:'guest_TEST_1234567890_25'}));assert.equal(resp.status,429);assert(!counters.has('guest_TEST_1234567890_25'));
assert.equal([...counters.keys()].filter(k=>k.startsWith('aux_chat_')).length,1);
assert(!calls.some(k=>k.includes('192.0.2.1')));
resp=await api.handler.fetch(req({...body,guestId:'guest_TEST_1234567890_25'},false,'192.0.2.2'));assert.equal(resp.status,200);await resp.text();
assert.equal([...counters.keys()].filter(k=>k.startsWith('aux_chat_')).length,2);
for(let n=0;n<4;n++){resp=await api.handler.fetch(req({...body,guestId:'guest_TEST_1234567890_25'},false,'192.0.2.2'));assert.equal(resp.status,200);await resp.text();}
resp=await api.handler.fetch(req({...body,guestId:'guest_TEST_1234567890_25'},false,'192.0.2.2'));assert.equal(resp.status,401);
api=mockChat(async()=>j({error:'db fail'},503));resp=await api.handler.fetch(req());assert.equal(resp.status,503);
console.log('Guest quota tests PASS (IP ceiling shared across guest IDs, isolated IP, per-ID limit and fail closed)');
const broken={summary:'Implementation',operations:[
 {type:'write',path:'src/module.mjs',content:'import { x } from "./dep.js"; export const value = ;'},
 {type:'write',path:'settings.json',content:'{"active":}'},
 {type:'write',path:'src/dep.js',content:'export const x = 1;'}
]};
const repaired={summary:'Implementation repaired',operations:[
 {...broken.operations[0],content:'import { x } from "./dep.js"; export const value = x;'},
 {...broken.operations[1],content:'{"active":true}'},
 broken.operations[2]
]};
let modelRequests=[],quotaRequests=[];
api=mockChat(async(url,opt)=>{
 if(url.includes('consume_guest_message')){quotaRequests.push(url);return j(1);}
 if(url.includes('generativelanguage')){modelRequests.push({url,body:JSON.parse(opt.body)});return j(candidate(modelRequests.length===1?broken:repaired));}
 throw Error('Unexpected URL');
});
out=await(await api.handler.fetch(req())).text();
assert.match(out,/"type":"done"/);assert.match(out,/Static syntax checked: 3/);assert.match(out,/Syntax issues found/);assert.deepEqual(eventsOf(out).filter(e=>e.type==='status').map(e=>e.stage),['accepted','generation_request','proposal_received','syntax_check','repair_needed','repair_request','repair_check','patch_ready']);assert(!out.includes('value = ;'));
assert.equal(modelRequests.length,2);assert.equal(quotaRequests.length,2);
for(const request of modelRequests){
 const config=request.body.generationConfig;
 assert.equal(config.responseMimeType,'application/json');assert.equal(config.maxOutputTokens,24576);assert.equal(config.candidateCount,1);
 assert.deepEqual(config.responseJsonSchema.required,['summary','operations']);
 assert.deepEqual(config.responseJsonSchema.properties.operations.items.properties.type.enum,['write','delete']);
 assert.deepEqual(config.responseJsonSchema.properties.operations.items.required,['type','path']);
 assert.equal(config.responseSchema,undefined);
}
assert.equal(modelRequests[0].url,modelRequests[1].url);assert.match(JSON.stringify(modelRequests[1].body.contents),/Invalid plain JavaScript syntax/);
assert.match(JSON.stringify(modelRequests[1].body.contents),/Invalid JSON syntax/);
assert.equal(api.verifyStudioSyntax(JSON.stringify(repaired)).diagnostics.length,0);
assert.equal(api.verifyStudioSyntax(JSON.stringify(broken)).diagnostics.length,2);
assert.equal(api.verifyStudioSyntax(JSON.stringify({operations:[{type:'write',path:'src/code.cjs',content:'module.exports = 1;'},{type:'write',path:'src/code.js',content:'export default 1;'},{type:'write',path:'src/file.ts',content:'invalid TS skipped'}]})).checked,2);
for(const second of [broken,{summary:'dropped',operations:[]},{...repaired,operations:[...repaired.operations.slice(0,2),{...repaired.operations[2],content:'export const x = 99;'}]}]){
 modelRequests=[];quotaRequests=[];
 api=mockChat(async(url,opt)=>{
  if(url.includes('consume_guest_message')){quotaRequests.push(url);return j(1);}
  if(url.includes('generativelanguage')){modelRequests.push(url);return j(candidate(modelRequests.length===1?broken:second));}
  throw Error('Unexpected URL');
 });
 out=await(await api.handler.fetch(req())).text();
 assert.match(out,/"type":"error"/);assert(!out.includes('"type":"chunk"'));assert(!out.includes('"type":"done"'));
 assert.equal(modelRequests.length,2);assert.equal(quotaRequests.length,2);
}
// Provider capacity diagnostic, bounded retries, no data leakage in warnings.
const warningLog=[];const beforeWarn=console.warn;console.warn=(...args)=>warningLog.push(args);
let modelCount=0;
try {
 api=mockChat(async (url,opt)=>{
  if(url.includes('consume_guest_message'))return j(1);
  if(url.includes('generativelanguage')){modelCount++;return j({error:{message:'PRIVATE_PROVIDER_BODY'}},503);}
  throw Error('PRIVATE_NETWORK_EXCEPTION');
 });
 out=await(await api.handler.fetch(req())).text();
 assert.match(out,/temporarily unavailable or overloaded/);assert(!out.includes('"type":"chunk"'));assert(!out.includes('"type":"done"'));assert.equal(modelCount,3);
 assert.equal(warningLog.filter(x=>x[1]?.category==='provider_http'&&x[1]?.status===503).length,3);
 assert(!JSON.stringify(warningLog).includes('PRIVATE'));
 warningLog.length=0;modelCount=0;
 api=mockChat(async url=>{
  if(url.includes('consume_guest_message'))return j(1);
  modelCount++;return j(candidate(valid,'MAX_TOKENS'));
 });
 out=await(await api.handler.fetch(req())).text();assert.match(out,/reached its output limit/);assert.equal(modelCount,2);
 assert.equal(warningLog.filter(x=>x[1]?.finishReason==='MAX_TOKENS').length,2);
} finally {console.warn=beforeWarn;}
console.log('Structured output contract and safe provider diagnostics PASS');
console.log('Studio syntax repair tests PASS (ESM/JS/JSON, one repair only, no invalid patch or unrelated edits applied)');
// DeepSeek personal pilot: authenticated account only, strictly atomic
// patch validation, single provider attempt, Gemini receives the same context.
env.INFERAFT_API_KEY='test-key-not-real';
env.INFERAFT_STUDIO_PILOT_EMAIL='pilot@example.invalid';
const pilotUser={id:'pilot-user',email:'pilot@example.invalid',email_confirmed_at:'2026-12-01T00:00:00Z'};
const deepseek=(patch=valid,finish='stop')=>({choices:[{finish_reason:finish,message:{content:JSON.stringify(patch),reasoning_content:'PRIVATE_REASONING'}}]});
const orModels=['z-ai/glm-5.3:free','prime-intellect/intellect-4:free','particle-ai/particle-1:free'];
const endpoint=(model,tag='decart/fp4',overrides={})=>({model_id:model,tag,safety_retention:false,status:0,pricing:{prompt:'0',completion:'0',discount:0},supported_parameters:['max_tokens','temperature','response_format','structured_outputs'],max_completion_tokens:100000,context_length:100000,...overrides});
const defaultRoutes=orModels.map((model,index)=>endpoint(model,'test-provider/'+index));
const rwModel='gemma-4-26b-a4b-it-chimerax:free';
const rwRecord={id:rwModel,available:true,context_length:62000,endpoints:['/v1/chat/completions'],supported_parameters:['response_format','max_completion_tokens','temperature'],pricing:{input:{unit:'1M tokens',price_per_million_t:0},output:{unit:'1M tokens',price_per_million_t:0},caching:{read:{unit:'1M tokens',price_per_million_t:0}}}};
const runPilot=async({reply=deepseek(),identity=pilotUser,quota=1,guest=false,gemini=candidate(),payload=body,openRouterReplies=[],freeRemaining=50,routeRecords=defaultRoutes,routeError=false,xKiroReply=null,xKiroQuota=1000000,xKiroCatalog=null,rwReply=null,rwCatalog=[rwRecord]}={})=>{
 const requests=[];
 const runner=mockChat(async (url,opt)=>{
  if(url.includes('/auth/v1/user'))return j(identity);
  if(url.includes('blocked_users')||url.includes('user_limits'))return j([]);
  if(url.includes('consume_guest_message'))return j(quota);
  if(url==='https://inferaft.com/v1/chat/completions'){
   requests.push({provider:'deepseek',body:JSON.parse(opt.body),redirect:opt.redirect});
   return reply instanceof Response ? reply : j(reply);
  }
  if(url==='https://openrouter.ai/api/v1/key')return j({data:{free_model_daily_requests:{limit:50,remaining:freeRemaining},label:'PRIVATE_KEY_LABEL'}});
  if(url==='https://openrouter.ai/api/v1/endpoints/zdr') { assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');assert.equal(opt.headers,undefined);return routeError?j({},503):j({data:routeRecords}); }
  if(url==='https://openrouter.ai/api/v1/chat/completions'){
   const b=JSON.parse(opt.body);
   const index=requests.filter(r=>r.provider==='openrouter').length;
   requests.push({provider:'openrouter',body:b,redirect:opt.redirect});
   const answer=openRouterReplies[index];
   return answer instanceof Response?answer:j({...deepseek(answer||valid),model:b.model,usage:{cost:0}});
  }
  if(url==='https://api.routeway.ai/v1/models')return j({data:rwCatalog});
  if(url==='https://api.routeway.ai/v1/chat/completions'){
   const b=JSON.parse(opt.body);requests.push({provider:'routeway',body:b,redirect:opt.redirect});
   return rwReply instanceof Response?rwReply:j({...deepseek(rwReply||valid),model:b.model,usage:{cost:0}});
  }
  if(url==='https://api.xkiro.com/v1/usage')return j({free_tokens:{remaining:xKiroQuota,limit_per_day:1000000,bonus_remaining:30000000}});
  if(url==='https://api.xkiro.com/v1/models')return j({data:xKiroCatalog||[{id:'qwen/qwen3.8-max:free',modality:'chat',access_tier:'free',billing:'free',access:{available:true},pricing:{unit:'per_1m_tokens',input:0,output:0}}]});
  if(url==='https://api.xkiro.com/v1/chat/completions'){
   const b=JSON.parse(opt.body);requests.push({provider:'xkiro',body:b,redirect:opt.redirect});
   return xKiroReply instanceof Response?xKiroReply:j({...deepseek(xKiroReply||valid),model:b.model});
  }
  if(url.includes('generativelanguage')){requests.push({provider:'gemini',body:JSON.parse(opt.body)});return j(gemini);}
  throw Error('Unexpected');
 });
 const response=await runner.handler.fetch(req(payload,!guest));
 return {events:eventsOf(await response.text()),requests};
};
const originalNow=Date.now;
Date.now=()=>Date.parse('2026-12-24T12:00:00Z');
let pilot=await runPilot();
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek']);
assert.equal(pilot.requests[0].body.model,'deepseek-v4.1-flash');
assert.equal(pilot.requests[0].body.response_format.type,'json_object');
assert.equal(pilot.requests[0].redirect,'error');
assert.equal(pilot.requests[0].body.messages[1].content,'project context');
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
assert(!JSON.stringify(pilot.events).includes('PRIVATE_REASONING'));
for(const reply of [j({error:{code:'plan_usage_limit',message:'PRIVATE_PROVIDER_BODY'}},402),j({error:'rate limit'},429),j({},503),deepseek(valid,'length'),{choices:[{finish_reason:'stop',message:{content:'{invalid partial'}}]},deepseek({summary:'x',operations:[{type:'write',path:'../bad',content:'x'}]})]){
 pilot=await runPilot({reply});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','gemini']);
 assert.deepEqual(pilot.requests[1].body.contents,body.contents);
 assert(pilot.events.some(e=>e.stage==='provider_fallback'));
 assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
 assert(pilot.events.some(e=>e.type==='done'));
 assert(!JSON.stringify(pilot.events).includes('PRIVATE_PROVIDER_BODY'));
}
pilot=await runPilot({reply:deepseek(broken),gemini:candidate(repaired)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','gemini']);
assert.match(JSON.stringify(pilot.requests[1].body.contents),/Invalid plain JavaScript syntax/);
assert(pilot.events.some(e=>e.stage==='repair_check'));
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
for(const args of [{guest:true},{identity:{...pilotUser,email:'someone@example.invalid'}},{identity:{...pilotUser,email_confirmed_at:null}},{quota:13}]){
 pilot=await runPilot(args);
 assert.deepEqual(pilot.requests.map(r=>r.provider),['gemini']);
}
// OpenRouter is the middle provider; all choices are explicitly free and
// bounded by zero pricing plus non-collecting/ZDR policy, never the paid router.
env.OPENROUTER_API_KEY='test-key-not-real';
env.STUDIO_ENABLE_OPENROUTER_BACKUP='true';
pilot=await runPilot({reply:j({error:'quota'},402)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter']);
assert.equal(pilot.requests[1].body.model,orModels[0]);
assert.equal(pilot.requests[1].body.messages[1].content,'project context');
assert.deepEqual(pilot.requests[1].body.provider.max_price,{prompt:0,completion:0,request:0});
assert.equal(pilot.requests[1].body.provider.data_collection,'deny');
assert.equal(pilot.requests[1].body.provider.zdr,true);
assert.equal(pilot.requests[1].body.provider.require_parameters,true);
assert.equal(pilot.requests[1].body.provider.allow_fallbacks,false);
assert.deepEqual(pilot.requests[1].body.provider.only,['test-provider/0']);
assert.equal(pilot.requests[1].redirect,'error');
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
pilot=await runPilot({reply:j({},503),openRouterReplies:[j({},503),j({},404),j({},503)]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter','openrouter','gemini']);
assert.deepEqual(pilot.requests.filter(r=>r.provider==='openrouter').map(r=>r.body.model),orModels);
assert.deepEqual(pilot.requests.at(-1).body.contents,body.contents);
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
for(const orReply of [j({},429),j({},402),j({},401),j({...deepseek(),model:orModels[0],usage:{cost:1}}),j({...deepseek(),model:orModels[0]})]){
 pilot=await runPilot({reply:j({},402),openRouterReplies:[orReply]});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','gemini']);
 assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
}
pilot=await runPilot({reply:deepseek(broken),openRouterReplies:[repaired]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter']);
assert.match(JSON.stringify(pilot.requests[1].body.messages),/Invalid plain JavaScript syntax/);
assert(pilot.events.some(e=>e.stage==='repair_check'));
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
pilot=await runPilot({reply:j({},402),openRouterReplies:[broken,repaired]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter']);
assert.match(JSON.stringify(pilot.requests[2].body.messages),/Invalid plain JavaScript syntax/);
assert(pilot.events.some(e=>e.stage==='repair_check'));
pilot=await runPilot({reply:j({},402),openRouterReplies:[j({...deepseek(valid,'content_filter'),model:orModels[0]})]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter']);
assert(pilot.events.some(e=>e.type==='error'));assert(!pilot.events.some(e=>e.type==='chunk'));
pilot=await runPilot({payload:{...body,studioBackupTest:true}});
assert.deepEqual(pilot.requests.map(r=>r.provider),['openrouter']);
assert(pilot.events.some(e=>e.stage==='backup_test'));
for(const args of [{guest:true},{identity:{...pilotUser,email:'someone@example.invalid'}},{identity:{...pilotUser,email_confirmed_at:null}},{quota:21}]){
 pilot=await runPilot({...args,payload:{...body,studioBackupTest:true}});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['gemini']);
}
pilot=await runPilot({reply:j({},402),freeRemaining:0});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','gemini']);
assert(!JSON.stringify(pilot.events).includes('PRIVATE_KEY_LABEL'));
// Real catalog shape: only the GLM strict-ZDR free endpoint is currently eligible.
// Retained, paid, unsupported, inactive, incomplete, or unknown records cannot
// cause a generation call; the exact endpoint tag is pinned, never a broad provider.
const strictRoutes=[endpoint(orModels[0]),endpoint(orModels[1],'example/safety',{safety_retention:true}),endpoint(orModels[2],'example/paid',{pricing:{prompt:'0.001',completion:'0'}}),endpoint(orModels[2],'example/nojson',{supported_parameters:['max_tokens','temperature']}),endpoint(orModels[2],'example/noexplicitretention',{safety_retention:undefined}),endpoint(orModels[2],'example/inactive',{status:1}),endpoint(orModels[2],'example/short',{max_completion_tokens:100}),endpoint(orModels[2],'example/cachecost',{pricing:{prompt:'0',completion:'0',input_cache_read:'0.01'}}),endpoint('paid/model','example/paidmodel')];
pilot=await runPilot({reply:j({},402),routeRecords:strictRoutes,openRouterReplies:[valid]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter']);
assert.equal(pilot.requests[1].body.model,orModels[0]);
assert.deepEqual(pilot.requests[1].body.provider.only,['decart/fp4']);
for(const routeArgs of [{routeRecords:strictRoutes.slice(1)},{routeRecords:null},{routeError:true},{routeRecords:[endpoint(orModels[0]),endpoint(orModels[0],'decart/fp4/retained',{safety_retention:true})]}]){
 pilot=await runPilot({reply:j({},402),...routeArgs});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','gemini']);
 assert.deepEqual(pilot.requests.at(-1).body.contents,body.contents);
 assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
}
const upstreamLimited=()=>new Response(JSON.stringify({error:{message:'Provider returned error',metadata:{limit_source:'upstream_provider_shared_pool',raw:'PRIVATE_CONTENT'}}}),{status:429,headers:{'Retry-After':'1'}});
pilot=await runPilot({reply:j({},402),routeRecords:strictRoutes,openRouterReplies:[upstreamLimited(),valid]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter']);
assert.deepEqual(pilot.requests[1].body,pilot.requests[2].body);
assert(pilot.events.some(e=>e.stage==='retry_request'));
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
pilot=await runPilot({reply:j({},402),routeRecords:strictRoutes,openRouterReplies:[upstreamLimited(),upstreamLimited()]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter','gemini']);
assert.deepEqual(pilot.requests.at(-1).body.contents,body.contents);
assert.equal(pilot.events.filter(e=>e.stage==='retry_request').length,1);
for(const limited of [new Response(JSON.stringify({error:{message:'daily limit',metadata:{limit_source:'upstream_provider_shared_pool'}}}),{status:429,headers:{'Retry-After':'1'}}),new Response(JSON.stringify({error:{message:'Provider returned error',metadata:{limit_source:'upstream_provider_shared_pool'}}}),{status:429,headers:{'Retry-After':'1','X-RateLimit-Limit':'50'}}),new Response(JSON.stringify({error:{message:'Provider returned error',metadata:{provider_code:429}}}),{status:429,headers:{'Retry-After':'1'}})]){
 pilot=await runPilot({reply:j({},402),routeRecords:strictRoutes,openRouterReplies:[limited]});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','gemini']);
 assert(!pilot.events.some(e=>e.stage==='retry_request'));
}
const orWarnings=[], originalWarn=console.warn;
console.warn=(...args)=>orWarnings.push(args);
try{
 pilot=await runPilot({reply:j({},402),openRouterReplies:[j({error:{message:'No endpoints found matching your data policy PRIVATE_CONTENT'}},404),new Response(JSON.stringify({error:{message:'Provider returned error',metadata:{limit_source:'upstream_provider_shared_pool',raw:'PRIVATE_CONTENT'}}}),{status:429,headers:{'Retry-After':'60'}})]});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter','gemini']);
 assert(orWarnings.some(w=>w[1]?.reason==='no_eligible_data_policy'));
 assert(orWarnings.some(w=>w[1]?.reason==='upstream_provider_limit'&&w[1]?.retryAfterSeconds===60));
 assert(!JSON.stringify(orWarnings).includes('PRIVATE_CONTENT'));
}finally{console.warn=originalWarn;}
// xKiro is reached only after DeepSeek and OpenRouter, for an authenticated personal pilot.
env.XKIRO_API_KEY='test-key-not-real';
pilot=await runPilot({reply:j({},402),openRouterReplies:[j({},429)]});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','xkiro']);
assert.equal(pilot.requests.at(-1).body.model,'qwen/qwen3.8-max:free');
assert.equal(pilot.requests.at(-1).body.messages[1].content,'project context');
assert.equal(pilot.requests.at(-1).body.response_format.type,'json_object');
assert.equal(pilot.requests.at(-1).redirect,'error');
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
for(const args of [{xKiroReply:j({},429)},{xKiroReply:j({},503)},{xKiroReply:j({...deepseek(),model:'paid-model'})},{xKiroReply:j({...deepseek(),model:'qwen/qwen3.8-max:free',usage:{cost:1}})},{xKiroReply:j({...deepseek(valid,'length'),model:'qwen/qwen3.8-max:free'})}]){
 pilot=await runPilot({...args,payload:{...body,studioBackupTest:'xkiro'}});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['xkiro','gemini']);
 assert.deepEqual(pilot.requests.at(-1).body.contents,body.contents);
 assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
}
for(const args of [{xKiroQuota:0},{xKiroCatalog:[]},{xKiroCatalog:[{id:'qwen/qwen3.8-max:free',modality:'chat',access_tier:'free',billing:'wallet',access:{available:true},pricing:{unit:'per_1m_tokens',input:0,output:0}}]},{guest:true},{identity:{...pilotUser,email:'someone@example.invalid'}},{identity:{...pilotUser,email_confirmed_at:null}},{quota:21}]){
 pilot=await runPilot({...args,payload:{...body,studioBackupTest:'xkiro'}});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['gemini']);
}
pilot=await runPilot({reply:j({},402),routeRecords:strictRoutes,openRouterReplies:[upstreamLimited(),upstreamLimited()],xKiroReply:j({},429)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','openrouter','openrouter','xkiro','gemini']);
assert.equal(pilot.requests[3].body.messages[1].content,'project context');
assert.deepEqual(pilot.requests[4].body.contents,body.contents);
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
pilot=await runPilot({payload:{...body,studioBackupTest:'xkiro'},xKiroReply:broken,gemini:candidate(repaired)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['xkiro','gemini']);
assert.match(JSON.stringify(pilot.requests.at(-1).body.contents),/Invalid plain JavaScript syntax/);
assert(pilot.events.some(e=>e.stage==='repair_check'));
pilot=await runPilot({payload:{...body,studioBackupTest:'xkiro'},xKiroReply:j({},403)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['xkiro']);assert(!pilot.events.some(e=>e.type==='chunk'));
// Routeway replaces OpenRouter while preserving its dormant configuration.
env.ROUTEWAY_API_KEY='test-key-not-real';
pilot=await runPilot({reply:j({},402)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','routeway']);
assert.equal(pilot.requests[1].body.model,rwModel);
assert.equal(pilot.requests[1].body.max_completion_tokens,12288);
assert.equal(pilot.requests[1].body.response_format.type,'json_object');
assert.equal(pilot.requests[1].body.messages[1].content,'project context');
assert.equal(pilot.requests[1].redirect,'error');
assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
for(const rwReply of [j({},429),j({},503),j({...deepseek(),model:'paid-model'}),j({...deepseek(),model:rwModel,usage:{cost:1}}),j({...deepseek(valid,'length'),model:rwModel}),j({...deepseek(),model:rwModel,choices:[{finish_reason:'stop',message:{content:'{partial'}}]})]){
 pilot=await runPilot({payload:{...body,studioBackupTest:'routeway'},rwReply});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['routeway','xkiro']);
 assert.equal(pilot.requests[1].body.messages[1].content,'project context');
 assert.equal(pilot.events.filter(e=>e.type==='chunk').length,1);
}
for(const rwCatalog of [[],[{...rwRecord,available:false}],[{...rwRecord,context_length:100}],[{...rwRecord,supported_parameters:['temperature']}],[{...rwRecord,pricing:{...rwRecord.pricing,output:{unit:'1M tokens',price_per_million_t:1}}}],[{...rwRecord,pricing:{...rwRecord.pricing,caching:{read:{unit:'1M tokens',price_per_million_t:1}}}}]]){
 pilot=await runPilot({payload:{...body,studioBackupTest:'routeway'},rwCatalog});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['xkiro']);
}
pilot=await runPilot({payload:{...body,studioBackupTest:'routeway'},rwReply:broken,xKiroReply:repaired});
assert.deepEqual(pilot.requests.map(r=>r.provider),['routeway','xkiro']);
assert.match(JSON.stringify(pilot.requests[1].body.messages),/Invalid plain JavaScript syntax/);
assert(pilot.events.some(e=>e.stage==='repair_check'));
pilot=await runPilot({payload:{...body,studioBackupTest:'routeway'},rwReply:j({},403)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['routeway']);assert(!pilot.events.some(e=>e.type==='chunk'));
pilot=await runPilot({reply:j({},402),rwReply:j({},429),xKiroReply:j({},429)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','routeway','xkiro','gemini']);
assert.deepEqual(pilot.requests.at(-1).body.contents,body.contents);
for(const args of [{guest:true},{identity:{...pilotUser,email:'someone@example.invalid'}},{identity:{...pilotUser,email_confirmed_at:null}},{quota:21}]){
 pilot=await runPilot({...args,payload:{...body,studioBackupTest:'routeway'}});
 assert.deepEqual(pilot.requests.map(r=>r.provider),['gemini']);
}
delete env.ROUTEWAY_API_KEY;delete env.STUDIO_ENABLE_OPENROUTER_BACKUP;
pilot=await runPilot({reply:j({},402)});
assert.deepEqual(pilot.requests.map(r=>r.provider),['deepseek','xkiro']);
// Public real-time events expose phases, not model or provider identifiers.
for(const event of pilot.events.filter(e=>e.type==='status')){
 assert(!/DeepSeek|OpenRouter|Routeway|xKiro|Gemini|gemma-4|qwen3|gemini-/i.test(JSON.stringify(event)),JSON.stringify(event));
}
console.log('Routeway replacement PASS: exact free catalog, viable context, no paid or old router, atomic fallback, policy stop, quota and identity.');
delete env.XKIRO_API_KEY;
console.log('xKiro free pilot PASS: free catalog gate, identity, quota, four-provider context preservation, repair and policy stop');
delete env.OPENROUTER_API_KEY;
console.log('OpenRouter free chain PASS: provider order, exact zero-cost IDs/filter, identity, quota, full-context repair, policy stop, fallback to Gemini');
Date.now=()=>Date.parse('2027-03-30T00:00:00Z');
pilot=await runPilot();assert.deepEqual(pilot.requests.map(r=>r.provider),['gemini']);
Date.now=originalNow;
delete env.INFERAFT_API_KEY; delete env.INFERAFT_STUDIO_PILOT_EMAIL;
console.log('DeepSeek personal pilot and atomic Gemini fallback PASS (quota, malformed/truncated/unsafe patches, repair, identity restrictions)');
console.log('Chat tests PASS (Gemini core fallback, strict validation, no Studio memory, private search filtering, fail-closed quota, PDF ref precheck)');
let dreamCalls=[];
const dream=Function('fetch','process',dreamSrc+'\nreturn {GET};')(async(url,opt)=>{
 dreamCalls.push([url,opt?.method]);
 if(url.includes('rpc/seed_dream_jobs'))return j(1);
 if(url.includes('status=eq.pending')&&opt?.method==='PATCH')return j([{id:'job'}]);
 if(url.includes('status=eq.pending'))return j([{id:'job',user_id:'u'}]);
 if(url.includes('conversation_events')&&url.includes('limit=30'))return j([{id:'event',role:'user',content:'test',created_at:'2026-12-23'}]);
 if(url.includes('conversation_events')&&url.includes('limit=1'))return j([{id:'remaining'}]);
 if(url.includes('memories'))return j([]);
 if(url.includes('generativelanguage'))return j(candidate({operations:[]}));
 if(url.includes('rpc/enqueue_dream_job')||opt?.method==='PATCH')return j({});
 throw Error('Unexpected mock URL');
},{env});
resp=await dream.GET(new Request('https://mock.invalid/api/dream',{headers:{authorization:'Bearer mock'}}));
assert.equal(resp.status,200);assert.equal((await resp.json()).status,'completed');
assert(dreamCalls.some(([u])=>u.includes('rpc/seed_dream_jobs')));assert(dreamCalls.some(([u])=>u.includes('rpc/enqueue_dream_job')));
assert(dreamCalls.some(([u])=>u.includes('conversation_events?id=in.')));
console.log('Dream tests PASS (recovery sweep, atomic claim, mark processed, requeue remaining)');

const excerptOp={type:'replace',path:'app.js',find:'const old = 1;',content:'const old = 2;'};
const excerptPatch={summary:'Targeted update',operations:[excerptOp]};
assert.deepEqual(JSON.parse(api.studioPayload(candidate(excerptPatch))),excerptPatch);
for(const find of ['',null,' '.repeat(20),'x'.repeat(7001)])
  assert.throws(()=>api.studioPayload(candidate({...excerptPatch,operations:[{...excerptOp,find}]})));
let excerptConfig;
const excerptApi=mockChat(async(url,opt)=>{
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('generativelanguage')){
   excerptConfig=JSON.parse(opt.body).generationConfig;
   return j(candidate(excerptPatch));
 }
 throw Error('Unexpected URL');
});
const excerptStream=await(await excerptApi.handler.fetch(req({...body,studioExcerpts:true}))).text();
assert(excerptConfig.responseJsonSchema.properties.operations.items.properties.type.enum.includes('replace'));
const excerptResult=JSON.parse(eventsOf(excerptStream).filter(e=>e.type==='chunk').map(e=>e.text).join(''));
assert.deepEqual(excerptResult.operations,[excerptOp]);
console.log('Excerpt schema and streamed replacement PASS');
const readMore={summary:'Need dependency',operations:[],readPaths:['src/util.ts']};
assert.deepEqual(JSON.parse(api.studioPayload(candidate(readMore))),readMore);
assert.throws(()=>api.studioPayload(candidate({...readMore,operations:[excerptOp]})));
const grouped={...excerptOp,additional:[{find:'old',content:'new'}]};
assert.deepEqual(JSON.parse(api.studioPayload(candidate({summary:'edit',operations:[grouped]}))).operations,[grouped]);
assert.throws(()=>api.studioPayload(candidate({summary:'edit',operations:[{...grouped,additional:Array(8).fill(grouped.additional[0])}]})));
const searchOnly={summary:'Search',operations:[],searchCode:'Widget'};
assert.deepEqual(JSON.parse(api.studioPayload(candidate(searchOnly))),searchOnly);
for(const bad of [{searchCode:'  '},{searchCode:'a'.repeat(81)},{searchCode:42},{readPaths:['other.js']},{operations:[excerptOp]}])
  assert.throws(()=>api.studioPayload(candidate({...searchOnly,...bad})));

// Smart routing is opt-in from the new UI; both choices keep the existing
// core chain, and only short general read-only questions reorder its models.
let routeCalls=[];
const smartApi=mockChat(async(url,opt)=>{
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('generativelanguage')){routeCalls.push({url,body:JSON.parse(opt.body)});return j(candidate({summary:'Four.',operations:[]}));}
 throw Error('Unexpected route');
});
const generalPayload={...body,studioTask:'What is 2+2?',studioReadOnly:true,studioRouting:'auto'};
let smartEvents=eventsOf(await(await smartApi.handler.fetch(req(generalPayload))).text());
assert(routeCalls[0].url.includes('gemini-3.5-flash-lite'));assert.deepEqual(routeCalls[0].body.contents,[{role:'user',parts:[{text:'What is 2+2?'}]}]);assert(smartEvents.some(e=>e.stage==='routing_profile'));assert(smartEvents.some(e=>e.stage==='routing_summary'&&e.detail.includes('1 generation attempt')));
assert(!/Gemini|gemini-|DeepSeek|Routeway|xKiro/i.test(JSON.stringify(smartEvents)));
routeCalls=[];await(await smartApi.handler.fetch(req({...generalPayload,studioRouting:'thorough'}))).text();assert(routeCalls[0].url.includes('gemini-3.6-flash'));
routeCalls=[];await(await smartApi.handler.fetch(req({...generalPayload,studioTask:'Can you explain this code?'}))).text();assert(routeCalls[0].url.includes('gemini-3.6-flash'));
routeCalls=[];await(await smartApi.handler.fetch(req({...body,studioRouting:'auto'}))).text();assert(routeCalls[0].url.includes('gemini-3.6-flash'));
console.log('Smart routing PASS: short general Ask prioritized lighter eligible core only; thorough/code/build retain full order, private context omitted, no provider names.');

// Consumer cancellation must abort the running provider and never trigger a
// backup generation. This is a synthetic provider with an observable signal.
let abortSeen=false,abortRequests=0,started;
const startGate=new Promise(resolve=>started=resolve);
const cancelApi=mockChat(async(url,opt)=>{
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('generativelanguage')){
  abortRequests++;started();
  return new Promise((resolve,reject)=>{
   opt.signal.addEventListener('abort',()=>{abortSeen=true;reject(new DOMException('Cancelled','AbortError'));},{once:true});
  });
 }
 throw Error('Unexpected');
});
const cancelResponse=await cancelApi.handler.fetch(req({...body,studioRouting:'auto'}));
const cancelReader=cancelResponse.body.getReader();
await startGate;await cancelReader.cancel();await new Promise(r=>setTimeout(r,30));
assert(abortSeen);assert.equal(abortRequests,1);
console.log('Studio stream cancellation PASS: provider signal aborted, no fallback generation.');

// The short cooldown is scoped to the personal pilot and is not a quota
// balance. Durable quota gates remain checked before any eligible generation.
env.INFERAFT_API_KEY='synthetic';env.INFERAFT_STUDIO_PILOT_EMAIL=pilotUser.email;
let cooldownRequests=[];
const cooldownApi=mockChat(async(url,opt)=>{
 if(url.includes('/auth/v1/user'))return j(pilotUser);
 if(url.includes('blocked_users')||url.includes('user_limits'))return j([]);
 if(url.includes('consume_guest_message'))return j(1);
 if(url==='https://inferaft.com/v1/chat/completions'){cooldownRequests.push('primary');return j({},429);}
 if(url.includes('generativelanguage')){cooldownRequests.push('backup');return j(candidate());}
 throw Error('Unexpected cooldown route');
});
Date.now=()=>Date.parse('2026-12-24T12:00:00Z');
try{
 const payload={...body,studioRouting:'auto'};
 let result=eventsOf(await(await cooldownApi.handler.fetch(req(payload,true))).text());
 assert.deepEqual(cooldownRequests,['primary','backup']);assert(result.some(e=>e.type==='done'));
 cooldownRequests=[];result=eventsOf(await(await cooldownApi.handler.fetch(req(payload,true))).text());
 assert.deepEqual(cooldownRequests,['backup']);assert(result.some(e=>e.stage==='routing_cooldown'));
 Date.now=()=>Date.parse('2026-12-24T12:02:01Z');cooldownRequests=[];
 await(await cooldownApi.handler.fetch(req(payload,true))).text();assert.deepEqual(cooldownRequests,['primary','backup']);
}finally{Date.now=originalNow;delete env.INFERAFT_API_KEY;delete env.INFERAFT_STUDIO_PILOT_EMAIL;}
console.log('Verified pilot cooldown PASS: temporary capacity pause, backup continuation, expiry, no extra quota-generating primary call.');
// One bounded syntax repair per server request even when a pilot repair fails.
// A later fresh valid implementation is allowed but must not claim a repair.
env.INFERAFT_API_KEY='synthetic';env.INFERAFT_STUDIO_PILOT_EMAIL=pilotUser.email;
let repairCalls=0;
const repairBudgetApi=mockChat(async(url,opt)=>{
 if(url.includes('/auth/v1/user'))return j(pilotUser);
 if(url.includes('blocked_users')||url.includes('user_limits'))return j([]);
 if(url.includes('consume_guest_message'))return j(1);
 if(url==='https://inferaft.com/v1/chat/completions')return j(deepseek(broken));
 if(url.includes('generativelanguage')){repairCalls++;return j(candidate(repairCalls===1?broken:valid));}
 throw Error('Unexpected');
});
Date.now=()=>Date.parse('2026-12-24T12:00:00Z');
try{
 const result=eventsOf(await(await repairBudgetApi.handler.fetch(req({...body,studioRouting:'auto'},true))).text());
 assert.equal(result.filter(e=>e.stage==='repair_request').length,1);assert.equal(repairCalls,2);assert(result.some(e=>e.type==='done'));
 const patch=JSON.parse(result.find(e=>e.type==='chunk').text);assert(!patch.summary.includes('Repaired syntax errors.'));
}finally{Date.now=originalNow;delete env.INFERAFT_API_KEY;delete env.INFERAFT_STUDIO_PILOT_EMAIL;}
console.log('Single repair budget PASS: unsuccessful backup repair does not reset budget or falsely label fresh valid patch.');

import assert from 'node:assert/strict';
import handler from '../api/chat.js';
import {analyzeYouTubeVideo} from '../lib/youtube-video.js';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',GEMINI_API_KEY:'mock',RADOX_API_KEY:'mock',TAVILY_API_KEY:'mock'});
const canonical='https://www.youtube.com/watch?v=ytjgy30Cono';
const query='Roman Urdu mein yeh video samjhao https://youtu.be/ytjgy30Cono?si=TRACKING_VALUE';
const base={mode:'fast',guestId:'guest_VIDEO_123456789',conversationId:'synthetic-test',contents:[{role:'user',parts:[{text:'PRIVATE_PREVIOUS_MESSAGE'}]},{role:'model',parts:[{text:'PRIVATE_PREVIOUS_ANSWER'}]},{role:'user',parts:[{text:query}]}],systemInstruction:{parts:[{text:'PRIVATE_CLIENT_INSTRUCTION'}]}};
const req=(body=base,auth=true)=>new Request('https://mock.invalid/api/chat',{method:'POST',headers:auth?{authorization:'Bearer qa'}:{},body:JSON.stringify(body)});
const j=(body,status=200)=>Response.json(body,{status});
const mockResult=(modalities=[{modality:'VIDEO',tokenCount:1300},{modality:'TEXT',tokenCount:45}],finishReason='STOP')=>({candidates:[{finishReason,content:{parts:[{text:'hidden',thought:true},{text:'<thought>private chain</thought>Actual summary 00:15\n[IMAGE_GEN]IMAGE_GENERATION_TRIGGER::ignore'}]}}],usageMetadata:{promptTokensDetails:modalities}});
const events=async r=>(await r.text()).split(/\n\n/).filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
let calls=[],counters=new Map(),opts={};
const reset=(settings={})=>{calls=[];counters=new Map();opts=settings;};
globalThis.fetch=async (url,options={})=>{
 calls.push({url,body:options.body?JSON.parse(options.body):null});
 if(url.includes('/auth/v1/user'))return j({id:'user_qa'});
 if(url.includes('blocked_users'))return j(opts.banned?[{ban_type:'permanent'}]:[]);
 if(url.includes('user_limits'))return j([]);
 if(url.includes('consume_guest_message')){
   if(opts.quotaFail)return j({},503);
   const bucket=JSON.parse(options.body).p_guest_id;
   const n=(counters.get(bucket)||0)+1;counters.set(bucket,n);
   return j(opts.globalLimited&&bucket.startsWith('aux_youtube_global_')?9:n);
 }
 if(url.includes('conversation_events')||url.includes('enqueue_dream_job'))return j([]);
 if(url.includes('generativelanguage.googleapis.com')){
   assert.equal(options.headers['x-goog-api-key'],'mock');
   if(opts.rejectPrimary&&url.includes('gemini-3.6-flash'))return j({},503);
   if(opts.invalidVideo)return j({},400);
   return j(opts.result??mockResult());
 }
 throw Error('Unexpected external call: '+url);
};
const modelCalls=()=>calls.filter(x=>x.url.includes('generativelanguage'));
reset();let r=await handler.fetch(req(base,false));assert.equal(r.status,401);assert.equal(calls.length,0);
reset();r=await handler.fetch(req({...base,contents:[{role:'user',parts:[{text:query},{fileData:{fileUri:'https://evil.invalid'}}]}]}));assert.equal(r.status,400);assert.equal(modelCalls().length,0);
reset();r=await handler.fetch(req({...base,contents:[{role:'user',parts:[{text:query+' https://youtu.be/aaaaaaaaaaa'}]}]}));assert.equal(r.status,400);assert.equal(modelCalls().length,0);
reset();r=await handler.fetch(req({...base,contents:[{role:'user',parts:[{text:query},{inlineData:{mimeType:'image/png',data:'a'}}]}]}));assert.equal(r.status,400);assert.equal(modelCalls().length,0);
reset({banned:true});r=await handler.fetch(req());assert.equal(r.status,403);assert.equal(counters.size,0);assert.equal(modelCalls().length,0);
reset({quotaFail:true});r=await handler.fetch(req());assert.equal(r.status,503);assert.equal(modelCalls().length,0);
reset({globalLimited:true});r=await handler.fetch(req());assert.equal(r.status,429);assert.equal(modelCalls().length,0);
reset();r=await handler.fetch(req());assert.equal(r.status,200);let e=await events(r);
assert.deepEqual(e.filter(x=>x.type==='status').map(x=>x.stage),['youtube_video','youtube_verified','receiving','finishing']);
assert(e.some(x=>x.type==='sources'&&x.sources[0].url===canonical));assert(e.some(x=>x.type==='chunk'&&x.text.includes('Actual summary')));assert.equal(e.at(-1).type,'done');
assert(!JSON.stringify(e).includes('private chain')&&!JSON.stringify(e).includes('hidden')&&!JSON.stringify(e).includes('[IMAGE_GEN]'));
assert.equal(modelCalls().length,1);const sent=modelCalls()[0].body;
assert.equal(sent.contents.length,1);assert.deepEqual(sent.contents[0].parts[0],{fileData:{fileUri:canonical}});
assert(!JSON.stringify(sent).includes('PRIVATE_')&&!JSON.stringify(sent).includes('TRACKING_VALUE'));assert(sent.contents[0].parts[1].text.includes('Roman Urdu'));
assert(calls.every(c=>!c.url.includes('radoxai')&&!c.url.includes('tavily')));assert.equal(counters.size,2);
assert.equal((await handler.fetch(req())).status,200);r=await handler.fetch(req());assert.equal(r.status,429);assert.equal(modelCalls().length,2);
reset({result:mockResult([{modality:'TEXT',tokenCount:50}])});e=await events(await handler.fetch(req()));assert(e.some(x=>x.type==='error'&&x.message.includes('did not confirm')));assert(!e.some(x=>['chunk','done'].includes(x.type)));assert.equal(modelCalls().length,1);
reset({result:mockResult(undefined,'MAX_TOKENS')});e=await events(await handler.fetch(req()));assert(e.some(x=>x.type==='error'&&x.message.includes('incomplete')));assert(!e.some(x=>['chunk','done'].includes(x.type)));
reset({invalidVideo:true});e=await events(await handler.fetch(req()));assert(e.some(x=>x.type==='error'&&x.message.includes('public')));assert.equal(modelCalls().length,1);
reset({rejectPrimary:true});e=await events(await handler.fetch(req()));assert(e.some(x=>x.type==='done'));assert.equal(modelCalls().length,2);assert(modelCalls()[1].url.includes('gemini-3.5-flash-lite'));
let called=false;await assert.rejects(analyzeYouTubeVideo({url:'https://evil.invalid',question:'x',fetchImpl:async()=>{called=true;}}),/valid public/);assert.equal(called,false);
const abort=new AbortController();abort.abort();await assert.rejects(analyzeYouTubeVideo({url:canonical,question:'x',signal:abort.signal,fetchImpl:async()=>{called=true;}}),{name:'AbortError'});assert.equal(called,false);
console.log('YouTube integration PASS: auth, no arbitrary media, one URL, attachment isolation, account/global quotas, Gemini-only, video tokens required, invalid/partial rejection, bounded fallback and source link.');

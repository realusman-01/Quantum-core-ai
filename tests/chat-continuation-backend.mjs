import assert from 'node:assert/strict';
import handler from '../api/chat.js';
import {dedupeChatContinuation} from '../lib/chat-continuation.js';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',RADOX_API_KEY:'mock',GEMINI_API_KEY:'mock'});
const j=(v,status=200)=>Response.json(v,{status});
const event=(provider,text,reason)=>provider==='gemini'?{candidates:[{content:{parts:[{text}]},...(reason?{finishReason:reason}:{})}]}:{choices:[{delta:{content:text},...(reason?{finish_reason:reason}:{})}]};
const sse=(...events)=>new Response(events.map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
const user={role:'user',parts:[{text:'Hello, explain this simple example.'}]};
const history=[{role:'user',parts:[{text:'Use Roman Urdu.'}]},{role:'model',parts:[{text:'Theek hai.'}]},user];
const request=(mode='core',signal)=>new Request('https://mock.invalid/api/chat',{method:'POST',signal,body:JSON.stringify({guestId:'guest_CONTINUATION_12345678',mode,contents:history})});
const events=async r=>(await r.text()).split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
const answer=e=>e.filter(x=>x.type==='chunk').map(x=>x.text).join('');
let calls=[],reply,quota,saved=[],quotaWrites=0;
function reset(fn){calls=[];quota=0;saved=[];quotaWrites=0;reply=fn;}
globalThis.fetch=async(url,opt={})=>{
 url=String(url);const body=opt.body?JSON.parse(opt.body):null;
 if(url.includes('consume_guest_message')){quota++;return j(1);}
 if(url.includes('radoxai')&&body.stream===false)return j({choices:[{message:{content:'NO'}}]});
 if(url.includes('radoxai')||url.includes('generativelanguage')){
   const provider=url.includes('radoxai')?'radox':'gemini';calls.push({provider,body,signal:opt.signal});return reply(provider,calls.filter(c=>c.provider===provider).length,opt.signal);
 }
 if(url.includes('/auth/v1/user'))return j({id:'qa-user'});
 if(url.includes('/conversation_events')){saved.push(body);return j([]);}
 if(url.includes('/user_limits')){if(opt.method==='PATCH'){quotaWrites++;return j([{}]);}return j([{current_usage:0,daily_limit:20,last_reset_date:new Date().toISOString().slice(0,10)}]);}
 if(url.includes('mock.invalid'))return j([]);
 throw Error('Unexpected '+url);
};
const prefix='Bilkul, example yeh hai:\n```js\n  const x = ';
reset((p,n)=>p==='radox'?j({},503):n===1?sse(event(p,prefix,'MAX_TOKENS')):sse(event(p,prefix+'42;\n```\nShukriya!','STOP')));
let out=await events(await handler.fetch(request()));
assert.equal(answer(out),prefix+'42;\n```\nShukriya!');assert.equal(quota,2);assert.equal(out.at(-1).type,'done');assert(!out.at(-1).incomplete);assert(out.some(x=>x.stage==='continuing'));assert.equal(calls.filter(c=>c.provider==='gemini').length,2);
const resumed=calls.at(-1).body.contents;assert.deepEqual(resumed.slice(0,history.length),history);assert.equal(resumed.at(-2).parts[0].text,prefix);assert.match(resumed.at(-1).parts[0].text,/Continue the preceding assistant answer/);
reset((p,n)=>n===1?sse(event(p,'Hello, repeated boundary goes here.','length')):sse(event(p,'repeated boundary goes here. More text.','stop')));
out=await events(await handler.fetch(request('fast')));assert.equal(answer(out),'Hello, repeated boundary goes here. More text.');assert.equal(calls.length,2);assert.equal(quota,2);assert.equal(calls[1].body.messages.at(-2).content,'Hello, repeated boundary goes here.');
reset((p,n)=>p==='radox'?j({},503):n===1?sse(event(p,'A sentence without terminal marker.')):sse(event(p,' Another sentence.','STOP')));
out=await events(await handler.fetch(request()));assert.equal(answer(out),'A sentence without terminal marker. Another sentence.');
reset((p,n)=>p==='radox'?j({},503):n===1?new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(event(p,'Part one with enough characters.'))+'\n\n'));setTimeout(()=>c.error(Error('socket closed')),5);}})):sse(event(p,' And part two.','STOP')));
out=await events(await handler.fetch(request()));assert.equal(answer(out),'Part one with enough characters. And part two.');
for(const reason of ['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','OTHER']){
 reset((p,n)=>p==='radox'?j({},503):sse(event(p,'Already visible safe text.'),event(p,'blocked content',reason)));
 out=await events(await handler.fetch(request()));assert.equal(calls.filter(c=>c.provider==='gemini').length,1,reason);assert.ok(out.at(-1).incomplete);assert(!answer(out).includes('blocked content'));assert(!out.some(x=>x.stage==='continuing'));
}
reset((p,n)=>p==='radox'?j({},503):sse(event(p,n===1?'Initial incomplete text.':' Further partial text.', 'MAX_TOKENS')));
out=await events(await handler.fetch(request()));assert.equal(calls.filter(c=>c.provider==='gemini').length,3);assert(out.at(-1).incomplete);assert.match(answer(out),/automatic recovery could not finish/);assert(!answer(out).includes('Ask me to continue'));assert.equal(quota,2);
reset((p,n)=>sse(event(p,'Normal completed reply.','stop')));out=await events(await handler.fetch(request('fast')));assert.equal(calls.length,1);assert.equal(answer(out),'Normal completed reply.');assert(!out.some(x=>x.stage==='continuing'));
assert.equal(dedupeChatContinuation('A word word',' word again'),' word again');assert.equal(dedupeChatContinuation('  code\n    ','  next'),'  next');assert.equal(dedupeChatContinuation('😀 Unicode boundary is exact.','Unicode boundary is exact. Next'),' Next');
// An authenticated original request increments its quota once and saves one combined answer.
reset((p,n)=>p==='radox'?j({},503):n===1?sse(event(p,'Start <thought>QA_HIDDEN_7319_SENTINEL</thought>visible.','MAX_TOKENS')):sse(event(p,' End.','STOP')));
out=await events(await handler.fetch(new Request('https://mock.invalid/api/chat',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:JSON.stringify({mode:'core',conversationId:'qa',contents:history})})));
assert.equal(answer(out),'Start visible. End.');assert.equal(quotaWrites,1);assert.deepEqual(saved.map(x=>x.role),['user','assistant']);assert.equal(saved[1].content,answer(out));assert(!JSON.stringify(calls.at(-1).body).includes('QA_HIDDEN_7319_SENTINEL'));
// Preserve UTF-8 split between SSE network chunks.
reset((p,n)=>{const bytes=new TextEncoder().encode('data: '+JSON.stringify(event(p,'Urdu: ٹھیک 😀', 'stop'))+'\n\n');return new Response(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close();}}));});
out=await events(await handler.fetch(request('fast')));assert.equal(answer(out),'Urdu: ٹھیک 😀');assert.equal(calls.length,1);
// Client cancellation must stop before a second model call.
reset((p,n,signal)=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(event(p,'Partial uncompleted text.'))+'\n\n'));}})));
const ctrl=new AbortController();const response=await handler.fetch(request('fast',ctrl.signal));const reader=response.body.getReader();for(let i=0;i<12;i++){const read=await reader.read();if(new TextDecoder().decode(read.value).includes('Partial'))break;}
ctrl.abort();await reader.cancel();await new Promise(r=>setTimeout(r,25));assert.equal(calls.length,1);assert(calls[0].signal.aborted);
console.log('Chat automatic continuation PASS: Gemini and Radox, same response, original history, exact overlaps, EOF/read failure, policy handling, bounded exhaustion, one quota, cancellation.');

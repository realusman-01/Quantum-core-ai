import assert from 'node:assert/strict';
import handler from '../api/chat.js';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',RADOX_API_KEY:'mock',GEMINI_API_KEY:'mock',TAVILY_API_KEY:'mock'});
const json=(v,status=200)=>Response.json(v,{status});
const req=text=>new Request('https://mock.invalid/api/chat',{method:'POST',body:JSON.stringify({guestId:'guest_PROGRESS_12345678',mode:'fast',contents:[{role:'user',parts:[{text}]}]})});
const sse=(...data)=>new Response(data.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n',{status:200,headers:{'Content-Type':'text/event-stream'}});
const ev=raw=>raw.split(/\n\n/).filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6)));
let providerGate,releaseProvider,searchGate,releaseSearch,calls=[],failedFirst=false;
function reset(){providerGate=new Promise(r=>releaseProvider=r);searchGate=new Promise(r=>releaseSearch=r);calls=[];failedFirst=false;}
globalThis.fetch=async(url,opt={})=>{
 calls.push(url);
 if(url.includes('consume_guest_message'))return json(1);
 if(url.includes('api.tavily.com'))return searchGate;
 if(url.includes('duckduckgo')||url.includes('wikipedia')||url.includes('wikidata'))return json({});
 if(url.includes('news.google'))return new Response('',{status:200});
 if(url.includes('radoxai')){
  const body=JSON.parse(opt.body);
  if(body.stream===false)return json({choices:[{message:{content:'NO'}}]});
  if(failedFirst){failedFirst=false;return json({},503);}
  return providerGate;
 }
 throw Error('Unexpected call '+url);
};
async function next(reader){const r=await Promise.race([reader.read(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Missing server progress event')),2000))]);assert(!r.done);return ev(new TextDecoder().decode(r.value));}
async function drain(reader){let all='';for(;;){const r=await reader.read();if(r.done)break;all+=new TextDecoder().decode(r.value);}return ev(all);}
reset();let response=await handler.fetch(req('Hello, how are you?'));let reader=response.body.getReader();let upfront=[];
for(let n=0;n<5&&!upfront.some(e=>e.stage==='provider_wait');n++)upfront.push(...await next(reader));
assert(upfront.some(e=>e.stage==='context'));assert(upfront.some(e=>e.stage==='provider_wait'));assert(upfront.every(e=>e.stage!=='receiving'&&e.type!=='chunk'));
releaseProvider(sse({choices:[{delta:{content:'Actual response.'},finish_reason:'stop'}]}));
let out=await drain(reader);assert.deepEqual(out.filter(x=>x.type==='status').map(e=>e.stage),['receiving','finishing']);assert(out.filter(x=>x.type==='chunk').map(x=>x.text).join('').includes('Actual response'));assert.equal(out.at(-1).type,'done');
reset();failedFirst=true;response=await handler.fetch(req('Hello there'));reader=response.body.getReader();upfront=[];
for(let n=0;n<6&&!upfront.some(e=>e.stage==='provider_fallback');n++)upfront.push(...await next(reader));
assert(upfront.some(e=>e.stage==='provider_wait')&&upfront.some(e=>e.stage==='provider_fallback'));assert(!upfront.some(e=>e.stage==='receiving'));
releaseProvider(sse({choices:[{delta:{content:'Fallback result.'},finish_reason:'stop'}]}));out=await drain(reader);assert.equal(out.at(-1).type,'done');
reset();response=await handler.fetch(req('Latest AI news today'));reader=response.body.getReader();upfront=[];
for(let n=0;n<5&&!upfront.some(e=>e.stage==='searching');n++)upfront.push(...await next(reader));
assert(upfront.some(e=>e.stage==='searching')&&!upfront.some(e=>e.stage==='sources_ready'||e.stage==='provider_wait'));
releaseSearch(json({results:[{title:'Synthetic source',url:'https://example.org/source',content:'Synthetic public information'}]}));
let afterSearch=[];
for(let n=0;n<5&&!afterSearch.some(e=>e.stage==='provider_wait');n++)afterSearch.push(...await next(reader));
assert(afterSearch.some(e=>e.type==='sources'));assert(afterSearch.some(e=>e.stage==='sources_ready'));assert(!afterSearch.some(e=>e.stage==='receiving'));
releaseProvider(sse({choices:[{delta:{content:'Public result [1].'},finish_reason:'stop'}]}));out=await drain(reader);assert(out.some(e=>e.stage==='receiving'));assert.equal(out.at(-1).type,'done');
console.log('Real server progress PASS: provider and search waits gated by actual unresolved promises; sources and response only after data; fallback follows failure.');

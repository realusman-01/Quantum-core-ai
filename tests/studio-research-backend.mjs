import {findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError} from '../lib/youtube-video.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {parse as parseJavaScript} from 'acorn';
const chat=(await readFile(new URL('../api/chat.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/export const config/,'const config').replace('export default {','const handler = {');
const security=(await readFile(new URL('../lib/endpoint-security.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/export /g,'');
const env={SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',TAVILY_API_KEY:'mock',GEMINI_API_KEY:'mock',RADOX_API_KEY:'mock'};
const j=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
const req=body=>new Request('https://mock.invalid/api/chat',{method:'POST',headers:{'x-vercel-forwarded-for':'192.0.2.5'},body:JSON.stringify(body)});
const query='What are current audience needs for task management apps?';
const body={studioResearch:true,contents:[{role:'user',parts:[{text:query}]}],guestId:'guest_RESEARCH123456',mode:'fast'};
const events=async response=>(await response.text()).split(/\n\n/).filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
const candidate=(text,finishReason='STOP')=>({candidates:[{finishReason,content:{parts:[{thought:true,text:'HIDDEN_PRIVATE_THOUGHT'},{text}]}}]});
const sources=[
 {title:'Usability research',url:'https://example.org/report#section',content:'Users value fast task entry.'},
 {title:'Same result',url:'https://example.org/report#different',content:'Duplicate'},
 {title:'Unsafe',url:'javascript:alert(1)',content:'Do not include'},
 {title:'Credential URL',url:'https://user:pass@example.org/a',content:'Do not include'},
 {title:'Accessibility research',url:'https://example.org/a11y',content:'Users benefit from readable contrast.'},
 {title:'No excerpt',url:'https://example.org/empty'}
];
let calls=[];
function mocked(options={}){
 calls=[];
 const fetch=async (url,opt={})=>{
  calls.push({url,body:opt.body?JSON.parse(opt.body):null});
  if(url.includes('consume_guest_message'))return j(1);
  if(url.includes('api.tavily.com/search'))return options.searchError?j({},503):j({results:options.sources??sources});
  if(url.includes('gemini-3.6-flash')&&options.failPrimary)return j({},503);
  if(url.includes('generativelanguage'))return j(options.candidate??candidate('Fast entry matters [1]. Contrast is important [2].'));
  throw Error('Unexpected external call: '+url);
 };
 const sec=Function('fetch','process','createHmac','timingSafeEqual',security+'\nreturn {verifyPdfReference,consumeRateLimit,safeError,validGuestId};')(fetch,{env},createHmac,timingSafeEqual);
 return Function('fetch','process','get','verifyPdfReference','consumeRateLimit','safeError','validGuestId','parseJavaScript','findYouTubeVideos','analyzeYouTubeVideo','YouTubeVideoError',chat+'\nreturn handler;')(fetch,{env},()=>{throw Error('No Blob');},sec.verifyPdfReference,sec.consumeRateLimit,sec.safeError,sec.validGuestId,parseJavaScript,findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError);
}
let api=mocked({failPrimary:true});
let response=await api.fetch(req(body)),ev=await events(response);
assert.equal(response.status,200);assert.equal(ev.at(-1).type,'done');
assert.match(ev.find(e=>e.type==='chunk').text,/Fast entry matters/);
assert.equal(ev.find(e=>e.type==='sources').sources.length,2);
assert.deepEqual(ev.find(e=>e.type==='sources').sources.map(s=>s.url),['https://example.org/report','https://example.org/a11y']);
assert.deepEqual(ev.filter(e=>e.type==='status').map(e=>e.stage),['research_accepted','research_search','research_sources','research_analyze','research_attempt_failed','research_analyze','research_complete']);
assert.equal(calls.filter(c=>c.url.includes('consume_guest_message')).length,2);
assert.equal(calls.find(c=>c.url.includes('api.tavily.com')).body.query,query);
assert.equal(calls.filter(c=>c.url.includes('generativelanguage')).length,2);
assert(calls.every(c=>!/radox|conversation_events|memories|dream_jobs/.test(c.url)));
const gem=calls.find(c=>c.url.includes('generativelanguage')).body;
assert.equal(gem.generationConfig.maxOutputTokens,4096);assert.match(gem.systemInstruction.parts[0].text,/read-only/);
assert(!JSON.stringify(gem).includes('Do not include'));assert(!JSON.stringify(ev).includes('HIDDEN_PRIVATE_THOUGHT'));
for(const invalid of [
 {...body,studioAgent:true}, {...body,studioTask:'private project context'},
 {...body,systemInstruction:{parts:[{text:'private'}]}},
 {...body,pdfAttachment:{pathname:'private.pdf'}},
 {...body,contents:[...body.contents,...body.contents]},
 {...body,contents:[{role:'user',parts:[{text:'my email is private@example.org'}]}]},
 {...body,contents:[{role:'user',parts:[{text:'const key = "abc"'}]}]},
 {...body,contents:[{role:'user',parts:[{text:'x'.repeat(501)}]}]}
]){
 api=mocked();response=await api.fetch(req(invalid));assert.equal(response.status,400);assert.equal(calls.length,0);
}
for(const opts of [{sources:[]},{searchError:true}]){
 api=mocked(opts);ev=await events(await api.fetch(req(body)));
 assert.equal(ev.at(-1).type,'done');assert.match(ev.find(e=>e.type==='chunk').text,/could not find usable current sources/);
 assert.equal(calls.filter(c=>c.url.includes('generativelanguage')).length,0);
}
for(const text of ['Fake citation [99].','Missing citations']){
 api=mocked({candidate:candidate(text)});ev=await events(await api.fetch(req(body)));
 assert.equal(ev.at(-1).type,'error');assert(!ev.some(e=>e.type==='chunk'||e.type==='done'));
 assert.equal(calls.filter(c=>c.url.includes('generativelanguage')).length,2);
}
console.log('Studio Research backend PASS: query-only, privacy rejection before quota, Tavily sources, Gemini-only fallback, no memory, no invented citations or answer without sources.');

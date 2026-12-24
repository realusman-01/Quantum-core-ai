import '../vendor/studio-intent.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parse as parseJavaScript} from 'acorn';
const classify=globalThis.QuantumStudioIntent.classify;
for(const [q,want] of [
 ['Kya haal ha','greeting'],['kaise ho tum','greeting'],['Hello','greeting'],['aherewfjweyjawgb saeghzwgh','clarify'],['.','clarify'],['--','clarify'],['#;+#','clarify'],['!!','clarify'],
 ['ye code kaise kaam karta hai?','ask'],['How do I add login?','ask'],['Can you explain this code?','ask'],['What is 2+2?','ask'],['Write a poem','ask'],
 ['Login system add karo','implement'],['Can you add login?','implement'],['Kya haal hai, login add kar do','implement'],['लॉगिन सिस्टम जोड़ दो','implement'],['Build a responsive dashboard','implement'],
 ['Make it','clarify'],['Please do not edit the files; explain this code.','ask'],
])assert.equal(classify(q).kind,want,q);
assert.equal(classify('What is 2+2?').includeCode,false);
assert.equal(classify('What exact text and colors appear in this image?').includeCode,false);
assert.equal(classify('What exact text appears in this code?').includeCode,true);
assert.equal(classify('How do I add login?').includeCode,false);
assert.equal(classify('ye code kaise kaam karta hai?').includeCode,true);
const src=(await readFile(new URL('../api/chat.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/export const config/,'const config').replace('export default {','const handler = {');
const body={studioAgent:true,studioTask:'Update the project heading',mode:'core',guestId:'guest_INTENTQA_123456789',contents:[{role:'user',parts:[{text:'PRIVATE_CODE_MARKER'}]}]};
const env={SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',GEMINI_API_KEY:'fake'};
let calls=[],quota=0,modelResult={summary:'Some unsafe implementation claim',operations:[{type:'write',path:'index.html',content:'<h1>Wrong edit</h1>'}]};
const j=(v,status=200)=>Response.json(v,{status});
const fetchMock=async(url,opt={})=>{
 calls.push({url,body:opt.body?JSON.parse(opt.body):null});
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('generativelanguage'))return j({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(modelResult)}]}}]});
 throw Error('Unexpected external request '+url);
};
const api=Function('fetch','process','consumeRateLimit','safeError','validGuestId','parseJavaScript',src+'\nreturn handler;')(fetchMock,{env},async()=>{quota++},()=>({status:503}),()=>true,parseJavaScript);
const send=async(q,extra={})=>{
 const response=await api.fetch(new Request('https://qa.invalid/api/chat',{method:'POST',headers:{'x-vercel-forwarded-for':'192.0.2.1'},body:JSON.stringify({...body,studioTask:q,...extra})}));
 const raw=await response.text();assert.equal(response.status,200,raw);
 const events=raw.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>JSON.parse(l.slice(5)));assert(events.some(e=>e.type==='done'),raw);
 return JSON.parse(events.filter(e=>e.type==='chunk').map(e=>e.text).join(''));
};
for(const q of ['Kya haal ha','kaise ho tum','aherewfjweyjawgb saeghzwgh','.','--','#;+#','!!']){
 calls=[];quota=0;const answer=await send(q);assert.deepEqual(answer.operations,[]);assert(answer.summary);assert.equal(calls.length,0);assert.equal(quota,0);
}
calls=[];const discarded=await send('ye code kaise kaam karta hai?');assert.deepEqual(discarded.operations,[]);assert.match(discarded.summary,/read-only/);assert(!discarded.summary.includes('unsafe implementation'));assert(calls.some(c=>c.url.includes('generativelanguage')&&c.body.contents[0].parts[0].text==='PRIVATE_CODE_MARKER'));
calls=[];modelResult={summary:'Four.',operations:[]};const general=await send('What is 2+2?');assert.equal(general.summary,'Four.');const passed=calls.find(c=>c.url.includes('generativelanguage'));assert.deepEqual(passed.body.contents,[{role:'user',parts:[{text:'What is 2+2?'}]}]);assert(!JSON.stringify(calls).includes('PRIVATE_CODE_MARKER'));
calls=[];const readOnlyEdit=await send('Can you add login?',{studioReadOnly:true});assert.deepEqual(readOnlyEdit.operations,[]);assert.equal(calls.length,0);
calls=[];modelResult={summary:'Implemented',operations:[{type:'write',path:'index.html',content:'<h1>OK</h1>'}]};const build=await send('Kya haal hai, login add kar do');assert.equal(build.operations.length,1);assert(calls.some(c=>c.url.includes('generativelanguage')));

const scopedTask='Add qa-theme.css and link it from index.html. Preserve the banner; do not modify app.js.';
assert.deepEqual(classify(scopedTask),{kind:'implement',includeCode:true,protectedPaths:['app.js']});
assert.equal(classify('Add a button; do not modify app.js or any files').kind,'ask');
assert.equal(classify('Add a button; do not modify app.js; no file changes.').kind,'ask');
assert.equal(classify('Add a button; do not modify app.js. Do not make any changes.').kind,'ask');
assert.deepEqual(classify('Login system add karo; app.js ko modify mat karo.'),{kind:'implement',includeCode:true,protectedPaths:['app.js']});
assert.notEqual(classify('Do not modify app.js.').kind,'implement');
assert(globalThis.QuantumStudioIntent.isProtectedPath('APP.js',['app.js']));
assert(globalThis.QuantumStudioIntent.isProtectedPath('./app.js',['app.js']));
calls=[];modelResult={summary:'Implemented',operations:[{type:'write',path:'qa-theme.css',content:'body{color:teal}'}]};
const scoped=await send(scopedTask);assert.equal(scoped.operations.length,1);
calls=[];modelResult={summary:'Unsafe patch',operations:[{type:'write',path:'qa-theme.css',content:'body{color:teal}'},{type:'delete',path:'app.js'}]};
const protectedPatch=await send(scopedTask);assert.deepEqual(protectedPatch.operations,[]);
assert.match(protectedPatch.summary,/file you asked to protect/);
assert.equal(calls.filter(c=>c.url.includes('generativelanguage')).length,1);
console.log('Scoped file protection allows Build and rejects entire forbidden patch PASS');
assert(!calls.some(c=>/conversation_events|memories|radox/i.test(c.url)));
console.log('Studio intent backend PASS: greeting/unclear zero provider/quota, language-aware explicit changes, read-only patch discarded, general answer no project context.');

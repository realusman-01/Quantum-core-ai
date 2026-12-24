import '../vendor/studio-intent.js';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parse as parseJavaScript} from 'acorn';
const src=(await readFile(new URL('../api/chat.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace(/export const config/,'const config').replace('export default {','const handler = {');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP7sAAAAASUVORK5CYII=';
const image={inlineData:{mimeType:'image/png',data:png}};
const body={studioAgent:true,studioTask:'Build a page using the attached screenshot.',studioBackupTest:'routeway',mode:'core',guestId:'guest_STUDIOIMAGE_123456789',contents:[{role:'user',parts:[{text:'project context'},image]}]};
const env={SUPABASE_URL:'https://mock.invalid',SUPABASE_SECRET_KEY:'mock',GEMINI_API_KEY:'fake-gemini',INFERAFT_API_KEY:'fake',OPENROUTER_API_KEY:'fake',ROUTEWAY_API_KEY:'fake',XKIRO_API_KEY:'fake',STUDIO_ENABLE_OPENROUTER_BACKUP:'true',INFERAFT_STUDIO_PILOT_EMAIL:'pilot@example.invalid'};
const j=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const req=(value,auth=false)=>new Request('https://qa.invalid/api/chat',{method:'POST',headers:{...(auth?{authorization:'Bearer mock'}:{}),'x-vercel-forwarded-for':'192.0.2.1'},body:JSON.stringify(value)});
let calls=[];
const candidate={candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({summary:'Implemented reference',operations:[{type:'write',path:'index.html',content:'<h1>New design</h1>'}]})}]}}]};
const mockFetch=async (url,opts={})=>{
 calls.push({url,body:opts.body?JSON.parse(opts.body):null});
 if(url.includes('/auth/v1/user'))return j({id:'pilot-test',email:'pilot@example.invalid',email_confirmed_at:'2026-01-01'});
 if(url.includes('blocked_users')||url.includes('user_limits'))return j([]);
 if(url.includes('consume_guest_message'))return j(1);
 if(url.includes('gemini-3.6'))return j({},503);
 if(url.includes('gemini-3.5'))return j(candidate);
 throw Error('Unexpected external request: '+url);
};
const api=Function('fetch','process','consumeRateLimit','safeError','validGuestId','parseJavaScript',src+'\nreturn {handler,validateStudioImage,studioImageDimensions};')(mockFetch,{env},async()=>{},()=>({status:503}),()=>true,parseJavaScript);
const validate=api.validateStudioImage;
const dimensions=api.studioImageDimensions;
assert.deepEqual(validate(body.contents),{hasImage:true});
assert.deepEqual(dimensions(Buffer.from(png,'base64'),'image/png'),[1,1]);
assert.deepEqual(dimensions(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK80/Tj//Z','base64'),'image/jpeg'),[3,2]);
assert.deepEqual(dimensions(Buffer.from('UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoDAAIAAUAmJaACdLoAA5gA/vNpl9ahGHM5v/voB/3oB/3oB/XwAA==','base64'),'image/webp'),[3,2]);
const largeDimensions=Buffer.from(png,'base64');largeDimensions.writeUInt32BE(10000,16);
for(const invalid of [
 [{role:'user',parts:[{text:'x'},{inlineData:{...image.inlineData,data:largeDimensions.toString('base64')}}]}],
 [{role:'user',parts:[{text:'x'},image,image]}],
 [{role:'model',parts:[{text:'x'},image]}],
 [{role:'user',parts:[{text:'x'},{inline_data:image.inlineData}]}],
 [{role:'user',parts:[{text:'x'},{inlineData:{...image.inlineData,mimeType:'image/svg+xml'}}]}],
 [{role:'user',parts:[{text:'x'},{inlineData:{...image.inlineData,mimeType:'image/jpeg'}}]}],
 [{role:'user',parts:[{text:'x'},{inlineData:{...image.inlineData,data:'%%invalid'}}]}],
 [{role:'user',parts:[{text:'x'},{inlineData:{...image.inlineData,data:'A'.repeat(3500000)}}]}],
]){
 calls=[];const response=await api.handler.fetch(req({...body,contents:invalid}));
 assert([400,413].includes(response.status));assert.equal(calls.length,0);
}
calls=[];let response=await api.handler.fetch(req(body,true));assert.equal(response.status,200);
const raw=await response.text();assert.match(raw,/"type":"done"/);
const providers=calls.filter(c=>c.url.includes('generativelanguage'));
assert.equal(providers.length,2);assert(providers.every(p=>JSON.stringify(p.body.contents)===JSON.stringify(body.contents)));
assert(calls.every(c=>!/(inferaft|openrouter|xkiro|routeway|radox|conversation_events|memories)/i.test(c.url)));
assert(!raw.includes(png));
calls=[];const askTask='What exact text and colors appear in this image?';
response=await api.handler.fetch(req({...body,studioReadOnly:true,studioTask:askTask,contents:[{role:'user',parts:[{text:'PRIVATE_SOURCE_MARKER'},image]}]},true));
assert.equal(response.status,200);
const askRaw=await response.text();
const askProviders=calls.filter(c=>c.url.includes('generativelanguage'));
assert.equal(askProviders.length,2);
for(const {body:request} of askProviders){
 assert.deepEqual(request.contents,[{role:'user',parts:[{text:askTask},image]}]);
 assert.match(request.systemInstruction.parts[0].text,/transcribe the visible text/);
 assert.match(request.generationConfig.responseJsonSchema.properties.summary.description,/complete helpful answer/);
 assert.equal(request.generationConfig.responseJsonSchema.properties.operations.maxItems,0);
}
assert(!askRaw.includes('PRIVATE_SOURCE_MARKER'));
assert.match(askRaw,/read-only request/);

console.log('Studio image backend PASS: PNG validation, malformed/oversized/unsupported rejection, verified-pilot Gemini-only fallback, unchanged image contents, no chat write.');

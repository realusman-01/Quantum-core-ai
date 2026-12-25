import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {endpointIdentity,consumeRateLimit,signPdfReference,verifyPdfReference,validGuestId} from '../lib/endpoint-security.js';
import title from '../api/title.js';
import image from '../api/image.js';
import tts from '../api/tts.js';
import testRadox from '../api/test-radox.js';
Object.assign(process.env,{SUPABASE_URL:'https://supabase.invalid',SUPABASE_SECRET_KEY:'test-only-key',GEMINI_API_KEY:'test-gemini',CLOUDFLARE_ACCOUNT_ID:'test',CLOUDFLARE_API_TOKEN:'test',AZURE_SPEECH_KEY:'test',AZURE_SPEECH_REGION:'eastus'});
let paid=0,rows=[],count=1,lastQuota='',dbDown=false,invalidAuth=false;
const request=(body={},headers={})=>({method:'POST',body,headers});
const response=()=>({code:200,headers:{},data:null,setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(v){this.data=v;return this;},send(v){this.data=v;return this;},end(v){this.data=v;return this;},set statusCode(c){this.code=c;},get statusCode(){return this.code;}});
globalThis.fetch=async(url,opts)=>{
 if(url.includes('/auth/v1/user')) return Response.json({id:'uid'}, {status:invalidAuth?401:200});
 if(url.includes('/blocked_users')) return Response.json(rows);
 if(url.includes('/rpc/consume_guest_message')){lastQuota=JSON.parse(opts.body).p_guest_id; return Response.json(count,{status:dbDown?500:200});}
 paid++;if(url.includes('generativelanguage'))return Response.json({candidates:[{content:{parts:[{text:'Sample title'}]}}]});
 if(url.includes('cloudflare'))return Response.json({result:{image:'iVBORw0KGgo='}});
 if(url.includes('speech.microsoft'))return new Response(new Uint8Array([1,2,3]),{status:200});
 throw Error('unexpected fetch');
};
const guest={kind:'guest',id:'guest-abcdefgh1234'}, user={kind:'user',id:'uid'};
const path='quantum-pdfs/test-file.pdf', t=Date.now(), ref=signPdfReference(path,guest,{now:t,ttl:10000});
assert(verifyPdfReference(ref,path,guest,{now:t}));assert(!verifyPdfReference(ref,path,user,{now:t}));assert(!verifyPdfReference(ref,path+'a',guest,{now:t}));assert(!verifyPdfReference(ref,path,guest,{now:t+11000}));assert(!verifyPdfReference(ref.slice(0,-1)+(ref.endsWith('0')?'1':'0'),path,guest,{now:t}));
assert(validGuestId(guest.id));assert(!validGuestId('x'));
assert.deepEqual(await endpointIdentity(request({}, {authorization:'Bearer abc'}),null),user);
rows=[{ban_type:'permanent'}];await assert.rejects(endpointIdentity(request({}, {authorization:'Bearer abc'}),null),e=>e.status===403);rows=[];
invalidAuth=true;await assert.rejects(endpointIdentity(request({}, {authorization:'Bearer abc'}),guest.id),e=>e.status===401);invalidAuth=false;
const a=request({}, {'x-vercel-forwarded-for':'192.0.2.1'});await consumeRateLimit(a,guest,'title',4);const key=lastQuota;
await consumeRateLimit(a,{kind:'guest',id:'different-guest-id'},'title',4);assert.equal(lastQuota,key);
await consumeRateLimit(request({}, {'x-vercel-forwarded-for':'192.0.2.2'}),guest,'title',4);assert.notEqual(lastQuota,key);
assert(!lastQuota.includes('192.0.2.2'));count=6;await assert.rejects(consumeRateLimit(a,guest,'title',4),e=>e.status===429);count=1;
dbDown=true;await assert.rejects(consumeRateLimit(a,guest,'title',4),e=>e.status===503);dbDown=false;
let res=response();await title(request({prompt:'Test'}),res);assert.equal(res.code,400);assert.equal(paid,0);
res=response();await title(request({prompt:'Test',guestId:guest.id},{'x-vercel-forwarded-for':'192.0.2.1'}),res);assert.equal(res.code,200);assert.equal(paid,1);
res=response();await image(request({prompt:'Test'}),res);assert.equal(res.code,401);assert.equal(paid,1);
res=response();await image(request({prompt:'Test'},{authorization:'Bearer abc'}),res);assert.equal(res.code,200);assert.equal(paid,2);
res=response();await tts(request({text:'test',language:'en'}),res);assert.equal(res.code,400);assert.equal(paid,2);
res=response();await tts(request({text:'test',language:'en',guestId:guest.id}),res);assert.equal(res.code,200);assert.equal(paid,3);
assert.equal((await testRadox.fetch()).status,404);
const mockPath=new URL('./upload.mock.mjs',import.meta.url);
try {
writeFileSync(mockPath,readFileSync(new URL('../api/upload.js',import.meta.url),'utf8').replace("import { put } from '@vercel/blob';","const put=globalThis.__mockPut;"));
let stored=0;globalThis.__mockPut=async(pathname,_bytes,options)=>{assert.equal(options.access,'private');assert.equal(options.addRandomSuffix,true);stored++;return {pathname}};
const {default:upload}=await import(mockPath);
function formReq(content,guestId){const form=new FormData();form.append('file',new Blob([content],{type:'application/pdf'}),'x.pdf');if(guestId)form.set('guestId',guestId);return new Request('https://app.invalid/api/upload',{method:'POST',body:form});}
assert.equal((await upload.fetch(formReq('not a PDF',guest.id))).status,415);
assert.equal((await upload.fetch(formReq('%PDF-1.7\n',null))).status,400);
assert.equal(stored,0);
process.env.VERCEL_ENV='preview';const ok=await upload.fetch(formReq('%PDF-1.7\n',guest.id));assert.equal(ok.status,200);const result=await ok.json();assert.equal(stored,1);assert(verifyPdfReference(result.reference,result.pathname,guest));assert(!result.pathname.includes('ret7v1-'));assert(!result.retentionDays);
process.env.VERCEL_ENV='production';const fresh=await upload.fetch(formReq('%PDF-1.7\n',guest.id));assert.equal(fresh.status,200);const freshResult=await fresh.json();assert.match(freshResult.pathname,/^quantum-pdfs\/ret7v1-\d{13}-x\.pdf$/);assert.equal(freshResult.retentionDays,7);assert(verifyPdfReference(freshResult.reference,freshResult.pathname,guest));assert(!verifyPdfReference(freshResult.reference,freshResult.pathname,user));assert.equal(stored,2);
console.log('PASS: endpoint auth, banned session, invalid bearer, durable quota key/rate failure, title/image/TTS protection, retired diagnostic, PDF validation and signed ownership.');
} finally { try { unlinkSync(mockPath); } catch {} }

// Homepage personalization is opt-in; the server receives only coarse topic
// enums and can return only six distinct reviewed catalog IDs.
let suggestionCalls=0,quotaCalls=[],mockIds=['python','api','code-review','webapp','study','summary'],suggestCount=1,globalCount=1,anonymous=false;
globalThis.fetch=async(url,opts)=>{
 if(url.includes('/auth/v1/user'))return Response.json({id:'verified-home-user',is_anonymous:anonymous});
 if(url.includes('/blocked_users'))return Response.json([]);
 if(url.includes('/rpc/consume_guest_message')){const bucket=JSON.parse(opts.body).p_guest_id;quotaCalls.push(bucket);return Response.json(bucket.includes('home-suggestions-global')?globalCount:suggestCount);}
 if(url.includes('generativelanguage')){suggestionCalls++;const b=JSON.parse(opts.body);assert.match(b.contents[0].parts[0].text,/categories: coding/);assert(!b.contents[0].parts[0].text.includes('private-user-message'));return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(mockIds)}]}}]});}
 throw Error('unexpected fetch');
};
async function recommend(body,headers={authorization:'Bearer test'}){const r=response();await title(request(body,headers),r);return r;}
const topicBody={action:'recommendations',topics:['coding']};
assert.equal((await recommend({...topicBody,prompt:'private-user-message'})).code,400);
assert.equal((await recommend({action:'recommendations',topics:['private-user-message']})).code,400);
assert.equal((await recommend(topicBody,{})).code,401);
anonymous=true;assert.equal((await recommend(topicBody)).code,401);anonymous=false;
assert.equal(suggestionCalls,0);
const recommendation=await recommend(topicBody);assert.equal(recommendation.code,200);assert.deepEqual(recommendation.data.ids,mockIds);assert.equal(suggestionCalls,1);assert.equal(quotaCalls.length,2);
suggestCount=2;assert.equal((await recommend(topicBody)).code,429);assert.equal(suggestionCalls,1);suggestCount=1;
globalCount=21;assert.equal((await recommend(topicBody)).code,429);assert.equal(suggestionCalls,1);globalCount=1;
mockIds=['python','api','code-review','webapp','study','bad-ID'];assert.equal((await recommend(topicBody)).code,502);
mockIds=['python','python','code-review','webapp','study','summary'];assert.equal((await recommend(topicBody)).code,502);
mockIds=['email','rewrite','story','translate','study','summary'];assert.equal((await recommend(topicBody)).code,502);
console.log('PASS: homepage enum-only input and verified-account gate, per-account and global quota, safe AI ID validation and malformed/irrelevant rejection.');

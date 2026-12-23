import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {presignUrl} from '@vercel/blob';
import {createVideoAttachment,verifyVideoAttachment,readBoundedVideo,analyzeVideoFile,MAX_VIDEO_BYTES,VideoAttachmentError} from '../lib/video-attachment.js';
process.env.SUPABASE_SECRET_KEY='mock-test-key';
const bytes=Buffer.from('00000010667479706d70343200000000','hex'),meta=createVideoAttachment('video/mp4',bytes.length,'owner');
assert(verifyVideoAttachment(meta,'owner'));assert(!verifyVideoAttachment(meta,'other'));assert(!verifyVideoAttachment({...meta,pathname:meta.pathname.replace('temp','other')},'owner'));assert(!verifyVideoAttachment({...meta,size:25},'owner'));assert(!verifyVideoAttachment(meta,'owner',Date.now()+3601000));
assert.throws(()=>createVideoAttachment('video/mp4',MAX_VIDEO_BYTES+1,'owner'));
assert.deepEqual(await readBoundedVideo(new Response(bytes).body,bytes.length,'video/mp4'),bytes);
await assert.rejects(()=>readBoundedVideo(new Response(Buffer.alloc(bytes.length)).body,bytes.length,'video/mp4'));
await assert.rejects(()=>readBoundedVideo(new Response(Buffer.concat([bytes,bytes])).body,bytes.length,'video/mp4'));
const src=(await readFile(new URL('../api/video-upload.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace('export const config','const config').replace('export default {','const handler = {');
let grant,options,quotaCalls=[];
let auth=true;
const endpoint=Function('issueSignedToken','presignUrl','endpointIdentity','consumeRateLimit','safeError','createVideoAttachment','MAX_VIDEO_BYTES','VideoAttachmentError',src+'\nreturn handler;')(
 async opt=>{grant=opt;const validUntil=opt.validUntil;return {delegationToken:Buffer.from(JSON.stringify({...opt,storeId:'mock'})).toString('base64url')+'.mock-signature',clientSigningToken:'test-key',validUntil};},
 async(token,opt)=>{options=opt;return presignUrl(token,opt);},
 async()=>{if(!auth)throw Object.assign(new Error('sign in'),{status:401});return {kind:'user',id:'owner'};},
 async(...args)=>quotaCalls.push(args),err=>({status:err.status||503,message:err.message}),createVideoAttachment,MAX_VIDEO_BYTES,VideoAttachmentError);
const request=(mime,size)=>new Request('https://mock.invalid/api/video-upload',{method:'POST',headers:{host:'mock.invalid',origin:'https://mock.invalid'},body:JSON.stringify({mime,size})});
let r=await endpoint.fetch(request('video/mp4',bytes.length));assert.equal(r.status,200);let result=await r.json();assert(verifyVideoAttachment(result,'owner'));assert.deepEqual(grant.operations,['put']);assert.equal(grant.pathname,result.pathname);assert.equal(grant.maximumSizeInBytes,bytes.length);assert.equal(options.ttlDays,1);assert.equal(options.allowOverwrite,false);assert.equal(options.addRandomSuffix,false);assert(grant.validUntil-Date.now()<=900000);assert.equal(quotaCalls.length,2);
const url=new URL(result.uploadUrl);assert.equal(url.origin,'https://vercel.com');assert.equal(url.pathname,'/api/blob/');assert.equal(url.searchParams.get('pathname'),result.pathname);assert.equal(url.searchParams.get('vercel-blob-ttl-days'),'1');
assert(!result.clientSigningToken&&!result.delegationToken);
auth=false;r=await endpoint.fetch(request('video/mp4',bytes.length));assert.equal(r.status,401);auth=true;r=await endpoint.fetch(request('video/mp4',MAX_VIDEO_BYTES+1));assert.equal(r.status,400);assert.equal(quotaCalls.length,2);
let calls=[];const response=(data,status=200)=>Response.json(data,{status});
const candidate=(modality)=>({usageMetadata:{promptTokensDetails:[{modality,tokenCount:100}]},candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'PRIVATE'},{text:'Actual video result'}]}}]});
const analysis=await analyzeVideoFile({bytes,mime:'video/mp4',question:'Summarize',apiKey:'fake',fetchImpl:async(url,opt)=>{calls.push({url,opt});return calls.length===1?response({},503):response(candidate('VIDEO'));}});
assert.equal(analysis.model,'gemini-3.5-flash-lite');assert.equal(analysis.answer,'Actual video result');assert.equal(calls.length,2);
for(const c of calls){const body=JSON.parse(c.opt.body);assert.equal(body.contents[0].parts[0].inlineData.data,bytes.toString('base64'));assert.equal(body.contents[0].parts[0].inlineData.mimeType,'video/mp4');}
calls=[];await assert.rejects(()=>analyzeVideoFile({bytes,mime:'video/mp4',question:'Summarize',apiKey:'fake',fetchImpl:async(url)=>{calls.push(url);return response(candidate('TEXT'));}}),VideoAttachmentError);assert.equal(calls.length,2);
console.log('Video backend PASS: real SDK offline presigning, TTL/scope/size, owner-bound refs, stream signature, fallback/video tokens, no external network.');
import {createHash} from 'node:crypto';
import {parse as parseJavaScript} from 'acorn';
import {verifyPdfReference,consumeRateLimit,safeError,validGuestId} from '../lib/endpoint-security.js';
import {findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError} from '../lib/youtube-video.js';
Object.assign(process.env,{SUPABASE_URL:'https://mock.invalid',GEMINI_API_KEY:'mock'});
const chatSrc=(await readFile(new URL('../api/chat.js',import.meta.url),'utf8')).replace(/^import[^\n]*\n/gm,'').replace('export const config','const config').replace('export default {','const handler = {');
let owner='owner',reads=[],deletes=[],provider=0,quota=new Map(),missing=false;
globalThis.fetch=async(url,opt={})=>{
 if(url.includes('/auth/v1/user'))return response({id:owner});
 if(url.includes('blocked_users')||url.includes('user_limits'))return response([]);
 if(url.includes('consume_guest_message')){const key=JSON.parse(opt.body).p_guest_id,n=(quota.get(key)||0)+1;quota.set(key,n);return response(n);}
 if(url.includes('conversation_events')||url.includes('enqueue_dream_job'))return response([]);
 if(url.includes('generativelanguage')){provider++;return response(candidate('VIDEO'));}
 throw Error('unexpected');
};
const handler=Function('get','del','createHash','parseJavaScript','verifyPdfReference','consumeRateLimit','safeError','validGuestId','findYouTubeVideos','analyzeYouTubeVideo','YouTubeVideoError','verifyVideoAttachment','readBoundedVideo','analyzeVideoFile','VideoAttachmentError',chatSrc+'\nreturn handler;')(
 async(path,opt)=>{reads.push([path,opt.access]);return missing?null:{statusCode:200,stream:new Response(bytes).body,blob:{size:bytes.length,contentType:'video/mp4'}};},async path=>deletes.push(path),createHash,parseJavaScript,verifyPdfReference,consumeRateLimit,safeError,validGuestId,findYouTubeVideos,analyzeYouTubeVideo,YouTubeVideoError,verifyVideoAttachment,readBoundedVideo,analyzeVideoFile,VideoAttachmentError);
const chatReq=(attachment=meta,auth=true)=>new Request('https://mock.invalid/api/chat',{method:'POST',headers:auth?{authorization:'Bearer mock'}:{},body:JSON.stringify({contents:[{role:'user',parts:[{text:'Analyze this video'}]}],videoAttachment:attachment,guestId:'guest_TEST_123456789',conversationId:'qa'})});
for(const part of [{inlineData:{mimeType:'video/mp4',data:'abc'}},{inline_data:{mime_type:'video/mp4',data:'abc'}}]){
 const direct=new Request('https://mock.invalid/api/chat',{method:'POST',body:JSON.stringify({contents:[{role:'user',parts:[{text:'Analyze'},part]}],guestId:'guest_TEST_123456789'})});
 assert.equal((await handler.fetch(direct)).status,400);
}
r=await handler.fetch(chatReq(meta,false));assert.equal(r.status,401);owner='other';r=await handler.fetch(chatReq());assert.equal(r.status,400);owner='owner';r=await handler.fetch(chatReq({...meta,pathname:meta.pathname.replace('temp','other')}));assert.equal(r.status,400);assert.equal(reads.length,0);assert.equal(deletes.length,0);assert.equal(provider,0);
r=await handler.fetch(chatReq());let output=await r.text();assert.match(output,/Actual video result/);assert.match(output,/"type":"done"/);assert.deepEqual(reads,[[meta.pathname,'private']]);assert.deepEqual(deletes,[meta.pathname]);assert.equal(provider,1);
r=await handler.fetch(chatReq());assert.equal(r.status,429);assert.equal(reads.length,1);assert.equal(deletes.length,1);
quota.clear();missing=true;const newMeta=createVideoAttachment('video/mp4',bytes.length,'owner');r=await handler.fetch(chatReq(newMeta));output=await r.text();assert.match(output,/"type":"error"/);assert(!output.includes('"type":"done"'));assert.equal(provider,1);assert.equal(deletes.at(-1),newMeta.pathname);
console.log('Chat video integration PASS: no unauthorized read/delete, authorized exact path, once-only replay, missing Blob no model call, cleanup exact path.');

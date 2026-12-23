import {issueSignedToken,presignUrl} from '@vercel/blob';
import {endpointIdentity,consumeRateLimit,safeError} from '../lib/endpoint-security.js';
import {createVideoAttachment,MAX_VIDEO_BYTES,VideoAttachmentError} from '../lib/video-attachment.js';
export const config={runtime:'nodejs'};
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export default {async fetch(req){
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
  const origin=req.headers.get('origin'),host=req.headers.get('host');
  if(origin&&host&&new URL(origin).host!==host)return json({error:'Upload origin is not allowed.'},403);
  if(Number(req.headers.get('content-length')||0)>4096)return json({error:'Invalid upload request.'},413);
  const raw=await req.text();if(raw.length>4096)return json({error:'Invalid upload request.'},413);
  let body;try{body=JSON.parse(raw);}catch{return json({error:'Invalid upload request.'},400);}
  const identity=await endpointIdentity(req,null,{guestAllowed:false});
  const meta=createVideoAttachment(body?.mime,body?.size,identity.id);
  // Temporary videos are separately rate limited and expire even if a user never sends the chat.
  await consumeRateLimit(req,identity,'video_upload',3);
  await consumeRateLimit(req,{kind:'user',id:'quantum-video-upload-global-v1'},'video_upload_global',8);
  const validUntil=Date.now()+15*60*1000;
  const constraints={allowedContentTypes:[meta.mime],maximumSizeInBytes:Math.min(meta.size,MAX_VIDEO_BYTES),validUntil};
  const token=await issueSignedToken({pathname:meta.pathname,operations:['put'],...constraints});
  const {presignedUrl}=await presignUrl(token,{pathname:meta.pathname,operation:'put',access:'private',...constraints,allowOverwrite:false,addRandomSuffix:false,ttlDays:1});
  return json({...meta,uploadUrl:presignedUrl,uploadExpiresAt:validUntil});
 }catch(error){
  const safe=error instanceof VideoAttachmentError?{status:error.status,message:error.message}:safeError(error);
  console.warn('[Video upload] request rejected',{status:safe.status});
  return json({error:safe.message},safe.status);
 }
}};

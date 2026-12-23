// Temporary, fixed-input provider smoke test. Never merge this file into main.
import { consumeRateLimit, safeError } from '../lib/endpoint-security.js';
export const config={runtime:'nodejs',maxDuration:120};
const branch='qa/youtube-video-smoke-20261224';
const expires=Date.parse('2026-12-23T20:10:00Z');
const publicVideo='https://www.youtube.com/watch?v=ytjgy30Cono';
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export default {async fetch(req){
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!==branch||Date.now()>expires)return reply({error:'Not found'},404);
  if(req.method!=='GET')return reply({error:'Method not allowed'},405);
  const key=process.env.GEMINI_API_KEY;if(!key)return reply({error:'Provider not configured'},503);
  const mode=new URL(req.url).searchParams.get('mode')||'core';
  if(!['core','lite'].includes(mode))return reply({error:'Invalid fixed test mode'},400);
  const model=mode==='core'?'gemini-3.6-flash':'gemini-3.5-flash-lite';
  // Dedicated global one-use quota per fixed model; no user content, arbitrary URLs, or credentials accepted.
  try{await consumeRateLimit(req,{kind:'user',id:'qc-youtube-fixed-smoke-20261224'},'youtube_smoke_'+mode,1);}catch(e){const f=safeError(e);return reply({error:f.message},f.status);}
  const started=Date.now();
  try{
    const result=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},signal:AbortSignal.timeout(95000),
      body:JSON.stringify({contents:[{role:'user',parts:[{fileData:{fileUri:publicVideo}},{text:'Analyze this actual video, not its title or description. Give the main point, two visually observable details with timestamps including one in the second half, and two distinct spoken points with their timestamps. Distinguish what you see and hear. If you cannot access audio or visual frames, state the limitation; do not guess.'}]}],generationConfig:{temperature:0.1,maxOutputTokens:2048}})
    });
    if(!result.ok){console.info('[YouTube smoke] provider rejected',{model,status:result.status});return reply({model,providerStatus:result.status,error:'Video input was not accepted',elapsedMs:Date.now()-started},502);}
    const data=await result.json();
    const candidate=data?.candidates?.[0],usage=data?.usageMetadata||{};
    const text=(candidate?.content?.parts||[]).filter(p=>typeof p.text==='string'&&!p.thought).map(p=>p.text).join('\n').trim();
    const modalities=(Array.isArray(usage.promptTokensDetails)?usage.promptTokensDetails:[]).map(v=>({modality:String(v.modality||''),tokenCount:Number(v.tokenCount)||0}));
    console.info('[YouTube smoke] result',{model,finishReason:candidate?.finishReason,modalities,elapsedMs:Date.now()-started});
    if(candidate?.finishReason!=='STOP'||!text)return reply({model,modalities,finishReason:candidate?.finishReason||null,error:'Incomplete video analysis'},502);
    return reply({model,video:publicVideo,analysis:text,modalities,promptTokens:usage.promptTokenCount||null,elapsedMs:Date.now()-started});
  }catch(e){console.info('[YouTube smoke] request failed',{model,timeout:e?.name==='TimeoutError'});return reply({model,error:'Video analysis could not complete in the test window'},502);}
}};

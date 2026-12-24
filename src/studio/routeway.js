function studioRoutewayMessages(requestContents,instruction) {
  return [{role:'system',content:instruction+'\nReturn exactly one JSON object with summary and operations; each write must contain complete file content. No Markdown fences.'},
    ...requestContents.map(m=>({role:m.role==='model'?'assistant':'user',content:m.parts.map(p=>p.text||'').join('\n')}))];
}
async function studioRoutewayCatalog(requestContents,instruction,requestedMax,signal) {
  const response=await fetch('https://api.routeway.ai/v1/models',{method:'GET',redirect:'error',signal,headers:{Authorization:'Bearer '+process.env.ROUTEWAY_API_KEY}});
  if(!response.ok)throw new StudioFailure('provider_http',{status:response.status,reason:'key_preflight_rejected'});
  const catalog=await response.json();
  const zero=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))&&Number(value)===0;
  const rateZero=rate=>rate?.unit==='1M tokens'&&zero(rate.price_per_million_t);
  // Conservative upper estimate; never truncate project context. Skip if
  // the selected model cannot fit a useful complete patch and original files.
  const promptUpperBound=Buffer.byteLength(JSON.stringify(studioRoutewayMessages(requestContents,instruction)),'utf8')+1024;
  const candidates=Array.isArray(catalog?.data)?catalog.data:[];
  for(const model of ROUTEWAY_STUDIO_MODELS){
    const m=candidates.find(m=>m.id===model&&m.available===true&&m.endpoints?.includes('/v1/chat/completions')&&
      Array.isArray(m.supported_parameters)&&['response_format','max_completion_tokens','temperature'].every(p=>m.supported_parameters.includes(p))&&
      Number.isSafeInteger(m.context_length)&&rateZero(m.pricing?.input)&&rateZero(m.pricing?.output)&&
      (!m.pricing.caching||Object.values(m.pricing.caching).every(rate=>rateZero(rate))));
    if(!m)continue;
    const maxTokens=Math.min(requestedMax,12288,Math.min(m.context_length,60000)-promptUpperBound);
    if(maxTokens>=4096)return {model,maxTokens};
  }
  throw new StudioFailure('provider_unavailable');
}
async function callStudioRouteway(model,requestContents,instruction,maxTokens,signal){
  if(!studioRoutewayModel(model))throw new StudioFailure('provider_unconfigured');
  const response=await fetch('https://api.routeway.ai/v1/chat/completions',{
    method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.ROUTEWAY_API_KEY},
    body:JSON.stringify({model,messages:studioRoutewayMessages(requestContents,instruction),max_completion_tokens:maxTokens,temperature:0.15,response_format:{type:'json_object'},stream:false})
  });
  if(response.status===403)throw new StudioFailure('provider_policy',{status:403});
  if(!response.ok)throw new StudioFailure('provider_http',{status:response.status});
  let data;try{data=await response.json();}catch{throw new StudioFailure(signal.aborted?'timeout':'provider_envelope');}
  if(data?.error)throw new StudioFailure(Number(data.error.code)===403?'provider_policy':'provider_envelope');
  if(data?.model!==model)throw new StudioFailure('provider_model_mismatch');
  if(data?.usage?.cost!=null&&(!Number.isFinite(Number(data.usage.cost))||Number(data.usage.cost)!==0))throw new StudioFailure('provider_cost_mismatch');
  const result=studioInferaftPayload(data);
  console.info('[Studio Agent] Routeway response validated',{model});
  return result;
}

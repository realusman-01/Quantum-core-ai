async function studioOpenRouterAllowance(parentSignal) {
  const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),5000);
  try{
    const response=await fetch('https://openrouter.ai/api/v1/key',{method:'GET',redirect:'error',signal:parentSignal?AbortSignal.any([abort.signal,parentSignal]):abort.signal,headers:{Authorization:'Bearer '+process.env.OPENROUTER_API_KEY}});
    if(!response.ok){
      console.warn('[Studio Agent] OpenRouter quota metadata unavailable',{status:response.status});
      if([401,402,403,429].includes(response.status))throw new StudioFailure('provider_http',{status:response.status,reason:'key_preflight_rejected'});
      return;
    }
    const data=await response.json(), count=data?.data?.free_model_daily_requests;
    if(!count||!Number.isInteger(count.limit)||count.limit<1||!Number.isInteger(count.remaining)||count.remaining<0||count.remaining>count.limit)return;
    console.info('[Studio Agent] OpenRouter daily quota',{limit:count.limit,remaining:count.remaining});
    if(count.remaining===0)throw new StudioFailure('provider_http',{status:429,reason:'account_daily_limit'});
  }catch(error){if(error instanceof StudioFailure)throw error;console.warn('[Studio Agent] OpenRouter quota metadata unavailable');}
  finally{clearTimeout(timer);}
}
// Discover exact currently eligible endpoints without sending project context.
// The ZDR list can also contain Safety Retention endpoints, so explicitly
// require safety_retention:false and pin the verified endpoint tag.
async function studioOpenRouterRoutes(maxTokens,parentSignal) {
  const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),5000);
  try {
    const response=await fetch('https://openrouter.ai/api/v1/endpoints/zdr',{method:'GET',redirect:'error',signal:parentSignal?AbortSignal.any([abort.signal,parentSignal]):abort.signal});
    if(!response.ok) throw new StudioFailure('provider_http',{status:response.status,reason:'no_endpoint'});
    const data=await response.json();
    if(!Array.isArray(data?.data)) throw new StudioFailure('provider_http',{status:503,reason:'no_endpoint'});
    const routes=new Map();
    const zero=value=> (typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))&&Number(value)===0;
    for(const endpoint of data.data){
      if(!studioOpenRouterModel(endpoint?.model_id)||endpoint.safety_retention!==false||endpoint.status!==0||
        typeof endpoint.tag!=='string'||!/^[-a-z0-9_.]+(?:\/[-a-z0-9_.]+)*$/.test(endpoint.tag)||
        !Array.isArray(endpoint.supported_parameters)||!['max_tokens','temperature','response_format'].every(parameter=>endpoint.supported_parameters.includes(parameter))||
        !Number.isFinite(endpoint.max_completion_tokens)||endpoint.max_completion_tokens<maxTokens||
        !Number.isFinite(endpoint.context_length)||endpoint.context_length<maxTokens||
        !zero(endpoint.pricing?.prompt)||!zero(endpoint.pricing?.completion)||
        !Object.entries(endpoint.pricing).every(([key,value])=>key==='discount'||zero(value)))continue;
      // Refuse an ambiguous prefix which might match a retained sibling.
      if(data.data.some(other=>other?.model_id===endpoint.model_id&&typeof other.tag==='string'&&(other.tag===endpoint.tag||other.tag.startsWith(endpoint.tag+'/'))&&other.safety_retention!==false)) continue;
      const tags=routes.get(endpoint.model_id)||[];
      if(!tags.includes(endpoint.tag)) tags.push(endpoint.tag);
      routes.set(endpoint.model_id,tags);
    }
    console.info('[Studio Agent] OpenRouter eligible routes',{models:OPENROUTER_STUDIO_MODELS.filter(model=>routes.has(model))});
    return routes;
  } catch(error){
    if(error instanceof StudioFailure)throw error;
    throw new StudioFailure(abort.signal.aborted?'timeout':'provider_http',{status:503,reason:'no_endpoint'});
  } finally {clearTimeout(timer);}
}
function openRouterFailureDetails(status,data,headers){
  const err=data?.error, metadata=err?.metadata||{}, message=typeof err?.message==='string'?err.message.slice(0,512):'';
  const source=metadata.limit_source;
  let reason='provider_http_unknown';
  if(status===429){
    if(/daily|per day/i.test(message))reason='account_daily_limit';
    else if(headers?.get('x-ratelimit-limit')!=null||typeof source==='string'&&source.startsWith('openrouter_'))reason='platform_rate_limit';
    else if(source==='upstream_provider_shared_pool')reason='upstream_provider_limit';
  }else if(status===404||status===503){
    if(/data policy|zero data retention|data collection/i.test(message))reason='no_eligible_data_policy';
    else if(/parameters|response format|structured output/i.test(message))reason='no_eligible_parameters';
    else if(/pricing|price|cost/i.test(message))reason='no_eligible_price';
    else if(/no endpoints/i.test(message))reason='no_endpoint';
  }
  const rawRetry=headers?.get('retry-after');
  const retry=rawRetry&&/^\d+$/.test(rawRetry)?Number(rawRetry):rawRetry?Math.ceil((Date.parse(rawRetry)-Date.now())/1000):Number(metadata.retry_after_seconds);
  const reset=Number(headers?.get('x-ratelimit-reset'));
  return {status,reason,retryAfterSeconds:retry,resetAt:reset};
}
async function callStudioOpenRouter(model, requestContents, instruction, maxTokens, signal, routes) {
  if (!studioOpenRouterModel(model)||!Array.isArray(routes)||routes.length===0) throw new StudioFailure('provider_unconfigured');
  const messages=[{role:'system',content:instruction+'\nReturn exactly one JSON object with summary and operations; each write must contain complete file content, never partial code or Markdown fences.'},
    ...requestContents.map(m=>({role:m.role==='model'?'assistant':'user',content:m.parts.map(p=>p.text||'').join('\n')}))];
  const response=await fetch('https://openrouter.ai/api/v1/chat/completions',{
    method:'POST',redirect:'error',signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.OPENROUTER_API_KEY},
    body:JSON.stringify({model,messages,max_tokens:maxTokens,temperature:0.15,response_format:{type:'json_object'},stream:false,
      provider:{max_price:{prompt:0,completion:0,request:0},data_collection:'deny',zdr:true,require_parameters:true,allow_fallbacks:false,only:routes}})
  });
  if(!response.ok) {
    let failure;try{failure=await response.json();}catch{}
    const details=openRouterFailureDetails(response.status,failure,response.headers);
    if(response.status===403)throw new StudioFailure('provider_policy',details);
    throw new StudioFailure('provider_http',details);
  }
  let data;
  try {data=await response.json();} catch {throw new StudioFailure(signal.aborted?'timeout':'provider_envelope');}
  if(!data) throw new StudioFailure('provider_envelope');
  if(data.error){
    const code=Number(data.error.code);
    if(code===403)throw new StudioFailure('provider_policy',{status:403});
    if([401,402,404,429,500,502,503,504].includes(code))throw new StudioFailure('provider_http',openRouterFailureDetails(code,data,response.headers));
    throw new StudioFailure('provider_envelope');
  }
  if(data.choices?.[0]?.finish_reason==='content_filter'||data.choices?.[0]?.message?.refusal)throw new StudioFailure('provider_policy');
  // Reject any unexpected model or unconfirmed/nonzero cost; the request itself enforces zero pricing.
  if(data.model!==model && data.model!==model.replace(/:free$/,'')) throw new StudioFailure('provider_model_mismatch');
  if(data.usage?.cost==null || !Number.isFinite(Number(data.usage.cost)) || Number(data.usage.cost)!==0) throw new StudioFailure('provider_cost_mismatch');
  const result=studioInferaftPayload(data);
  console.info('[Studio Agent] OpenRouter response validated',{model,costConfirmedZero:data.usage?.cost!=null&&Number(data.usage.cost)===0});
  return result;
}

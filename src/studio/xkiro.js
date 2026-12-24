function studioXKiroEligible(authUser) {
  // Personal development only; xKiro forbids providing raw API access to third parties.
  // Its diagnostics may retain failed request content for up to 12 hours.
  return Boolean(process.env.XKIRO_API_KEY && studioPilotEligible(authUser));
}
async function studioXKiroCatalog(signal) {
  const headers={Authorization:'Bearer '+process.env.XKIRO_API_KEY};
  const [usageResponse,catalogResponse]=await Promise.all([
    fetch('https://api.xkiro.com/v1/usage',{method:'GET',redirect:'error',signal,headers}),
    fetch('https://api.xkiro.com/v1/models',{method:'GET',redirect:'error',signal,headers})
  ]);
  for(const response of [usageResponse,catalogResponse]){
    if(!response.ok)throw new StudioFailure('provider_http',{status:response.status,reason:'key_preflight_rejected'});
  }
  const usage=await usageResponse.json(), catalog=await catalogResponse.json();
  const quota=usage?.free_tokens;
  if(!quota||!(quota.remaining===null||Number.isSafeInteger(quota.remaining)&&quota.remaining>0)||
      (quota.remaining_this_month!=null&&(!Number.isSafeInteger(quota.remaining_this_month)||quota.remaining_this_month<=0))){
    throw new StudioFailure('provider_http',{status:429,reason:'account_daily_limit'});
  }
  const safeCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
  console.info('[Studio Agent] xKiro free quota',{remaining:safeCount(quota.remaining),limit:safeCount(quota.limit_per_day),bonusRemaining:safeCount(quota.bonus_remaining)});
  const zero=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))&&Number(value)===0;
  const candidates=Array.isArray(catalog?.data)?catalog.data:[];
  const eligible=XKIRO_STUDIO_MODELS.filter(id=>candidates.some(m=>m.id===id&&m.modality==='chat'&&m.access_tier==='free'&&m.billing==='free'&&m.access?.available===true&&!m.maintenance_until&&
    m.pricing?.unit==='per_1m_tokens'&&zero(m.pricing.input)&&zero(m.pricing.output)&&
    (m.pricing.cache_read==null||zero(m.pricing.cache_read))&&(m.pricing.cache_write==null||zero(m.pricing.cache_write))));
  if(!eligible.length)throw new StudioFailure('provider_unavailable');
  return eligible;
}
async function callStudioXKiro(model,requestContents,instruction,maxTokens,signal){
  if(!studioXKiroModel(model))throw new StudioFailure('provider_unconfigured');
  const messages=[{role:'system',content:instruction+'\nReturn exactly one JSON object with summary and operations; each write must contain complete file content. No Markdown fences.'},
    ...requestContents.map(m=>({role:m.role==='model'?'assistant':'user',content:m.parts.map(p=>p.text||'').join('\n')}))];
  const response=await fetch('https://api.xkiro.com/v1/chat/completions',{
    method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.XKIRO_API_KEY},
    body:JSON.stringify({model,messages,max_tokens:maxTokens,temperature:0.15,response_format:{type:'json_object'},stream:false})
  });
  if(response.status===403)throw new StudioFailure('provider_policy',{status:403});
  if(!response.ok)throw new StudioFailure('provider_http',{status:response.status});
  let data;try{data=await response.json();}catch{throw new StudioFailure(signal.aborted?'timeout':'provider_envelope');}
  if(data?.error)throw new StudioFailure(Number(data.error.code)===403?'provider_policy':'provider_envelope');
  if(data?.model!==model)throw new StudioFailure('provider_model_mismatch');
  if(data?.usage?.cost!=null&&(!Number.isFinite(Number(data.usage.cost))||Number(data.usage.cost)!==0))throw new StudioFailure('provider_cost_mismatch');
  return studioInferaftPayload(data);
}

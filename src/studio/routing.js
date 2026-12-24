const INFERAFT_STUDIO_MODEL = 'deepseek-v4.1-flash';
const INFERAFT_FREE_PILOT_END = Date.parse('2027-03-30T00:00:00Z');
// Explicit, documented free coding models; never use the paid auto-router.
const OPENROUTER_STUDIO_MODELS = ['z-ai/glm-5.3:free','prime-intellect/intellect-4:free','particle-ai/particle-1:free'];
const studioOpenRouterModel = model => OPENROUTER_STUDIO_MODELS.includes(model);
// Only the explicitly free coding variants may be used, and only after
// an authenticated catalog check confirms both price and access.
const XKIRO_STUDIO_MODELS=['qwen/qwen3.8-max:free','qwen/qwen3-coder-plus:free'];
const studioXKiroModel=model=>XKIRO_STUDIO_MODELS.includes(model);
// Exact free Gemma variants, confirmed in Routeway's public live catalog.
const ROUTEWAY_STUDIO_MODELS=['gemma-4-26b-a4b-it-chimerax:free','gemma-4-26b-a4b-it-darksoul:free','gemma-4-26b-a4b-it-luminous:free','gemma-4-26b-a4b-it-moonlight:free','gemma-4-26b-a4b-it-musica:free','gemma-4-26b-a4b-it-meromero:free'];
const studioRoutewayModel=model=>ROUTEWAY_STUDIO_MODELS.includes(model);
const studioProviderName = model => model===INFERAFT_STUDIO_MODEL?'DeepSeek':studioOpenRouterModel(model)?'OpenRouter':studioRoutewayModel(model)?'Routeway':studioXKiroModel(model)?'xKiro':'Gemini';
const studioPolicyFailure = error => ['prompt_blocked','provider_policy'].includes(error.category) ||
  ['SAFETY','BLOCKLIST','PROHIBITED_CONTENT','SPII'].includes(error.finishReason);

// A personal free-tier pilot is never a shared public API proxy. Verified
// server-side identity, configuration and a conservative expiry all gate it.
function studioPilotEligible(authUser) {
  const pilot = (process.env.INFERAFT_STUDIO_PILOT_EMAIL || '').trim().toLowerCase();
  return Boolean(pilot && authUser?.id && authUser.email_confirmed_at &&
    typeof authUser.email === 'string' && authUser.email.trim().toLowerCase() === pilot);
}
function studioInferaftEligible(authUser) {
  return Boolean(process.env.INFERAFT_API_KEY && studioPilotEligible(authUser) && Date.now() < INFERAFT_FREE_PILOT_END);
}
function studioOpenRouterEligible(authUser) {
  // Retain the implementation and key for a future explicit operator decision.
  return Boolean(process.env.STUDIO_ENABLE_OPENROUTER_BACKUP==='true' && process.env.OPENROUTER_API_KEY && studioPilotEligible(authUser));
}
function studioRoutewayEligible(authUser) {
  // Free models are for personal development and prototyping; upstream
  // retention policies are not verified for public/customer project data.
  return Boolean(process.env.ROUTEWAY_API_KEY && studioPilotEligible(authUser));
}

// Automatic routing can prioritize a lighter *existing core* fallback for
// short general Ask requests only. Builds, code analysis, images and explicit
// Thorough mode retain the full core order and the configured provider priority.
function studioRouteProfile({preference,readOnly,includeCode,hasImage,textLength}){
  const mode=preference==='thorough'?'thorough':'auto';
  const lightweight=preference==='auto'&&readOnly&&!includeCode&&!hasImage&&textLength<=600;
  return {mode,lightweight,label:lightweight?'Quick answer':readOnly?'Detailed answer':'Implementation'};
}
// Short best-effort cooldown for the already-authorized personal pilot. It
// never represents an upstream quota balance; the durable quota gates remain.
const studioPilotCooldowns=new Map();
function studioPilotCooldownKey(authUser,model){
  if(!studioPilotEligible(authUser)||!authUser?.id||studioProviderName(model)==='Gemini')return null;
  return studioProviderName(model)+':'+authUser.id;
}
function studioPilotCooling(authUser,model,now=Date.now()){
  const key=studioPilotCooldownKey(authUser,model);if(!key)return false;
  const until=studioPilotCooldowns.get(key)||0;
  if(until<=now)studioPilotCooldowns.delete(key);
  return until>now;
}
function studioRecordPilotCooldown(authUser,model,error,now=Date.now()){
  const key=studioPilotCooldownKey(authUser,model);
  if(!key||studioPolicyFailure(error)||error.category!=='provider_http')return;
  const seconds=error.status===402?120:error.status===429?Math.max(30,Math.min(120,error.retryAfterSeconds||60)):[500,502,503,504].includes(error.status)?10:0;
  if(!seconds)return;
  for(const [entry,until] of studioPilotCooldowns)if(until<=now)studioPilotCooldowns.delete(entry);
  if(studioPilotCooldowns.size>=32&&!studioPilotCooldowns.has(key))studioPilotCooldowns.delete(studioPilotCooldowns.keys().next().value);
  studioPilotCooldowns.set(key,Math.max(studioPilotCooldowns.get(key)||0,now+seconds*1000));
}
function studioWait(ms,signal){
  if(signal.aborted)return Promise.resolve(false);
  return new Promise(resolve=>{
    const finish=value=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);resolve(value);};
    const cancel=()=>finish(false),timer=setTimeout(()=>finish(true),ms);
    signal.addEventListener('abort',cancel,{once:true});
  });
}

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

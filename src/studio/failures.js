const STUDIO_FINISH_REASONS = new Set(['FINISH_REASON_UNSPECIFIED','STOP','MAX_TOKENS','SAFETY','RECITATION','LANGUAGE','OTHER','BLOCKLIST','PROHIBITED_CONTENT','SPII','MALFORMED_FUNCTION_CALL','IMAGE_SAFETY','IMAGE_PROHIBITED_CONTENT','IMAGE_OTHER','NO_IMAGE','IMAGE_RECITATION','UNEXPECTED_TOOL_CALL','TOO_MANY_TOOL_CALLS','MISSING_THOUGHT_SIGNATURE','MALFORMED_RESPONSE','ESCALATION','PUP_LIMITED_DISABLED','CONTINUATION']);
const STUDIO_BLOCK_REASONS = new Set(['BLOCK_REASON_UNSPECIFIED','SAFETY','OTHER','BLOCKLIST','PROHIBITED_CONTENT','IMAGE_SAFETY']);
const STUDIO_PROVIDER_REASONS=new Set(['local_pilot_quota','account_daily_limit','platform_rate_limit','upstream_provider_limit','no_eligible_data_policy','no_eligible_parameters','no_eligible_price','no_endpoint','provider_http_unknown','key_preflight_rejected']);
class StudioFailure extends Error {
  constructor(category, details={}) {
    super(category);
    this.category=category;
    if (Number.isInteger(details.status) && details.status>=100 && details.status<=599) this.status=details.status;
    if (details.finishReason) this.finishReason=STUDIO_FINISH_REASONS.has(details.finishReason)?details.finishReason:'unknown';
    if (details.blockReason) this.blockReason=STUDIO_BLOCK_REASONS.has(details.blockReason)?details.blockReason:'unknown';
    if (STUDIO_PROVIDER_REASONS.has(details.reason))this.reason=details.reason;
    if(Number.isInteger(details.retryAfterSeconds)&&details.retryAfterSeconds>=0&&details.retryAfterSeconds<=604800)this.retryAfterSeconds=details.retryAfterSeconds;
    if(Number.isInteger(details.resetAt)&&details.resetAt>0&&details.resetAt<10000000000000)this.resetAt=details.resetAt;
    if (details.repairFailed) this.repairFailed=true;
  }
}
function studioDiagnostic(error) {
  // Only application-assigned category and allowlisted provider metadata;
  // never serialize an Error, URL, response body, path, prompt or file content.
  if (!(error instanceof StudioFailure)) return {category:'unexpected'};
  return {category:error.category,...(error.status?{status:error.status}:{}),...(error.finishReason?{finishReason:error.finishReason}:{}),...(error.blockReason?{blockReason:error.blockReason}:{}),...(error.repairFailed?{repairFailed:true}:{}),...(error.reason?{reason:error.reason}:{}),...(error.retryAfterSeconds!=null?{retryAfterSeconds:error.retryAfterSeconds}:{}),...(error.resetAt?{resetAt:error.resetAt}:{})};
}

function studioInferaftPayload(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.choices) || data.choices.length !== 1) throw new StudioFailure('provider_envelope');
  const choice=data.choices[0];
  if(choice?.finish_reason==='content_filter'||choice?.message?.refusal) throw new StudioFailure('provider_policy');
  if(choice.finish_reason !== 'stop') throw new StudioFailure('incomplete_finish',{finishReason:choice.finish_reason==='length'?'MAX_TOKENS':'unknown'});
  if(typeof choice.message?.content !== 'string' || choice.message?.tool_calls?.length) throw new StudioFailure('parts_invalid');
  // Use exactly the same structured-patch validation as Gemini, and do not
  // return reasoning content or incomplete output to the browser.
  return studioPayload({candidates:[{finishReason:'STOP',content:{parts:[{text:choice.message.content}]}}]});
}
async function callStudioInferaft(requestContents, instruction, maxTokens, signal) {
  const messages = [{role:'system',content:instruction+'\nReturn exactly one JSON object with summary and operations; each write must contain complete file content. No Markdown fences.'},
    ...requestContents.map(m=>({role:m.role==='model'?'assistant':'user',content:m.parts.map(p=>p.text || '').join('\n')}))];
  const response=await fetch('https://inferaft.com/v1/chat/completions',{
    method:'POST',redirect:'error',signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.INFERAFT_API_KEY},
    body:JSON.stringify({model:INFERAFT_STUDIO_MODEL,messages,max_tokens:maxTokens,temperature:0.15,response_format:{type:'json_object'},stream:false})
  });
  if(!response.ok) throw new StudioFailure('provider_http',{status:response.status});
  let data;
  try {data=await response.json();} catch {throw new StudioFailure(signal.aborted?'timeout':'provider_envelope');}
  return studioInferaftPayload(data);
}
// Read only the documented counter from the key metadata. Never log the
// response, key label, balance, identity, token or any user context.

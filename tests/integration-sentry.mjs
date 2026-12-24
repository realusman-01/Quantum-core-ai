import assert from 'node:assert/strict';
import {adapter} from '../lib/integrations/sentry.js';
const base='https://quantum-core-ai.vercel.app/api/integrations?provider=sentry';
const state='a'.repeat(43),challenge='b'.repeat(43),verifier='c'.repeat(43),token='sntryu_test_token_123456789';
const originalFetch=globalThis.fetch;
const originalEnv=[process.env.SENTRY_STUDIO_CLIENT_ID,process.env.SENTRY_STUDIO_CLIENT_SECRET];
const trace=[];
const org={id:'21',slug:'my-demo',name:'Never-return raw user name',links:{regionUrl:'https://de.sentry.io'},status:{id:'active'}};
const projects=[{id:'11',slug:'web-app',hasAccess:true,platform:'javascript-react',name:'secret name',team:{name:'private team'}},{id:'12',slug:'forbidden',hasAccess:false},{id:'13',slug:'invalid/slug',hasAccess:true},{id:'14',slug:'unknown-permission'},{id:'11',slug:'duplicate',hasAccess:true}];
const goodRow={id:'81',project:{id:'11',slug:'web-app',name:'Private project message'},status:'unresolved',issueCategory:'performance',level:'warning',count:'23',assignedTo:{email:'private@example.invalid',name:'Private Name'},title:'Raw user event secret',metadata:{value:'private event payload'},culprit:'private source',userCount:654987};
let orgResponse=[org],projectResponse=projects,issueResponse=[goodRow,{...goodRow,id:'82',issueCategory:'error',level:'fatal',count:5},{...goodRow,id:'83',issueCategory:'Raw leaked category',level:'User secret severity',count:'malformed'},{...goodRow,id:'84',status:'resolved',count:9343},{...goodRow}],tokenResponse={access_token:token,scope:'org:read project:read event:read',expires_in:2591999,token_type:'bearer',refresh_token:'refresh should never leave adapter',user:{email:'hidden user email'}};
let fail=null;
globalThis.fetch=async(url,options)=>{
 trace.push({url,options});assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);
 if(fail){const value=fail;if(typeof value==='number')return new Response('SECRET token in upstream error', {status:value});if(value==='network')throw Error('SECRET token in upstream exception');if(value==='oversized')return new Response('{}',{headers:{'content-length':'2000000'}});if(value==='oversized-stream')return new Response('a'.repeat(1024*1024+1));}
 if(url==='https://sentry.io/oauth/token/'){
  assert.equal(options.method,'POST');assert.equal(options.body.get('grant_type'),'authorization_code');assert.equal(options.body.get('code_verifier'),verifier);assert.equal(options.body.get('code'),'test_code');assert.equal(options.body.get('redirect_uri'),base);assert.equal(options.body.get('client_secret'),'synthetic-client-secret');
  return Response.json(tokenResponse);
 }
 assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer '+token);
 const parsed=new URL(url);
 if(parsed.origin==='https://sentry.io'&&parsed.pathname==='/api/0/organizations/')return Response.json(orgResponse);
 assert.equal(parsed.origin,'https://de.sentry.io');
 if(parsed.pathname==='/api/0/organizations/my-demo/projects/')return Response.json(projectResponse);
 if(parsed.pathname==='/api/0/organizations/my-demo/issues/'){
  assert.equal(parsed.searchParams.get('project'),'11');assert.equal(parsed.searchParams.get('query'),'is:unresolved');assert.equal(parsed.searchParams.get('limit'),'25');assert.equal(parsed.searchParams.get('shortIdLookup'),'0');assert.equal(parsed.searchParams.get('statsPeriod'),'14d');return Response.json(issueResponse);
 }
 throw new Error('Unexpected request');
};
try{
 delete process.env.SENTRY_STUDIO_CLIENT_ID;delete process.env.SENTRY_STUDIO_CLIENT_SECRET;assert.equal(adapter.configured(),false);assert.throws(()=>adapter.authorize({redirectUri:base,state,challenge}),/awaiting/);
 process.env.SENTRY_STUDIO_CLIENT_ID='synthetic-client-id';process.env.SENTRY_STUDIO_CLIENT_SECRET='synthetic-client-secret';assert.equal(adapter.configured(),true);
 const authorize=new URL(adapter.authorize({redirectUri:base,state,challenge}));assert.equal(authorize.href.startsWith('https://sentry.io/oauth/authorize/?'),true);assert.equal(authorize.searchParams.get('scope'),'org:read project:read event:read');assert.equal(authorize.searchParams.get('state'),state);assert.equal(authorize.searchParams.get('code_challenge'),challenge);assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');assert.equal(authorize.searchParams.get('redirect_uri'),base);assert.equal(authorize.searchParams.has('client_secret'),false);
 assert.throws(()=>adapter.authorize({redirectUri:'https://example.invalid/callback',state,challenge}),/Invalid/);assert.throws(()=>adapter.authorize({redirectUri:base,state,challenge:'short'}),/Invalid/);
 const auth=await adapter.exchange({code:'test_code',redirectUri:base,verifier});assert.deepEqual(auth,{accessToken:token,expiresIn:28800});
 tokenResponse.scope='org:read project:read event:read org:write';await assert.rejects(adapter.exchange({code:'test_code',redirectUri:base,verifier}),/exactly/);
 tokenResponse.scope='org:read project:read';await assert.rejects(adapter.exchange({code:'test_code',redirectUri:base,verifier}),/exactly/);tokenResponse.scope='org:read project:read event:read';
 const listed=await adapter.list({accessToken:token});assert.deepEqual(listed,[{id:'my-demo:11',label:'web-app',detail:'my-demo · React'}]);
 const inspected=await adapter.inspect({accessToken:token,id:'my-demo:11'});assert.equal(inspected.title,'Sentry · web-app');assert.ok(inspected.lines.includes('Unresolved groups in sample: 3'));assert.ok(inspected.lines.includes('Reported event occurrences across sampled groups: 28 (1 group omitted from this count)'));assert.ok(inspected.lines.includes('Error / Fatal: 1 group'));assert.ok(inspected.lines.includes('Performance / Warning: 1 group'));assert.ok(inspected.lines.includes('Other / Unknown severity: 1 group'));
 const combined=JSON.stringify({listed,inspected});for(const forbidden of ['private@example','Private Name','Raw user event secret','private event payload','Private project message','private source','654987','Raw leaked category','User secret severity','secret name','private team','Never-return','9343',token])assert.equal(combined.includes(forbidden),false,forbidden);
 const n=trace.length;await assert.rejects(adapter.inspect({accessToken:token,id:'../../other:11'}),/authorized/);await assert.rejects(adapter.inspect({accessToken:token,id:'my-demo:11',locator:'another'}),/does not match/);await assert.rejects(adapter.list({accessToken:token,locator:'https://example.invalid'}),/valid/);assert.equal(trace.length,n);
 await assert.rejects(adapter.list({accessToken:token,locator:'another'}),/not authorized/);
 await assert.rejects(adapter.inspect({accessToken:token,id:'my-demo:12'}),/currently authorized/);assert.equal(trace.at(-1).url.includes('/projects/'),true);
 orgResponse=[org,{...org,id:'93',slug:'another'}];await assert.rejects(adapter.list({accessToken:token}),/one authorized organization/);
 orgResponse=[{...org,links:{regionUrl:'https://de.sentry.io.example.invalid'}}];await assert.rejects(adapter.list({accessToken:token}),/Unsupported Sentry data region/);orgResponse=[org];
 issueResponse=[{...goodRow,project:{id:'12',slug:'forbidden'}}];await assert.rejects(adapter.inspect({accessToken:token,id:'my-demo:11'}),/outside the selected project/);
 issueResponse=[{...goodRow,project:null}];await assert.rejects(adapter.inspect({accessToken:token,id:'my-demo:11'}),/outside the selected project/);
 for(const f of [401,403,404,429,'network','oversized','oversized-stream']){fail=f;await assert.rejects(adapter.list({accessToken:token}),error=>!error.message.includes('SECRET')&&!error.message.includes(token));}fail=null;
 console.log('Sentry integration: PKCE, exact read scopes, strict organization/project isolation, bounded aggregate outputs and upstream privacy passed.');
}finally{
 globalThis.fetch=originalFetch;
 for(const [i,key] of ['SENTRY_STUDIO_CLIENT_ID','SENTRY_STUDIO_CLIENT_SECRET'].entries()){if(originalEnv[i]===undefined)delete process.env[key];else process.env[key]=originalEnv[i];}
}

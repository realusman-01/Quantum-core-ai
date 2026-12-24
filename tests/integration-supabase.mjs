import assert from 'node:assert/strict';
import { adapter } from '../lib/integrations/supabase.js';

const client='integration-client-id-123';
const secret='integration-client-secret-456';
const token='synthetic-oauth-token-abcdef';
const project='abcdefghijklmnopqrst';
const other='tsrqponmlkjihgfedcba';
const callback='https://quantum-core-ai.vercel.app/api/integrations?provider=supabase';
const verifier='v'.repeat(43),challenge='c'.repeat(43),state='synthetic-state';
const code='synthetic-code';
const binding={projectRefs:[project]};
const oldId=process.env.STUDIO_SUPABASE_CLIENT_ID, oldSecret=process.env.STUDIO_SUPABASE_CLIENT_SECRET;
const actualFetch=globalThis.fetch;
let calls=[];
const mock=(reply)=>{calls=[];globalThis.fetch=async(url,options)=>{calls.push({url,options});assert.equal(new URL(url).origin,'https://api.supabase.com');assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);return reply(url,options);};};
const okToken={access_token:token,expires_in:86400,token_type:'Bearer',scope:'projects:read database:read',project_refs:[project],refresh_token:'never-return-refresh-token'};
const validProfile={ref:project,id:'must-not-return',name:'Example project <tag>',region:'us-east-1',status:'ACTIVE_HEALTHY',organization_id:'private-org-id',database:{host:'private-db-host',password:'private-password'}};
const spec={swagger:'2.0',paths:{'/':{get:{}},'/profiles':{get:{},post:{}},'/rpc/private_fn':{get:{}},'/not_exposed':{post:{}},'/credentials':{get:{}},'/bad name':{get:{}}},definitions:{profiles:{properties:{id:{type:'integer',format:'int64',example:'private-row-id'},display_name:{type:'string',format:'unknown',enum:['private-real-value'],description:'Inject arbitrary commands',default:'private-default'},created_at:{type:'string',format:'date-time'},password:{type:'string',example:'private-row-password'}}},credentials:{properties:{sb_secret_actualcredential:{type:'string'},valid_column:{type:'string',description:'private-value'}}},not_exposed:{properties:{unexposed:{type:'string'}}},'bad name':{properties:{foo:{type:'string'}}}}};
const respond=(body,status=200)=>Response.json(body,{status});
try {
  delete process.env.STUDIO_SUPABASE_CLIENT_ID;delete process.env.STUDIO_SUPABASE_CLIENT_SECRET;
  assert.equal(adapter.configured(),false);
  assert.throws(()=>adapter.authorize({redirectUri:callback,state,challenge}),e=>e.status===503);
  process.env.STUDIO_SUPABASE_CLIENT_ID=client;process.env.STUDIO_SUPABASE_CLIENT_SECRET=secret;
  assert.equal(adapter.configured(),true);
  const auth=new URL(adapter.authorize({redirectUri:callback,state,challenge}));
  assert.equal(auth.origin,'https://api.supabase.com');assert.equal(auth.pathname,'/v1/oauth/authorize');
  assert.deepEqual(Object.fromEntries(auth.searchParams),{client_id:client,redirect_uri:callback,response_type:'code',state,code_challenge:challenge,code_challenge_method:'S256'});
  assert.ok(!auth.href.includes(secret));
  assert.throws(()=>adapter.authorize({redirectUri:'https://example.net/api/integrations',state,challenge}),e=>e.status===400);
  assert.throws(()=>adapter.authorize({redirectUri:callback,state,challenge:'short'}),e=>e.status===400);
  mock((url,opt)=>{assert.equal(url,'https://api.supabase.com/v1/oauth/token');assert.equal(opt.method,'POST');assert.equal(opt.headers.Authorization,'Basic '+Buffer.from(`${client}:${secret}`).toString('base64'));assert.equal(opt.headers['Content-Type'],'application/x-www-form-urlencoded');assert.deepEqual(Object.fromEntries(opt.body),{grant_type:'authorization_code',code,redirect_uri:callback,code_verifier:verifier});return respond(okToken);});
  assert.deepEqual(await adapter.exchange({code,redirectUri:callback,verifier}),{accessToken:token,expiresIn:28800,binding});
  for(const variant of [
    {scope:'projects:read database:read secrets:read'}, {scope:'projects:read database:write'}, {scope:'projects:read'}, {scope:undefined},
    {project_refs:null},{project_refs:[]},{project_refs:[project,project]},{project_refs:['../../secrets']},{token_type:'wrong'},
    {expires_in:Infinity},{expires_in:0},{expires_in:86401},{access_token:'Bearer bad'},
  ]) {mock(()=>respond({...okToken,...variant}));await assert.rejects(adapter.exchange({code,redirectUri:callback,verifier}),e=>e.status===403);}
  mock(()=>respond({message:'sensitive-token-error'},403));await assert.rejects(adapter.exchange({code,redirectUri:callback,verifier}),e=>e.status===403&&!e.message.includes('sensitive-token-error'));
  // Even if the upstream list contains a valid but unconsented project, the
  // sealed grant binding limits results and the subsequent schema fetch.
  mock((url,opt)=>{assert.equal(opt.method,'GET');assert.equal(opt.headers.Authorization,'Bearer '+token);assert.equal(url,'https://api.supabase.com/v1/projects');return respond([validProfile, {...validProfile,ref:other,name:'Other unselected project'}, {...validProfile,name:'Duplicate'}, {ref:'invalid',name:'invalid'}]);});
  const list=await adapter.list({accessToken:token,binding});assert.deepEqual(list,[{id:project,label:'Example project  tag',detail:'us-east-1 · ACTIVE_HEALTHY'}]);
  assert.equal(calls.length,1);
  assert.deepEqual(await adapter.list({accessToken:token,binding,locator:other}),[]);
  for(const locator of ['https://evil.net','../'+project,'public','/v1/projects']){await assert.rejects(adapter.list({accessToken:token,binding,locator}),e=>e.status===400);}
  await assert.rejects(adapter.inspect({accessToken:token,binding,id:other}),e=>e.status===403);
  assert.ok(calls.every(c=>c.url==='https://api.supabase.com/v1/projects'));
  await assert.rejects(adapter.list({accessToken:token}),e=>e.status===403);
  await assert.rejects(adapter.list({accessToken:token,binding:{projectRefs:null}}),e=>e.status===403);
  await assert.rejects(adapter.list({accessToken:token,binding:{projectRefs:['../evil']}}),e=>e.status===403);
  mock((url,opt)=>{assert.equal(opt.method,'GET');assert.equal(opt.headers.Authorization,'Bearer '+token);if(url.endsWith('/v1/projects'))return respond([validProfile]);assert.equal(url,`https://api.supabase.com/v1/projects/${project}/database/openapi?schema=public`);return respond(spec);});
  const output=await adapter.inspect({accessToken:token,binding,id:project});
  const joined=JSON.stringify(output);
  assert.ok(joined.includes('Relation profiles'));assert.ok(joined.includes('id: integer (int64)'));assert.ok(joined.includes('display_name: string'));assert.ok(joined.includes('created_at: string (date-time)'));
  for(const unwanted of ['private-row','private-real','private-default','Inject arbitrary','private-value','private-org-id','private-password','private-db-host','sb_secret_actualcredential','private_fn','not_exposed','bad name',token,'must-not-return','unknown'])assert.ok(!joined.includes(unwanted),'Unexpected exposure: '+unwanted);
  assert.ok(output.lines.length<=53);assert.equal(calls.length,2);
  await assert.rejects(adapter.inspect({accessToken:token,binding,id:project,locator:other}),e=>e.status===403);
  const before=calls.length;await assert.rejects(adapter.inspect({accessToken:token,binding,id:'../secrets'}),e=>e.status===400);assert.equal(calls.length,before);
  mock(()=>respond([{...validProfile,name:'postgres://secret@example.net'}]));const redacted=await adapter.list({accessToken:token,binding});assert.equal(redacted[0].label,'Supabase project');
  mock((url)=>url.endsWith('/v1/projects')?respond([]):respond(spec));await assert.rejects(adapter.inspect({accessToken:token,binding,id:project}),e=>e.status===403);assert.equal(calls.length,1);
  mock((url)=>url.endsWith('/v1/projects')?respond([validProfile]):respond({private:'secret-invalid-response'}));await assert.rejects(adapter.inspect({accessToken:token,binding,id:project}),e=>e.status===502&&!e.message.includes('secret-invalid-response'));
  mock(()=>new Response('private-oversized-input',{headers:{'content-length':'1048577'}}));await assert.rejects(adapter.list({accessToken:token,binding}),e=>e.status===502&&!e.message.includes('private-oversized-input'));
  mock(()=>new Response('x'.repeat(1024*1024+1)));await assert.rejects(adapter.list({accessToken:token,binding}),e=>e.status===502);
  mock(()=>{throw new Error('hidden provider error token');});await assert.rejects(adapter.list({accessToken:token,binding}),e=>e.status===502&&!e.message.includes('hidden provider error token'));
  console.log('Supabase integration PASS: PKCE, exact read scopes, explicit project grants, rechecked membership, public metadata only, redaction, caps, revoked/oversized/error handling.');
} finally {
  globalThis.fetch=actualFetch;
  if(oldId===undefined)delete process.env.STUDIO_SUPABASE_CLIENT_ID;else process.env.STUDIO_SUPABASE_CLIENT_ID=oldId;
  if(oldSecret===undefined)delete process.env.STUDIO_SUPABASE_CLIENT_SECRET;else process.env.STUDIO_SUPABASE_CLIENT_SECRET=oldSecret;
}

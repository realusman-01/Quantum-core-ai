import assert from 'node:assert/strict';
import {adapter} from '../lib/integrations/cloudflare.js';
const keys=['STUDIO_CLOUDFLARE_CLIENT_ID','STUDIO_CLOUDFLARE_CLIENT_SECRET'];
for(const k of keys)delete process.env[k];
assert.equal(adapter.configured(),false);
const redirectUri='https://quantum-core-ai.vercel.app/api/github?provider=cloudflare';
const state='state_'+ 's'.repeat(40),challenge='c'.repeat(43),verifier='v'.repeat(43);
assert.throws(()=>adapter.authorize({redirectUri,state,challenge}),/owner setup/);
Object.assign(process.env,{STUDIO_CLOUDFLARE_CLIENT_ID:'synthetic-client-id',STUDIO_CLOUDFLARE_CLIENT_SECRET:'synthetic-client-secret-at-least16'});
assert.equal(adapter.configured(),true);assert.equal(adapter.authKind,'oauth');
const authorize=new URL(adapter.authorize({redirectUri,state,challenge}));
assert.equal(authorize.origin,'https://dash.cloudflare.com');assert.equal(authorize.pathname,'/oauth2/auth');
assert.equal(authorize.searchParams.get('response_type'),'code');
assert.equal(authorize.searchParams.get('scope'),'zone.read dns.read');
assert.equal(authorize.searchParams.get('state'),state);assert.equal(authorize.searchParams.get('redirect_uri'),redirectUri);
assert.equal(authorize.searchParams.get('code_challenge'),challenge);assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');
assert(!authorize.href.includes('synthetic-client-secret'));
assert.throws(()=>adapter.authorize({redirectUri:'http://example.invalid',state,challenge}),/callback/);
assert.throws(()=>adapter.authorize({redirectUri:'https://example.invalid/api/github?provider=cloudflare',state,challenge}),/callback/);
assert.throws(()=>adapter.authorize({redirectUri,state:'a',challenge}),/state/);
assert.throws(()=>adapter.authorize({redirectUri,state,challenge:'wrong'}),/state/);

const token='synthetic-oauth-token-cf-12345678',zone='a'.repeat(32),other='b'.repeat(32),external='c'.repeat(32),bad='d'.repeat(32);
let mode='normal',calls=[];
const j=(v,status=200)=>Response.json(v,{status});
const fetchImpl=async(url,opt)=>{
 const u=new URL(url);calls.push({url,method:opt.method});
 assert.equal(opt.redirect,'error');assert(opt.signal instanceof AbortSignal);
 if(u.origin==='https://dash.cloudflare.com'){
  assert.equal(u.pathname,'/oauth2/token');assert.equal(opt.method,'POST');
  const body=new URLSearchParams(opt.body);assert.deepEqual([...body.keys()].sort(),['client_id','client_secret','code','code_verifier','grant_type','redirect_uri']);
  assert.equal(body.get('client_secret'),'synthetic-client-secret-at-least16');
  assert.equal(body.get('code'),'synthetic-code');assert.equal(body.get('redirect_uri'),redirectUri);
  assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('code_verifier'),verifier);
  if(mode==='token-denied')return j({error:'UPSTREAM_PRIVATE_TOKEN_ERROR'},403);
  return j({access_token:token,token_type:'Bearer',expires_in:7200,refresh_token:'NEVER_RETAIN_REFRESH',...(mode==='scope-missing'?{}:{scope:mode==='overscope'?'zone.read dns.read dns.write':mode==='underscope'?'zone.read':'dns.read zone.read'})});
 }
 assert.equal(u.origin,'https://api.cloudflare.com');assert.equal(opt.method,'GET');assert.equal(opt.headers.Authorization,'Bearer '+token);
 if(u.pathname==='/client/v4/zones'){
  assert.equal(u.searchParams.get('per_page'),'50');assert.equal(u.searchParams.get('page'),'1');
  if(mode==='api-raw-error')return j({errors:[{message:'UPSTREAM_SECRET_BODY'}]},500);
  if(mode==='oversized')return new Response('x'.repeat(2*1024*1024+1),{status:200});
  if(mode==='revoked')return j({success:true,result:[]});
  return j({success:true,result:[
   {id:zone,name:'Example.com',status:'active',account:{name:'REDACT_ACCOUNT_NAME'},owner:{email:'PRIVATE_EMAIL'},name_servers:['PRIVATE_NS']},
   {id:other,name:'second.test',status:'pending'},
   {id:bad,name:'evil.test\n<script>',status:'active'},
   {id:'../wrong',name:'bad.test'},
   {id:external,name:'192.0.2.3'}
  ]});
 }
 if(u.pathname==='/client/v4/zones/'+zone+'/dns_records'){
  assert.equal(u.searchParams.get('per_page'),'30');assert.equal(u.searchParams.get('page'),'1');
  if(mode==='dns-denied')return j({errors:[{message:'PRIVATE_DNS_ERROR'}]},403);
  if(mode==='dns-empty')return j({success:true,result_info:{total_count:0},result:[]});
  if(mode==='many')return j({success:true,result_info:{total_count:1000},result:Array.from({length:1000},(_,i)=>({type:'A',name:'record-'+i+'.example.com',content:'198.51.100.7',proxied:true}))});
  return j({success:true,result_info:{total_count:9},result:[
   {type:'A',name:'example.com',content:'198.51.100.7',comment:'PRIVATE_COMMENT',proxied:true},
   {type:'AAAA',name:'www.example.com',content:'2001:db8::7',proxied:false},
   {type:'TXT',name:'TXT_VERIFICATION.example.com',content:'TXT_SECRET_VALUE'},
   {type:'MX',name:'example.com',content:'PRIVATE_MAIL_TARGET',proxiable:false,data:{secret:'DO_NOT_EXPOSE'}},
   {type:'A',name:'not-example.com',content:'198.51.100.8'},
   {type:'A',name:'<script>evil.example.com',content:'BAD_HOST'},
   {type:'FAKE_TYPE',name:'example.com',content:'PRIVATE_TYPE'},
   {type:'A',name:'192.0.2.20.example.com',content:'PRIVATE_IP_NAME'},
   {type:'A',name:'cfut_private_token_1234567890.example.com',content:'NAME_SECRET'}
  ]});
 }
 throw Error('Unexpected provider URL');
};
const auth=async()=>adapter.exchange({code:'synthetic-code',redirectUri,verifier,fetchImpl});
let result=await auth();assert.deepEqual(result,{accessToken:token,expiresIn:3600});assert(!JSON.stringify(result).includes('REFRESH'));
for(const m of ['scope-missing','overscope','underscope']){mode=m;await assert.rejects(auth(),/exact read-only/);}
mode='token-denied';await assert.rejects(auth(),e=>e.status===403&&!e.message.includes('UPSTREAM_PRIVATE_TOKEN_ERROR'));
let before=calls.length;await assert.rejects(adapter.exchange({code:'bad\ncode',redirectUri,verifier,fetchImpl}),/authorization code/);assert.equal(calls.length,before);
mode='normal';
const zones=await adapter.list({accessToken:token,fetchImpl});assert.equal(zones.length,2);
assert.deepEqual(zones[0],{id:zone,label:'example.com',detail:'Zone status: active'});
assert(!JSON.stringify(zones).includes('PRIVATE_EMAIL'));assert(!JSON.stringify(zones).includes('REDACT_ACCOUNT_NAME'));
assert.deepEqual(await adapter.list({accessToken:token,locator:'EXAMPLE.com',fetchImpl}),[zones[0]]);
assert.equal(new URL(calls.at(-1).url).searchParams.get('name'),'example.com');
before=calls.length;await assert.rejects(adapter.list({accessToken:token,locator:'https://attacker.invalid/redirect',fetchImpl}),/not a URL/);assert.equal(calls.length,before);
await assert.rejects(adapter.list({accessToken:'abc\n\r',fetchImpl}),/Connect Cloudflare/);assert.equal(calls.length,before);
const inspected=await adapter.inspect({accessToken:token,id:zone,locator:'example.com',fetchImpl});
assert.equal(inspected.title,'example.com');
assert(inspected.lines.includes('A example.com (proxied)'));
assert(inspected.lines.includes('AAAA www.example.com (DNS only)'));
assert(inspected.lines.includes('MX example.com (not proxiable)'));
const rendered=JSON.stringify(inspected);
for(const forbidden of ['198.51.100.7','2001:db8::7','PRIVATE_COMMENT','TXT_VERIFICATION.example.com','TXT_SECRET_VALUE','PRIVATE_MAIL_TARGET','DO_NOT_EXPOSE','not-example.com','<script>','FAKE_TYPE','192.0.2.20','cfut_private_token_1234567890','NAME_SECRET','synthetic-oauth-token'])assert(!rendered.includes(forbidden),forbidden);
assert.equal(new URL(calls.at(-2).url).pathname,'/client/v4/zones'); // recheck membership before DNS read
before=calls.length;await assert.rejects(adapter.inspect({accessToken:token,id:'../zones',fetchImpl}),/authorized/);assert.equal(calls.length,before);
await assert.rejects(adapter.inspect({accessToken:token,id:external,locator:'example.com',fetchImpl}),/authorized/);
assert.equal(calls.length,before+1);assert.equal(new URL(calls.at(-1).url).pathname,'/client/v4/zones');
mode='revoked';before=calls.length;await assert.rejects(adapter.inspect({accessToken:token,id:zone,fetchImpl}),/authorized/);assert.equal(calls.length,before+1);
mode='dns-denied';const denied=await adapter.inspect({accessToken:token,id:zone,fetchImpl});assert(denied.lines.some(x=>x.includes('DNS overview unavailable')));assert(!JSON.stringify(denied).includes('PRIVATE_DNS_ERROR'));assert(!denied.lines.some(x=>x.includes('no DNS records')));
mode='dns-empty';assert((await adapter.inspect({accessToken:token,id:zone,fetchImpl})).lines.includes('Cloudflare returned no DNS records.'));
mode='many';const bounded=await adapter.inspect({accessToken:token,id:zone,fetchImpl});assert(bounded.lines.includes('Reported DNS record count: 1000.'));assert(bounded.lines.includes('A record-29.example.com (proxied)'));assert(!bounded.lines.includes('A record-30.example.com (proxied)'));assert(bounded.lines.length<=35);
mode='oversized';await assert.rejects(adapter.list({accessToken:token,fetchImpl}),/inspection limit/);
mode='api-raw-error';await assert.rejects(adapter.list({accessToken:token,fetchImpl}),e=>e.status===502&&!e.message.includes('UPSTREAM_SECRET_BODY'));
assert(calls.every(c=>c.method==='GET'||c.method==='POST'&&new URL(c.url).origin==='https://dash.cloudflare.com'&&new URL(c.url).pathname==='/oauth2/token'));
console.log('Cloudflare integration PASS: exact read-only OAuth grant + S256, bounded server-only account reads, revocation/membership, selected domain, strict DNS metadata redaction, no mutations.');

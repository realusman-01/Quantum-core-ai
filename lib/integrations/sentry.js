// Sentry OAuth2 + PKCE, organization-scoped and read-only. The provider API
// may include sensitive fields even on list requests: return strictly allowlisted
// project identifiers and aggregate issue data, never original response objects.
const GLOBAL='https://sentry.io';
const API_ORIGINS=new Set([GLOBAL,'https://us.sentry.io','https://de.sentry.io']);
const SCOPES=['org:read','project:read','event:read'];
const PROJECT_LIMIT=30, ISSUE_LIMIT=25, MAX_BYTES=1024*1024;
const err=(message,status=400)=>Object.assign(new Error(message),{status});
const slug=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const numeric=value=>typeof value==='string'&&/^[1-9]\d{0,19}$/.test(value);
const safeToken=value=>typeof value==='string'&&/^[\x21-\x7e]{8,1800}$/.test(value);
const pkce=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{43,128}$/.test(value);
function configuration(){
 const clientId=process.env.SENTRY_STUDIO_CLIENT_ID,clientSecret=process.env.SENTRY_STUDIO_CLIENT_SECRET;
 return typeof clientId==='string'&&/^[A-Za-z0-9_-]{8,256}$/.test(clientId)&&typeof clientSecret==='string'&&/^[\x21-\x7e]{16,512}$/.test(clientSecret)?{clientId,clientSecret}:null;
}
function redirect(value){
 try{const url=new URL(value);if(url.protocol==='https:'&&url.origin==='https://quantum-core-ai.vercel.app'&&!url.username&&!url.password&&!url.hash&&url.href.length<=300)return url.href;}catch{}
 throw err('Invalid Sentry callback configuration.',503);
}
async function readJson(url,options){
 let response;
 try{response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});}catch{throw err('Sentry could not be reached. Try again shortly.',502);}
 if(!response.ok){response.body?.cancel().catch(()=>{});throw err(response.status===429?'Sentry rate limit reached. Try again shortly.':response.status===401?'Sentry authorization expired. Reconnect.':response.status===403?'Sentry read access is unavailable. Check the authorized organization and scopes.':'Sentry could not complete this request.',[401,403,404,429].includes(response.status)?response.status:502);}
 // Do not buffer an unbounded upstream body or echo its error text.
 try{
  const size=response.headers.get('content-length');if(size!==null&&(!/^\d+$/.test(size)||Number(size)>MAX_BYTES))throw new Error();
  if(!response.body)throw new Error();
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,body='';
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES)throw new Error();body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}
  catch{try{await reader.cancel();}catch{}throw new Error();}
  finally{reader.releaseLock();}
  return JSON.parse(body);
 }catch{throw err('Sentry returned an invalid or oversized response.',502);}
}
function apiUrl(origin,path,query={}){
 if(!API_ORIGINS.has(origin))throw err('Unsupported Sentry data region.',503);
 const url=new URL('/api/0/'+path,origin);
 if(url.origin!==origin)throw err('Invalid Sentry resource.',400);
 for(const [key,value] of Object.entries(query))if(value!=null)url.searchParams.set(key,String(value));
 return url.href;
}
function read(accessToken,origin,path,query){
 if(!safeToken(accessToken))throw err('Sentry authorization expired. Reconnect.',401);
 return readJson(apiUrl(origin,path,query),{method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+accessToken}});
}
function locatorSlug(value){
 if(value===undefined||value===null||value==='')return null;
 if(!slug(value))throw err('Enter a valid Sentry organization slug.');
 return value;
}
async function organization(accessToken,locator){
 const requested=locatorSlug(locator);
 const rows=await read(accessToken,GLOBAL,'organizations/',{per_page:10});
 // Standard Sentry user OAuth tokens are restricted to the selected org.
 // An unexpected multi-organization token is not accepted as a broader scope.
 if(!Array.isArray(rows)||rows.length!==1||!slug(rows[0]?.slug)||!numeric(String(rows[0]?.id??'')))throw err('Sentry did not return one authorized organization. Reconnect using the desired organization.',403);
 const entry=rows[0],name=entry.slug;
 if(requested&&requested!==name)throw err('The selected organization is not authorized by this Sentry connection.',403);
 if(entry.status?.id&&entry.status.id!=='active')throw err('The authorized Sentry organization is not active.',403);
 const origin=entry.links?.regionUrl||GLOBAL;
 if(!API_ORIGINS.has(origin))throw err('Unsupported Sentry data region.',503);
 return {name,origin};
}
const PLATFORM_LABELS={javascript:'JavaScript','javascript-react':'React','javascript-nextjs':'Next.js','javascript-vue':'Vue','javascript-angular':'Angular',node:'Node.js','node-express':'Node.js/Express',python:'Python','python-django':'Django','python-flask':'Flask','python-fastapi':'FastAPI',php:'PHP','php-laravel':'Laravel',ruby:'Ruby','ruby-rails':'Rails',java:'Java',android:'Android','apple-ios':'iOS',cocoa:'Apple',go:'Go',rust:'Rust',dotnet:'.NET',flutter:'Flutter',reactnative:'React Native'};
const platform=value=>typeof value==='string'&&Object.hasOwn(PLATFORM_LABELS,value)?PLATFORM_LABELS[value]:'Other / not specified';
function projectRows(data){
 if(!Array.isArray(data))throw err('Sentry returned an invalid project list.',502);
 const rows=[],seen=new Set();
 for(const row of data.slice(0,PROJECT_LIMIT)){
  if(!row||row.hasAccess!==true||!slug(row.slug)||!numeric(String(row.id??''))||seen.has(String(row.id)))continue;
  const id=String(row.id);seen.add(id);rows.push({id,slug:row.slug,platform:platform(row.platform)});
 }
 return rows;
}
async function projects(accessToken,org){return projectRows(await read(accessToken,org.origin,'organizations/'+org.name+'/projects/',{per_page:PROJECT_LIMIT}));}
const CATEGORIES=new Map([['error','Error'],['performance','Performance'],['feedback','Feedback'],['warning','Warning'],['configuration','Configuration'],['cron','Cron'],['uptime','Uptime'],['metric','Metric']]);
const LEVELS=new Map([['fatal','Fatal'],['error','Error'],['warning','Warning'],['info','Info'],['debug','Debug']]);
function issueSummary(rows,project){
 if(!Array.isArray(rows))throw err('Sentry returned an invalid issue list.',502);
 const groups=new Map(),seen=new Set();let examined=0,unknownCounts=0,total=0;
 for(const row of rows.slice(0,ISSUE_LIMIT)){
  // Reject cross-project or unattributed rows from the provider, not just from
  // the UI. This guarantees that reported metrics refer to the chosen project.
  if(String(row?.project?.id??'')!==project.id||row.project?.slug!==project.slug)throw err('Sentry returned an issue outside the selected project.',502);
  if(row.status!=='unresolved')continue;
  const id=String(row.id??'');if(!numeric(id)||seen.has(id))continue;seen.add(id);examined++;
  const category=CATEGORIES.get(row.issueCategory)||'Other';
  const level=LEVELS.get(row.level)||'Unknown severity';
  const key=category+' / '+level;groups.set(key,(groups.get(key)||0)+1);
  const raw=row.count;
  // Raw values such as userCount and free-form titles are never retained.
  const count=(typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0)||typeof raw==='string'&&/^\d{1,10}$/.test(raw)?Number(raw):null;
  if(count!==null&&count<=1e9)total+=count;else unknownCounts++;
 }
 return {examined,unknownCounts,total,groups:[...groups].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))};
}
export const adapter={
 id:'sentry',label:'Sentry',description:'Review authorized projects and aggregate unresolved issue categories. Raw events, stack traces, messages and user information are never shared.',
 setupUrl:'https://docs.sentry.io/api/auth/#oauth2',authKind:'oauth',
 configured:()=>Boolean(configuration()),
 authorize({redirectUri,state,challenge}){
  const cfg=configuration();if(!cfg)throw err('Sentry is awaiting the app owner’s OAuth setup.',503);
  if(typeof state!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(state)||typeof challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(challenge))throw err('Invalid Sentry authorization challenge.');
  const url=new URL('/oauth/authorize/',GLOBAL);
  url.search=new URLSearchParams({client_id:cfg.clientId,response_type:'code',scope:SCOPES.join(' '),redirect_uri:redirect(redirectUri),state,code_challenge:challenge,code_challenge_method:'S256'}).toString();
  return url.href;
 },
 async exchange({code,redirectUri,verifier}){
  const cfg=configuration();if(!cfg)throw err('Sentry is awaiting the app owner’s OAuth setup.',503);
  if(typeof code!=='string'||!(/^[\x21-\x7e]{1,1024}$/).test(code)||!pkce(verifier))throw err('Invalid Sentry authorization code.');
  const data=await readJson(GLOBAL+'/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:redirect(redirectUri)})});
  const granted=typeof data?.scope==='string'?data.scope.trim().split(/\s+/):[];
  const expiry=Number(data?.expires_in);
  if(!safeToken(data?.access_token)||typeof data?.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||!Number.isSafeInteger(expiry)||expiry<=0||granted.length!==SCOPES.length||!SCOPES.every(scope=>granted.includes(scope)))throw err('Sentry did not grant exactly the required read-only permissions. Reconnect with correct scopes.',403);
  // Never store refresh_token or user objects. Reconnect after the Studio
  // owner-bound session expires, which is shorter than the provider token TTL.
  return {accessToken:data.access_token,expiresIn:Math.min(expiry,8*60*60)};
 },
 async list({accessToken,locator}){
  const org=await organization(accessToken,locator),rows=await projects(accessToken,org);
  return rows.map(p=>({id:org.name+':'+p.id,label:p.slug,detail:org.name+' · '+p.platform}));
 },
 async inspect({accessToken,id,locator}){
  if(typeof id!=='string'||id.length>85)throw err('Select an authorized Sentry project.');
  const parts=id.split(':');if(parts.length!==2||!slug(parts[0])||!numeric(parts[1]))throw err('Select an authorized Sentry project.');
  const desired=locatorSlug(locator);if(desired&&desired!==parts[0])throw err('Sentry organization selection does not match the project.',403);
  // Re-query the provider's org and project membership at inspect time.
  const org=await organization(accessToken,parts[0]),rows=await projects(accessToken,org),selected=rows.find(p=>p.id===parts[1]);
  if(!selected)throw err('Select a currently authorized Sentry project again.',403);
  const issues=await read(accessToken,org.origin,'organizations/'+org.name+'/issues/',{project:selected.id,query:'is:unresolved',statsPeriod:'14d',groupStatsPeriod:'',shortIdLookup:0,sort:'freq',limit:ISSUE_LIMIT});
  const result=issueSummary(issues,selected);
  return {title:'Sentry · '+selected.slug,lines:[
   'Organization: '+org.name,'Platform: '+selected.platform,
   'Issue search: unresolved groups, past 14 days, up to '+ISSUE_LIMIT+' returned groups. Results are sampled, not organization-wide totals.',
   'Unresolved groups in sample: '+result.examined,
   'Reported event occurrences across sampled groups: '+result.total+(result.unknownCounts?' ('+result.unknownCounts+' group'+(result.unknownCounts===1?'':'s')+' omitted from this count)':''),
   ...result.groups.map(([key,count])=>key+': '+count+' group'+(count===1?'':'s')),
   'Only aggregate category, severity and count are available here. Open Sentry to inspect messages, events or stack traces directly.'
  ]};
 }
};

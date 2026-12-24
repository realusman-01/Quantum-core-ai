import {createHash,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {GitHubStudioError,verifySnapshot,repoName} from './github-studio.js';
const ROOT='https://quantum-core-ai.vercel.app',API='https://api.vercel.com';
export const VERCEL_CALLBACK=ROOT+'/api/github?provider=vercel';
export const VERCEL_OAUTH_COOKIE='__Host-qc_vercel_oauth',VERCEL_SESSION_COOKIE='__Host-qc_vercel_session';
const err=(message,status=400)=>new GitHubStudioError(message,status);
export function studioVercelConfig(){
 const {VERCEL_STUDIO_INTEGRATION_ID:id,VERCEL_STUDIO_INTEGRATION_SECRET:secret,VERCEL_STUDIO_INTEGRATION_SLUG:slug,VERCEL_STUDIO_SESSION_SECRET:session}=process.env;
 return /^oac_[A-Za-z0-9]{5,100}$/.test(id||'')&&typeof secret==='string'&&secret.length>=16&&/^[a-z0-9-]{3,100}$/.test(slug||'')&&typeof session==='string'&&session.length>=32?{id,secret,slug,session}:null;
}
function key(){const c=studioVercelConfig();if(!c)throw err('Vercel account connection is not configured yet.',503);return createHash('sha256').update('qc-vercel-studio-v1\0'+c.session).digest();}
function seal(value){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);const bytes=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);return [iv,c.getAuthTag(),bytes].map(b=>b.toString('base64url')).join('.');}
function open(value){try{if(typeof value!=='string'||value.length>3000)return null;const [i,t,b,...rest]=value.split('.');if(rest.length||!i||!t||!b)return null;const iv=Buffer.from(i,'base64url'),tag=Buffer.from(t,'base64url');if(iv.length!==12||tag.length!==16)return null;const d=createDecipheriv('aes-256-gcm',key(),iv);d.setAuthTag(tag);const v=JSON.parse(Buffer.concat([d.update(Buffer.from(b,'base64url')),d.final()]).toString('utf8'));return Number.isSafeInteger(v.exp)&&v.exp>Date.now()?v:null;}catch{return null;}}
const installationId=id=>typeof id==='string'&&/^icfg_[A-Za-z0-9]{5,120}$/.test(id);
const teamId=id=>id===null||typeof id==='string'&&/^team_[A-Za-z0-9]{5,120}$/.test(id);
const projectId=id=>typeof id==='string'&&/^prj_[A-Za-z0-9]{5,120}$/.test(id);
const deploymentId=id=>typeof id==='string'&&/^dpl_[A-Za-z0-9]{5,120}$/.test(id);
const sha=id=>typeof id==='string'&&/^[a-f0-9]{40}$/.test(id);
const clean=(str,limit=100)=>String(str||'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,limit);
export function currentVercelSession(value,owner){
 const s=open(value);
 return s?.kind==='session'&&s.owner===owner&&installationId(s.installation)&&teamId(s.team)?s:null;
}
export function startStudioVercel(owner){
 const cfg=studioVercelConfig();if(!cfg)throw err('Connect Vercel is awaiting the app owner’s integration setup.',503);
 const state=randomBytes(32).toString('base64url');
 return {authorizeUrl:'https://vercel.com/integrations/'+cfg.slug+'/new?'+new URLSearchParams({state}),cookie:seal({kind:'oauth',owner,state,exp:Date.now()+600000})};
}
async function exchange(form,fetchImpl){
 const cfg=studioVercelConfig();if(!cfg)throw err('Vercel integration is unavailable.',503);
 const response=await fetchImpl(API+'/v2/oauth/access_token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.id,client_secret:cfg.secret,...form}),signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw err('Vercel authorization failed or expired. Reconnect.',response.status===429?429:403);
 return response.json();
}
export async function completeStudioVercel({cookie,state,code,fetchImpl=fetch}){
 const s=open(cookie);
 if(!s||s.kind!=='oauth'||typeof s.owner!=='string'||!s.owner||typeof state!=='string'||state.length!==s.state?.length||!timingSafeEqual(Buffer.from(state),Buffer.from(s.state))||typeof code!=='string'||!code||code.length>512)throw err('Invalid Vercel authorization state.',403);
 const data=await exchange({code,redirect_uri:VERCEL_CALLBACK},fetchImpl);
 // Do not store or use the code-exchange access token. Each authorized
 // installation receives a fresh short-lived token only when a request needs it.
 if(!installationId(data?.installation_id)||!teamId(data.team_id??null))throw err('Vercel returned an invalid installation.',403);
 return seal({kind:'session',owner:s.owner,installation:data.installation_id,team:data.team_id??null,exp:Date.now()+8*3600000});
}
async function shortToken(session,fetchImpl){
 if(!session||!installationId(session.installation)||!teamId(session.team))throw err('Connect Vercel first.',401);
 const data=await exchange({grant_type:'client_credentials',installation_id:session.installation},fetchImpl);
 if(typeof data?.access_token!=='string'||!data.access_token||data.access_token.length>6000||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0||Number(data.expires_in)>3660||data.installation_id&&data.installation_id!==session.installation)
  throw err('Vercel did not issue a verified short-lived access token.',403);
 return data.access_token;
}
async function vercelRead(path,query,session,token,fetchImpl){
 const u=new URL(API+path);
 for(const [k,v] of Object.entries(query||{}))if(v!=null)u.searchParams.set(k,String(v));
 if(session.team)u.searchParams.set('teamId',session.team);
 const response=await fetchImpl(u.href,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw err('Vercel access, project permissions, or capacity unavailable. Reconnect or check Vercel.',[401,403,404,429].includes(response.status)?response.status:502);
 return response.json();
}
function linkedRepo(project){
 try{return project?.link?.type==='github'?repoName(project.link.org+'/'+project.link.repo):null;}catch{return null;}
}
const refMatches=(v,session,kind)=>v?.kind===kind&&v.owner===session.owner&&v.installation===session.installation&&v.team===session.team;
export async function studioVercelProjects(session,fetchImpl=fetch){
 const token=await shortToken(session,fetchImpl);
 const data=await vercelRead('/v9/projects',{limit:20},session,token,fetchImpl);
 if(!Array.isArray(data?.projects))throw err('Invalid Vercel project list.',502);
 return {projects:data.projects.slice(0,20).filter(p=>projectId(p?.id)).map(p=>({name:clean(p.name),repo:linkedRepo(p),ref:seal({kind:'project',owner:session.owner,installation:session.installation,team:session.team,project:p.id,exp:Math.min(session.exp,Date.now()+30*60000)})}))};
}
export async function studioVercelDeployments({session,ref,snapshot,fetchImpl=fetch}){
 const selection=open(ref);if(!session||!refMatches(selection,session,'project')||!projectId(selection.project))throw err('Select an authorized Vercel project again.',403);
 if(snapshot!=null&&!verifySnapshot(snapshot,session.owner))throw err('The GitHub snapshot is no longer verified. Reimport before checking the linked commit.',403);
 const token=await shortToken(session,fetchImpl);
 const project=await vercelRead('/v9/projects/'+selection.project,{},session,token,fetchImpl);
 if(project?.id!==selection.project)throw err('Vercel returned a different project.',502);
 const repo=linkedRepo(project),matches=!!snapshot&&repo?.toLowerCase()===snapshot.repo.toLowerCase();
 // Never attribute another repo's deployment to this project's linked commit.
 const filter=matches?{'meta-githubCommitSha':snapshot.head,...(snapshot.branch==='main'?{target:'production'}:{})}:{};
 const data=await vercelRead('/v6/deployments',{projectId:selection.project,limit:5,...filter},session,token,fetchImpl);
 if(!Array.isArray(data?.deployments))throw err('Invalid Vercel deployment list.',502);
 const rows=[];
 for(const d of data.deployments.slice(0,5)){
  const id=d.uid||d.id,commit=d.meta?.githubCommitSha;
  if(!deploymentId(id)||d.projectId&&d.projectId!==selection.project||matches&&commit!==snapshot.head||matches&&snapshot.branch==='main'&&d.target!=='production')continue;
  const state=d.readyState||d.state;
  rows.push({name:clean(project.name),state:['READY','BUILDING','INITIALIZING','QUEUED','ERROR','CANCELED','BLOCKED'].includes(state)?state:'UNKNOWN',target:d.target==='production'?'production':'preview',commit:sha(commit)?commit:null,created:Number.isSafeInteger(d.created)?d.created:null,
   logRef:seal({kind:'deployment',owner:session.owner,installation:session.installation,team:session.team,project:selection.project,deployment:id,exp:Math.min(session.exp,Date.now()+15*60000)})});
 }
 return {project:clean(project.name),linkedRepo:repo,exactCommit:matches?snapshot.head:null,deployments:rows};
}
export async function studioVercelLogs({session,ref,fetchImpl=fetch}){
 const selection=open(ref);if(!session||!refMatches(selection,session,'deployment')||!projectId(selection.project)||!deploymentId(selection.deployment))throw err('Select a verified deployment again.',403);
 const token=await shortToken(session,fetchImpl);
 const deployment=await vercelRead('/v13/deployments/'+selection.deployment,{},session,token,fetchImpl);
 if(deployment?.id!==selection.deployment&&deployment?.uid!==selection.deployment||deployment?.projectId!==selection.project)throw err('Deployment identity mismatch.',403);
 // Explicit log view only, no automatic AI ingestion. Bound and redact common
 // credential patterns; retain dashboard handoff for full raw log details.
 const data=await vercelRead('/v3/deployments/'+selection.deployment+'/events',{direction:'backward',limit:30,builds:1},session,token,fetchImpl);
 if(!Array.isArray(data))throw err('Vercel did not return a bounded JSON log view. Open the Vercel dashboard.',502);
 const lines=data.slice(0,30).map(row=>clean(row?.text||row?.payload?.text,600)).filter(Boolean)
  .map(line=>/(?:secret|token|password|api[_ -]?key|authorization|credential|bearer|-----BEGIN|sk-|gh[pousr]_|github_pat_|rl_|tvly-|sb_secret_|AIza|AKIA)/i.test(line)?'[Potential credential-related log line omitted]':line);
 return {lines:lines.reverse(),note:'Recent build logs only. Common credential-related lines omitted. Not sent to AI.'};
}

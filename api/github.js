import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {endpointIdentity,consumeRateLimit,safeError} from '../lib/endpoint-security.js';
import {githubConfig,sealSession,openSession,githubUser,githubRepos,importRepository,commitRepository,deploymentReport,repositoryOverview,publicationPlan,publishRepository,githubVercelStatus,GitHubStudioError,LIMITS} from '../lib/github-studio.js';
import {studioVercelConfig,currentVercelSession,startStudioVercel,completeStudioVercel,studioVercelProjects,studioVercelDeployments,studioVercelLogs,VERCEL_OAUTH_COOKIE,VERCEL_SESSION_COOKIE} from '../lib/studio-vercel.js';
import {isStudioIntegrationProvider,studioIntegrationCallback,studioIntegrationAction} from '../lib/studio-integrations.js';
import {supabaseWriteCallback,supabaseWriteAction} from '../lib/studio-supabase-write.js';
import {studioCollaborationAction} from '../lib/studio-collaboration.js';
import {studioTeamworkAction} from '../lib/studio-teamwork.js';
export const config={runtime:'nodejs',maxDuration:120};
const BASE='https://quantum-core-ai.vercel.app',CALLBACK=BASE+'/api/github';
const OAUTH='__Host-qc_git_oauth',SESSION='__Host-qc_git_session';
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
const cookie=(name,value,maxAge)=>name+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Lax';
const cookies=req=>Object.fromEntries((req.headers.get('cookie')||'').split(';').map(x=>{const i=x.indexOf('=');return i<0?['','']:[x.slice(0,i).trim(),x.slice(i+1).trim()];}));
const redirect=(path,setCookies=[])=>{const h=new Headers({'Location':path,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});for(const c of setCookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h});};
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function sameOrigin(req){const origin=req.headers.get('origin');return !origin||origin===new URL(req.url).origin;}
function currentSession(req,owner){const session=openSession(cookies(req)[SESSION]);return session?.owner===owner&&typeof session.token==='string'&&typeof session.login==='string'?session:null;}
export default {async fetch(req){
 const u=new URL(req.url),cfg=githubConfig();
 if(req.method==='GET'){
  if(u.searchParams.get('provider')==='supabase-write')return supabaseWriteCallback(req);
  if(isStudioIntegrationProvider(u.searchParams.get('provider')))return studioIntegrationCallback(req);
  if(u.searchParams.get('provider')==='vercel'){
   const clear=cookie(VERCEL_OAUTH_COOKIE,'',0);
   if(u.origin!==BASE||!studioVercelConfig())return redirect('/studio.html?vercel=unavailable',[clear]);
   try{
    const value=await completeStudioVercel({cookie:cookies(req)[VERCEL_OAUTH_COOKIE],state:u.searchParams.get('state'),code:u.searchParams.get('code')});
    return redirect('/studio.html?vercel=connected',[clear,cookie(VERCEL_SESSION_COOKIE,value,28800)]);
   }catch{return redirect('/studio.html?vercel=authorization-failed',[clear]);}
  }
  if(u.origin!==BASE||!cfg)return redirect('/studio.html?github=unavailable');
  const st=openSession(cookies(req)[OAUTH]),code=u.searchParams.get('code'),state=u.searchParams.get('state'),clear=cookie(OAUTH,'',0);
  if(!st||!equal(st.state,state)||typeof code!=='string'||!code||code.length>512||typeof st.owner!=='string'||typeof st.verifier!=='string')return redirect('/studio.html?github=authorization-failed',[clear]);
  try{
   const res=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.id,client_secret:cfg.secret,code,redirect_uri:CALLBACK,code_verifier:st.verifier}),signal:AbortSignal.timeout(15000)});
   if(!res.ok)throw Error('exchange failed');
   const data=await res.json();if(typeof data.access_token!=='string'||!data.access_token||data.access_token.length>2500||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0)throw Error('expiring token required');
   const user=await githubUser(data.access_token),ttl=Math.min(28800,Math.floor(Number(data.expires_in)));
   const session=sealSession({owner:st.owner,token:data.access_token,login:user.login,exp:Date.now()+ttl*1000});
   if(session.length>3700)throw Error('session too large');
   return redirect('/studio.html?github=connected',[clear,cookie(SESSION,session,ttl)]);
  }catch{return redirect('/studio.html?github=authorization-failed',[clear,cookie(SESSION,'',0)]);}
 }
 if(req.method!=='POST'||!sameOrigin(req))return json({error:'Request not allowed.'},403);
 try{
  const length=Number(req.headers.get('content-length')||0);if(length>3_000_000)return json({error:'GitHub operation exceeds the request limit.'},413);
  const raw=await req.text();if(raw.length>3_000_000)return json({error:'GitHub operation exceeds the request limit.'},413);
  let body;try{body=JSON.parse(raw);}catch{return json({error:'Invalid request.'},400);}
  const action=body?.action,writePilot=typeof action==='string'&&action.startsWith('supabase_write_'),collaboration=typeof action==='string'&&action.startsWith('collab_'),teamwork=typeof action==='string'&&(action.startsWith('team_')||action==='live_watch');
  if(writePilot&&raw.length>12000)return json({error:'Write pilot request exceeds safe limits.'},413);
  const identity=await endpointIdentity(req,null,{guestAllowed:false,...((writePilot||collaboration||teamwork)?{anonymousAllowed:false}:{})}),session=currentSession(req,identity.id);
  if(writePilot)return await supabaseWriteAction(req,identity,body);
  if(collaboration)return await studioCollaborationAction(req,identity,body);
  if(teamwork)return await studioTeamworkAction(req,identity,body);
  if(typeof action==='string'&&action.startsWith('integration_'))return await studioIntegrationAction(req,identity,body);
  if(action==='vercel_connection'||action==='vercel_authorize'||action==='vercel_disconnect'||action==='vercel_projects'||action==='vercel_deployments'||action==='vercel_logs'){
   const vs=currentVercelSession(cookies(req)[VERCEL_SESSION_COOKIE],identity.id);
   if(action==='vercel_connection')return json({configured:Boolean(studioVercelConfig()),connected:Boolean(vs)});
   if(action==='vercel_disconnect')return json({connected:false},200,{'Set-Cookie':cookie(VERCEL_SESSION_COOKIE,'',0)});
   if(action==='vercel_authorize'){
    if(u.origin!==BASE)return json({error:'Vercel authorization is available only on production.'},403);
    await consumeRateLimit(req,identity,'studio_vercel_oauth',10);
    const result=startStudioVercel(identity.id);
    return json({authorizeUrl:result.authorizeUrl},200,{'Set-Cookie':cookie(VERCEL_OAUTH_COOKIE,result.cookie,600)});
   }
   if(!vs)return json({error:'Connect your Vercel account first.'},401);
   await consumeRateLimit(req,identity,'studio_vercel_read',60);
   if(action==='vercel_projects')return json(await studioVercelProjects(vs));
   if(action==='vercel_deployments')return json(await studioVercelDeployments({session:vs,ref:body.ref,snapshot:body.snapshot}));
   return json(await studioVercelLogs({session:vs,ref:body.ref}));
  }
  if(action==='status')return json({configured:Boolean(cfg),connected:Boolean(session),login:session?.login||null,installUrl:cfg?'https://github.com/apps/'+cfg.slug+'/installations/new':null,limits:LIMITS});
  if(action==='disconnect')return json({connected:false},200,{'Set-Cookie':cookie(SESSION,'',0)});
  if(action==='authorize'){
   if(!cfg||u.origin!==BASE)return json({error:'GitHub App connection is not configured yet. Public repository import is available.'},503);
   await consumeRateLimit(req,identity,'github_oauth',10);
   const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
   const auth='https://github.com/login/oauth/authorize?'+new URLSearchParams({client_id:cfg.id,redirect_uri:CALLBACK,state,code_challenge:challenge,code_challenge_method:'S256'}).toString();
   return json({authorizeUrl:auth},200,{'Set-Cookie':cookie(OAUTH,sealSession({owner:identity.id,state,verifier,exp:Date.now()+600000}),600)});
  }
  if(action==='repositories'){
    if(!session)return json({error:'Connect your GitHub account first.'},401);
    await consumeRateLimit(req,identity,'github_list',60);
    return json({repositories:await githubRepos(session.token)});
  }
  if(action==='import'){
    await consumeRateLimit(req,identity,'github_import',LIMITS.importsPerDay);
    if(!session)await consumeRateLimit(req,{kind:'user',id:'qc-public-github-global'},'github_public_hour',10,{windowMs:3600000});
    return json(await importRepository({repo:body.repo,branch:body.branch,token:session?.token,owner:identity.id}));
  }
  if(action==="overview"){
    await consumeRateLimit(req,identity,"github_list",60);
    if(!session)await consumeRateLimit(req,{kind:"user",id:"qc-public-github-global"},"github_public_hour",10,{windowMs:3600000});
    return json(await repositoryOverview({snapshot:body.snapshot,token:session?.token,owner:identity.id}));
  }
  if(action==="deployments"){
    await consumeRateLimit(req,identity,"github_list",60);
    if(!session)await consumeRateLimit(req,{kind:"user",id:"qc-public-github-global"},"github_public_hour",10,{windowMs:3600000});
    return json(await deploymentReport({snapshot:body.snapshot,token:session?.token,owner:identity.id}));
  }
  if(action==='vercel_report'){
    await consumeRateLimit(req,identity,'github_list',60);
    if(!session)await consumeRateLimit(req,{kind:"user",id:"qc-public-github-global"},"github_public_hour",10,{windowMs:3600000});
    return json(await githubVercelStatus({snapshot:body.snapshot,token:session?.token,owner:identity.id}));
  }
  if(action==='publish_plan'){
    if(!session)return json({error:'Connect GitHub before reviewing a main publication.'},401);
    await consumeRateLimit(req,identity,'github_list',60);
    return json(await publicationPlan({snapshot:body.snapshot,changes:body.changes,token:session.token,owner:identity.id}));
  }
  if(action==='publish'){
    if(!session)return json({error:'Connect GitHub before publishing. Local files are saved.'},401);
    await consumeRateLimit(req,identity,'github_commit',LIMITS.commitsPerDay);
    return json(await publishRepository({snapshot:body.snapshot,changes:body.changes,plan:body.plan,operationId:body.operationId,token:session.token,owner:identity.id}));
  }
  if(action==='commit'){
    if(!session)return json({error:'Connect GitHub before committing. Your local files are saved.'},401);
    await consumeRateLimit(req,identity,'github_commit',LIMITS.commitsPerDay);
    return json(await commitRepository({snapshot:body.snapshot,changes:body.changes,message:body.message,operationId:body.operationId,token:session.token,owner:identity.id}));
  }
  return json({error:'Unknown GitHub action.'},400);
 }catch(error){const f=error instanceof GitHubStudioError?{status:error.status,message:error.message}:safeError(error);console.warn('[GitHub Studio] request ended',{status:f.status});return json({error:f.message},f.status);}
}};

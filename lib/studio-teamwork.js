import {createHmac} from 'node:crypto';
import {boundedFetch,consumeRateLimit,HttpError} from './endpoint-security.js';
import {collaborationCredentialText,validateCollaborationSnapshot} from './studio-collaboration.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const equal=(a,b)=>uuid(a)&&uuid(b)&&a.toLowerCase()===b.toLowerCase();
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>obj(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const roles=['owner','editor','viewer'],memberRoles=['editor','viewer'];
const validName=v=>typeof v==='string'&&v.trim()&&v.length<=60&&!/[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/.test(v)&&!collaborationCredentialText(v);
const validTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const actions={
 team_list:[],team_create:['teamId','name'],team_rename:['teamId','name'],team_projects:['teamId'],team_members:['teamId'],
 team_invite:['teamId','memberId','role'],team_accept:['teamId'],team_decline:['teamId'],team_leave:['teamId'],team_revoke:['teamId','memberId'],team_revoke_all:['teamId'],
 team_link:['teamId','projectId','revision'],team_unlink:['teamId','projectId'],team_read:['teamId','projectId','revision'],team_publish:['teamId','projectId','revision','name','files']
};
const failures={
 unavailable:[404,'Team, linked project or invitation is unavailable. Refresh to check access.'],
 forbidden:[403,'This account does not have permission for this team action.'],
 conflict:[409,'Shared revision changed. Keep your local draft and open the latest version as a separate copy.'],
 limit:[409,'Team limit reached: three owned teams, five linked projects, eight members per team or twenty incoming memberships.'],
 duplicate:[409,'Project already linked or membership already exists. Refresh before retrying.'],
 invalid:[400,'Invalid team workspace request.']
};
function ownerRole(v,identity){return (v.role==='owner')===equal(v.owner,identity.id);}
function team(v,identity){
 if(!exact(v,['id','owner','name','role','state','updatedAt'])||!uuid(v.id)||!uuid(v.owner)||!validName(v.name)||!roles.includes(v.role)||!ownerRole(v,identity)||!['pending','active'].includes(v.state)||v.role==='owner'&&v.state!=='active'||!validTime(v.updatedAt))throw new HttpError(503,'Team workspace response could not be verified.');
 return v;
}
function project(v,identity,teamId,expectedProject){
 if(!exact(v,['id','team','owner','name','revision','role','updatedAt'])||!uuid(v.id)||expectedProject&&!equal(v.id,expectedProject)||!equal(v.team,teamId)||!uuid(v.owner)||!uuid(v.revision)||!validName(v.name)||!roles.includes(v.role)||!ownerRole(v,identity)||!validTime(v.updatedAt))throw new HttpError(503,'Team project response could not be verified.');
 return v;
}
async function rpc(name,params){
 const url=(process.env.SUPABASE_URL||'').replace(/\/$/,''),key=process.env.SUPABASE_SECRET_KEY;
 if(!url||!key)throw new HttpError(503,'Team workspace setup is pending.');
 const response=await boundedFetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(params)},12000);
 if(!response.ok)throw new HttpError(503,'Team workspace storage is not ready or could not confirm the request. Refresh before retrying.');
 const result=await response.json().catch(()=>null);
 if(!obj(result))throw new HttpError(503,'Team workspace response could not be verified.');
 if(result.error){
  const mapped=Object.hasOwn(failures,result.error)?failures[result.error]:null;
  if(mapped)throw new HttpError(...mapped);throw new HttpError(503,'Team request could not be confirmed.');
 }
 return result;
}
const json=data=>Response.json(data,{headers:{'Cache-Control':'no-store'}});
export async function studioTeamworkAction(req,identity,body){
 if(identity?.kind!=='user'||!uuid(identity.id))throw new HttpError(401,'Sign in with a verified Quantum Core account.');
 const draft=body?.action==='team_draft_ticket';
 if(body?.action==='live_watch'||draft){
  if(draft&&(!uuid(body.revision)||typeof body.room!=='string'||!/^[0-9a-f]{64}$/.test(body.room)))throw new HttpError(400,'Invalid draft room.');
  if(!exact(body,['action','scope','projectId','teamId',...(draft?['revision','room']:[])])||!uuid(body.projectId)||!['direct','team'].includes(body.scope)||body.scope==='direct'&&body.teamId!==null||body.scope==='team'&&!uuid(body.teamId))throw new HttpError(400,'Invalid live collaboration reference.');
  // Every heartbeat is authenticated and consumes its own bounded quota.
  await consumeRateLimit(req,identity,'studio_live_watch',100,{windowMs:3600000});
  const v=await rpc('studio_live',{p_actor:identity.id,p_scope:body.scope,p_team:body.teamId,p_project:body.projectId});
  if(!exact(v,['projectId','teamId','scope','revision','role','activeCount'])||!equal(v.projectId,body.projectId)||v.scope!==body.scope||!uuid(v.revision)||!roles.includes(v.role)||!Number.isInteger(v.activeCount)||v.activeCount<1||v.activeCount>9||(body.scope==='direct'?v.teamId!==null:!equal(v.teamId,body.teamId)))throw new HttpError(503,'Live collaboration metadata could not be verified.');
  if(draft){
   if(!['owner','editor'].includes(v.role))throw new HttpError(403,'Editor access is required for a shared draft.');
   if(!equal(v.revision,body.revision))throw new HttpError(409,'Shared revision changed. Open a new local copy.');
   // Separate domain labels and opaque topics. The client supplies only a
   // fingerprint of its invitation, file and baseline. Each new lease goes
   // through the existing authentication, membership and live quota checks.
   const scope=JSON.stringify([v.scope,v.teamId,v.projectId,v.revision,body.room]);
   const derive=label=>createHmac('sha256',process.env.SUPABASE_SECRET_KEY).update('qc-draft-v1/'+label+'/'+scope).digest('hex');
   const now=Date.now(),epoch=Math.floor(now/20000);
   return json({...v,accountId:identity.id,topic:derive('topic'),key:derive('epoch/'+epoch),epoch,ttl:(epoch+1)*20000-now});
  }
  return json({...v,accountId:identity.id});
 }
 const keys=Object.hasOwn(actions,body?.action)?actions[body.action]:null;
 if(!keys||!exact(body,['action',...keys]))throw new HttpError(400,'Invalid team workspace request.');
 for(const k of ['teamId','projectId','revision','memberId'])if(keys.includes(k)&&!uuid(body[k]))throw new HttpError(400,'Invalid team workspace reference.');
 if(keys.includes('memberId')&&equal(body.memberId,identity.id))throw new HttpError(400,'Choose a different team member account.');
 if(keys.includes('role')&&!memberRoles.includes(body.role))throw new HttpError(400,'Choose viewer or editor access.');
 if(keys.includes('name')&&!validName(body.name))throw new HttpError(400,'Invalid team or project name.');
 if(keys.includes('files'))validateCollaborationSnapshot(body.name,body.files);
 const read=['team_list','team_projects','team_members','team_read'].includes(body.action);
 await consumeRateLimit(req,identity,read?'studio_team_read':'studio_team_write',read?120:40,{windowMs:read?3600000:86400000});
 const v=await rpc('studio_team',{p_actor:identity.id,p_action:body.action.slice(5),p_team:body.teamId||null,p_project:body.projectId||null,p_revision:body.revision||null,p_member:body.memberId||null,p_role:body.role||null,p_name:body.name||null,p_files:body.files||null});
 if(body.action==='team_list'){
  if(!exact(v,['teams'])||!Array.isArray(v.teams)||v.teams.length>23)throw new HttpError(503,'Team list could not be verified.');
  return json({accountId:identity.id,teams:v.teams.map(row=>team(row,identity))});
 }
 if(body.action==='team_create'){
  if(!exact(v,['team']))throw new HttpError(503,'Team creation could not be verified.');
  const t=team(v.team,identity);if(!equal(t.id,body.teamId)||t.role!=='owner')throw new HttpError(503,'Team creation could not be verified.');
  return json({team:t});
 }
 if(body.action==='team_projects'){
  if(!exact(v,['projects'])||!Array.isArray(v.projects)||v.projects.length>5)throw new HttpError(503,'Team project list could not be verified.');
  return json({projects:v.projects.map(row=>project(row,identity,body.teamId))});
 }
 if(body.action==='team_members'){
  if(!exact(v,['members'])||!Array.isArray(v.members)||v.members.length>8||v.members.some(m=>!exact(m,['id','role','state'])||!uuid(m.id)||!memberRoles.includes(m.role)||!['pending','active'].includes(m.state)))throw new HttpError(503,'Team member list could not be verified.');
  return json({members:v.members});
 }
 if(['team_read','team_publish'].includes(body.action)){
  const reading=body.action==='team_read';
  if(!exact(v,reading?['project','files']:['project']))throw new HttpError(503,'Team project response could not be verified.');
  const p=project(v.project,identity,body.teamId,body.projectId);
  if(reading){if(!equal(p.revision,body.revision))throw new HttpError(503,'Team project revision could not be verified.');validateCollaborationSnapshot(p.name,v.files);return json({project:p,files:v.files});}
  if(!['owner','editor'].includes(p.role)||equal(p.revision,body.revision))throw new HttpError(503,'Team publish could not be verified.');
  return json({project:p});
 }
 if(!exact(v,['ok'])||v.ok!==true)throw new HttpError(503,'Team action could not be confirmed.');
 return json({ok:true});
}

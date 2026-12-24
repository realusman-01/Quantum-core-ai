import {boundedFetch,consumeRateLimit,HttpError} from './endpoint-security.js';

const PROJECT_BYTES=700000,MAX_FILES=300;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>obj(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
const roles=['owner','viewer','editor'];
const unsafeLabel=/[\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const memberRoles=['viewer','editor'];
const actions={
  collab_list:[],collab_create:['projectId','name','files'],
  collab_read:['projectId','revision'],collab_publish:['projectId','revision','name','files'],
  collab_members:['projectId'],collab_invite:['projectId','memberId','role'],
  collab_accept:['projectId'],collab_decline:['projectId'],collab_revoke:['projectId','memberId'],collab_leave:['projectId'],collab_revoke_all:['projectId']
};

// Defense in depth: mirror the local cloud credential exclusions, but reject a
// malformed/credential-like upload rather than silently accepting a partial one.
export function collaborationCredentialText(text){
  return /\b(?:sba_|sntrys_|sntryu_|figd_|vcp_|vercel_)[A-Za-z0-9_-]{16,}\b|\b(?:rl_[A-Za-z0-9_-]{24,}|tvly-[A-Za-z0-9_-]{20,})|\bBearer[ \t]+[A-Za-z0-9._~+/-]{20,}={0,2}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{15,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|(?:api[_ -]?key|secret|password|token|access[_ -]?token|refresh[_ -]?token|authorization|private[_ -]?key)\s*["']?\s*[:=]\s*["']?[^\s"'{},;]{8,}/i.test(text);
}
function safePath(value){
  if(typeof value!=='string')return false;
  const path=value.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'').trim().replace(/\\/g,'/');
  if(path!==value||unsafeLabel.test(path)||!path||path.length>180||path.startsWith('/')||/^[a-zA-Z]:/.test(path)||/[\x00-\x1f]/.test(path))return false;
  let decoded=path;try{for(let i=0;i<3;i++){const d=decodeURIComponent(decoded);if(d===decoded)break;decoded=d;}}catch{return false}
  return decoded===path&&!path.split('/').some(part=>!part||part==='.'||part==='..'||['__proto__','constructor','prototype'].includes(part.toLowerCase())||/[<>:"|?*]/.test(part));
}
const privatePath=path=>/(^|\/)(?:\.env[^/]*|\.git|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.docker|\.kube|\.gitconfig|\.git-credentials|credentials?[^/]*|secrets?[^/]*|service[-_]?account[^/]*|id_[^/]+|[^/]+\.(?:pem|key|p12|pfx|crt|cer|jks|keystore|kdbx|sqlite|db|log|bak))(?:$|\/)/i.test(path);
const validName=v=>typeof v==='string'&&v.trim()&&v.length<=60&&!unsafeLabel.test(v)&&!/[\x00-\x1f\\/:*?"<>|]/.test(v)&&!collaborationCredentialText(v);
export function validateCollaborationSnapshot(name,files){
  if(!validName(name)||!obj(files)||Object.keys(files).length<1||Object.keys(files).length>MAX_FILES)
    throw new HttpError(400,'Invalid collaboration snapshot. Review eligible files first.');
  let total=Buffer.byteLength(name);
  for(const [path,value] of Object.entries(files)){
    if(!safePath(path)||privatePath(path)||collaborationCredentialText(path)||typeof value!=='string'||collaborationCredentialText(value))
      throw new HttpError(400,'Protected or invalid file in collaboration snapshot. Review eligible files first.');
    // Reject oversized data before serialization; count UTF-8, not JS code units.
    total+=Buffer.byteLength(path)+Buffer.byteLength(value);
    if(total>PROJECT_BYTES)throw new HttpError(413,'Collaboration snapshot exceeds 700 KB.');
  }
  if(Buffer.byteLength(JSON.stringify({name,files}))>PROJECT_BYTES)throw new HttpError(413,'Collaboration snapshot exceeds 700 KB.');
}
function project(v){
  if(!exact(v,['id','owner','name','revision','role','state','updatedAt'])||!uuid(v.id)||!uuid(v.owner)||!uuid(v.revision)||!validName(v.name)||!roles.includes(v.role)||!['active','pending'].includes(v.state)||typeof v.updatedAt!=='string'||!Number.isFinite(Date.parse(v.updatedAt)))throw new HttpError(503,'Collaboration response could not be verified.');
  if(v.role==='owner'&&v.state!=='active')throw new HttpError(503,'Collaboration response could not be verified.');
  return v;
}
const errors={unavailable:[404,'Shared project or invitation is unavailable. Refresh your list.'],forbidden:[403,'You do not have permission for this collaboration action.'],conflict:[409,'Shared revision changed. Save your local draft and open the latest version as a separate copy.'],limit:[409,'Collaboration limit reached. Up to five owned projects, eight collaborators per project and forty incoming memberships.'],invalid:[400,'Invalid collaboration request.'],duplicate:[409,'An invitation or membership already exists. Refresh before retrying.']};
export async function studioCollaborationAction(req,identity,body){
  const keys=Object.hasOwn(actions,body?.action)?actions[body.action]:null;
  if(!keys||!exact(body,['action',...keys]))throw new HttpError(400,'Invalid collaboration request.');
  if(identity?.kind!=='user'||!uuid(identity.id))throw new HttpError(401,'Sign in with a verified Quantum Core account.');
  for(const key of ['projectId','revision','memberId'])if(keys.includes(key)&&!uuid(body[key]))throw new HttpError(400,'Invalid collaboration reference.');
  if(body.memberId?.toLowerCase()===identity.id.toLowerCase())throw new HttpError(400,'Choose a different collaborator account.');
  if(keys.includes('role')&&!memberRoles.includes(body.role))throw new HttpError(400,'Choose viewer or editor access.');
  if(keys.includes('files'))validateCollaborationSnapshot(body.name,body.files);
  const read=['collab_list','collab_read','collab_members'].includes(body.action);
  await consumeRateLimit(req,identity,read?'studio_collab_read':'studio_collab_write',read?160:50,{windowMs:read?3600000:86400000});
  const url=(process.env.SUPABASE_URL||'').replace(/\/$/,''),key=process.env.SUPABASE_SECRET_KEY;
  if(!url||!key)throw new HttpError(503,'Collaboration setup is pending.');
  const params={p_actor:identity.id,p_action:body.action.slice(7),p_project:body.projectId||null,p_revision:body.revision||null,p_member:body.memberId||null,p_role:body.role||null,p_name:body.name||null,p_files:body.files||null};
  const response=await boundedFetch(url+'/rest/v1/rpc/studio_collab',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(params)},12000);
  if(!response.ok)throw new HttpError(503,'Collaboration storage is not ready or could not confirm the request. Refresh before retrying.');
  const result=await response.json().catch(()=>null);
  if(!obj(result))throw new HttpError(503,'Collaboration response could not be verified.');
  if(result.error){
    const mapped=Object.hasOwn(errors,result.error)?errors[result.error]:null;
    if(mapped)throw new HttpError(...mapped);
    throw new HttpError(503,'Collaboration request could not be confirmed. Refresh before retrying.');
  }
  let data;
  if(body.action==='collab_list'){
    if(!exact(result,['projects'])||!Array.isArray(result.projects)||result.projects.length>100)throw new HttpError(503,'Collaboration list could not be verified.');
    data={accountId:identity.id,projects:result.projects.map(project)};
    for(const row of data.projects)if((row.role==='owner')!==(row.owner.toLowerCase()===identity.id.toLowerCase()))throw new HttpError(503,'Collaboration list could not be verified.');
  }else if(['collab_create','collab_publish','collab_read'].includes(body.action)){
    if(!exact(result,body.action==='collab_read'?['project','files']:['project']))throw new HttpError(503,'Collaboration response could not be verified.');
    const p=project(result.project);
    if(p.id.toLowerCase()!==body.projectId.toLowerCase()||p.state!=='active'||(p.role==='owner')!==(p.owner.toLowerCase()===identity.id.toLowerCase())||(body.action==='collab_read'&&p.revision.toLowerCase()!==body.revision.toLowerCase())||(body.action==='collab_create'&&p.role!=='owner')||(body.action==='collab_publish'&&!['owner','editor'].includes(p.role)))throw new HttpError(503,'Collaboration response could not be verified.');
    data={project:p};
    if(body.action==='collab_read'){validateCollaborationSnapshot(p.name,result.files);data.files=result.files;}
  }else if(body.action==='collab_members'){
    if(!exact(result,['members'])||!Array.isArray(result.members)||result.members.length>8||result.members.some(m=>!exact(m,['id','role','state'])||!uuid(m.id)||!memberRoles.includes(m.role)||!['active','pending'].includes(m.state)))throw new HttpError(503,'Member list could not be verified.');
    data={members:result.members};
  }else{
    if(!exact(result,['ok'])||result.ok!==true)throw new HttpError(503,'Collaboration action could not be confirmed.');
    data={ok:true};
  }
  return Response.json(data,{headers:{'Cache-Control':'no-store'}});
}

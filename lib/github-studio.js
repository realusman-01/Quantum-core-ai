import {createHmac,timingSafeEqual,createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {parse} from 'acorn';
export const LIMITS={files:300,textBytes:10_000_000,fileBytes:1_000_000,archiveBytes:2_700_000,changes:80,commitBytes:2_000_000,importsPerDay:10,commitsPerDay:20};
const GH='https://api.github.com';
const textExt=/\.(?:html?|css|scss|sass|less|js|mjs|cjs|jsx|ts|tsx|json|md|mdx|txt|xml|yml|yaml|py|rb|php|sql|sh|bash|zsh|toml|ini|cfg|conf|csv|vue|svelte|java|kt|go|rs|c|h|cpp|hpp|cs|swift|dart|graphql|gql|svg|env\.example)$/i;
export class GitHubStudioError extends Error{constructor(message,status=400){super(message);this.status=status;}}
const err=(m,s)=>new GitHubStudioError(m,s);
export function repoName(value){
 const t=String(value||'').trim();let raw=t;
 if(/^https?:\/\//i.test(t)){let u;try{u=new URL(t);}catch{throw err('Use a GitHub repository URL or owner/repository.');}
  if(u.protocol!=='https:'||u.hostname!=='github.com'||u.username||u.password||u.port||u.search||u.hash)throw err('Use an HTTPS GitHub repository URL.');
  raw=u.pathname.replace(/^\/|\/$/g,'').replace(/\.git$/,'');}
 const m=raw.match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100})$/);
 if(!m||['.','..'].includes(m[2]))throw err('Use a GitHub repository URL or owner/repository.');
 return m[1]+'/'+m[2];
}
export function validBranch(x){return typeof x==='string'&&x.length>0&&x.length<=120&&/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(x)&&!x.includes('..')&&!x.includes('//')&&!x.includes('@{')&&!x.endsWith('/')&&!x.endsWith('.')&&!x.split('/').some(s=>s.startsWith('.')||s.endsWith('.lock'));}
export const validSHA=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x);
export function safeTrackedPath(path){
 if(typeof path!=='string'||!path||path.length>180||path!==path.normalize('NFKC')||path.trim()!==path||/[\\%\x00-\x1f\x7f<>:"|?*\u200B-\u200D\uFEFF]/.test(path))return false;
 const parts=path.split('/');
 if(parts.some(p=>!p||p==='.'||p==='..'||['__proto__','constructor','prototype','.git','node_modules','dist','build','.next','.vercel','coverage'].includes(p.toLowerCase())))return false;
 if(/(^|\/)(?:\.env(?:\..*)?|\.npmrc|id_(?:rsa|ed25519)|[^/]*\.(?:pem|key|p12|pfx)|secrets?\.json|credentials?\.json|\.github\/workflows)(?:$|\/)/i.test(path))return false;
 const leaf=parts.at(-1);
 return textExt.test(leaf)||/^(?:readme|license|makefile|dockerfile|procfile|\.gitignore|\.gitattributes|\.editorconfig|\.prettierignore|\.dockerignore|\.eslintrc|\.prettierrc)$/i.test(leaf);
}
const epath=s=>s.split('/').map(encodeURIComponent).join('/');
const rp=repo=>'/repos/'+epath(repo);
const hkey=()=>{const secret=process.env.SUPABASE_SECRET_KEY;if(!secret)throw err('Secure repository snapshots are unavailable.',503);return secret;};
function snapshotBody(s,owner){return JSON.stringify(['qc-github-v1',owner,s.repo,s.branch,s.baseBranch,s.head,s.tree,s.writable,s.manifest.map(x=>[x.path,x.sha,x.mode,x.size]).sort((a,b)=>a[0].localeCompare(b[0]))]);}
export function signSnapshot(s,owner){return createHmac('sha256',hkey()).update(snapshotBody(s,owner)).digest('hex');}
export function verifySnapshot(s,owner){
 try{
 if(!s||typeof owner!=='string'||!owner||repoName(s.repo)!==s.repo||!validBranch(s.branch)||!validBranch(s.baseBranch)||!validSHA(s.head)||!validSHA(s.tree)||typeof s.writable!=='boolean'||!Array.isArray(s.manifest)||s.manifest.length>LIMITS.files||!s.manifest.every(x=>x&&safeTrackedPath(x.path)&&validSHA(x.sha)&&['100644','100755'].includes(x.mode)&&Number.isSafeInteger(x.size)&&x.size>=0&&x.size<=LIMITS.fileBytes)||new Set(s.manifest.map(x=>x.path)).size!==s.manifest.length||typeof s.signature!=='string'||!/^[0-9a-f]{64}$/.test(s.signature))return false;
 return timingSafeEqual(Buffer.from(s.signature),Buffer.from(signSnapshot(s,owner)));
 }catch{return false;}
}
export function githubConfig(){
 const {GITHUB_APP_CLIENT_ID:id,GITHUB_APP_CLIENT_SECRET:secret,GITHUB_APP_SLUG:slug,GITHUB_SESSION_SECRET:session}=process.env;
 return id&&secret&&/^[a-z0-9-]+$/.test(slug||'')&&typeof session==='string'&&session.length>=32?{id,secret,slug,session}:null;
}
function cipherKey(){const c=githubConfig();if(!c)throw err('GitHub account connection is not configured.',503);return createHash('sha256').update('qc-github-session-v1\0'+c.session).digest();}
export function sealSession(data){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',cipherKey(),iv);const enc=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),enc].map(x=>x.toString('base64url')).join('.');}
export function openSession(value){
 try{if(typeof value!=='string'||value.length>4096)return null;const [a,b,c,...rest]=value.split('.');if(rest.length||!a||!b||!c)return null;const iv=Buffer.from(a,'base64url'),tag=Buffer.from(b,'base64url');if(iv.length!==12||tag.length!==16)return null;const d=createDecipheriv('aes-256-gcm',cipherKey(),iv);d.setAuthTag(tag);const data=JSON.parse(Buffer.concat([d.update(Buffer.from(c,'base64url')),d.final()]).toString('utf8'));return data&&Number.isFinite(data.exp)&&data.exp>Date.now()?data:null;}catch{return null;}
}
const tokenHeader=token=>token?{Authorization:'Bearer '+token}:{};
async function ghFetch(path,token,opt={},fetchImpl=fetch){
 const response=await fetchImpl(GH+path,{...opt,redirect:'manual',headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10','User-Agent':'Quantum-Studio',...tokenHeader(token),...(opt.body?{'Content-Type':'application/json'}:{}),...opt.headers},signal:AbortSignal.timeout(15000)});
 return response;
}
async function ghJSON(path,token,opt={},fetchImpl=fetch){
 const r=await ghFetch(path,token,opt,fetchImpl);
 if(!r.ok){
  // Log only the endpoint class and status, never repository names, ref IDs, token or file content.
  if(r.status!==404){const stage=path.match(/\/git\/(ref|refs|blobs|trees|commits)(?:\/|$)/)?.[1]||(path.includes('/commits/')?'commit_read':path.includes('/installations')?'installations':'repository');
   console.warn('[GitHub Studio] upstream rejected',{stage,method:opt.method||'GET',status:r.status});}
  if(r.status===401)throw err('GitHub authorization expired. Reconnect GitHub.',401);if(r.status===404)throw err('Repository, branch or permission was not found.',404);if(r.status===403||r.status===429)throw err('GitHub access or API limit reached. Try again later or check permissions.',r.status);if(r.status===409||r.status===422)throw err('GitHub rejected the operation or the branch changed. Your local files are safe.',409);throw err('GitHub request failed. Please retry.',502);
 }
 return r.json();
}
async function repoHead(repo,branch,token,fetchImpl,allowMissing=false){
 // Get an exact heads ref first. A commit lookup using a nonexistent branch can
 // return 422 rather than 404; treating that as a conflict breaks first commits.
 // Only a 404 on the exact ref lookup allows creating a new work branch.
 let ref;try{ref=await ghJSON(rp(repo)+'/git/ref/heads/'+epath(branch),token,{},fetchImpl);}catch(error){if(allowMissing&&error.status===404)return null;throw error;}
 if(ref?.ref!=='refs/heads/'+branch||ref?.object?.type!=='commit'||!validSHA(ref.object.sha))throw err('GitHub returned an invalid branch reference.',502);
 const head=ref.object.sha,commit=await ghJSON(rp(repo)+'/commits/'+head,token,{},fetchImpl),tree=commit?.commit?.tree?.sha;
 if(commit?.sha!==head||!validSHA(tree))throw err('GitHub returned an invalid branch snapshot.',502);
 return {head,tree,message:commit?.commit?.message||'',parent:commit?.parents?.[0]?.sha||''};
}
async function archive(repo,head,token,fetchImpl){
 let r=await ghFetch(rp(repo)+'/zipball/'+head,token,{},fetchImpl);
 if([301,302,303,307,308].includes(r.status)){
  let u;try{u=new URL(r.headers.get('location'));}catch{throw err('GitHub archive redirect was invalid.',502);}
  if(u.protocol!=='https:'||u.hostname!=='codeload.github.com'||u.username||u.password||u.port)throw err('GitHub archive destination was not allowed.',502);
  r=await fetchImpl(u.href,{redirect:'error',headers:{'User-Agent':'Quantum-Studio'},signal:AbortSignal.timeout(45000)});
 }
 if(!r.ok||!r.body)throw err('GitHub archive could not be downloaded.',502);
 const advertised=Number(r.headers.get('content-length')||0);if(advertised>LIMITS.archiveBytes)throw err('Repository archive exceeds the 2.7 MB transfer limit. Import a smaller project.',413);
 const parts=[];let n=0;const reader=r.body.getReader();
 try{while(true){const item=await reader.read();if(item.done)break;n+=item.value.byteLength;if(n>LIMITS.archiveBytes){await reader.cancel().catch(()=>{});throw err('Repository archive exceeds the 2.7 MB transfer limit.',413);}parts.push(Buffer.from(item.value));}}
 finally{reader.releaseLock();}
 const bytes=Buffer.concat(parts,n);if(n<22||bytes[0]!==0x50||bytes[1]!==0x4b)throw err('GitHub returned an invalid archive.',502);
 return bytes.toString('base64');
}
export async function importRepository({repo,branch,token,owner,fetchImpl=fetch}){
 const requested=repoName(repo);
 const detail=await ghJSON(rp(requested),token,{},fetchImpl);
 const full=repoName(detail.full_name||requested);
 if(full.toLowerCase()!==requested.toLowerCase())throw err('Repository identity mismatch.',502);
 const b=branch||detail.default_branch;if(!validBranch(b))throw err('Invalid GitHub branch.');
 if(detail.private&&!token)throw err('Connect GitHub to import a private repository.',403);
 const {head,tree}=await repoHead(full,b,token,fetchImpl);
 const listing=await ghJSON(rp(full)+'/git/trees/'+tree+'?recursive=1',token,{},fetchImpl);
 if(listing?.truncated||!Array.isArray(listing.tree)||listing.tree.length>20000)throw err('This repository is too large to import safely.',413);
 const manifest=[];let omitted=0,total=0;
 for(const entry of listing.tree){
   if(entry.type==='tree')continue;
   if(entry.type!=='blob'||!['100644','100755'].includes(entry.mode)||!safeTrackedPath(entry.path)||!validSHA(entry.sha)||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>LIMITS.fileBytes){omitted++;continue;}
   manifest.push({path:entry.path,sha:entry.sha,mode:entry.mode,size:entry.size});total+=entry.size;
   if(manifest.length>LIMITS.files||total>LIMITS.textBytes)throw err('Project exceeds 300 editable files or 10 MB.',413);
 }
 if(!manifest.length)throw err('No supported text project files found.');
 const installed=token&&detail.permissions?.push===true?(await githubRepos(token,fetchImpl)).some(r=>r.repo.toLowerCase()===full.toLowerCase()&&r.writable):false;
 const writable=Boolean(installed),s={repo:full,branch:b,baseBranch:b,head,tree,writable,manifest};
 const zip=await archive(full,head,token,fetchImpl);
 return {snapshot:{...s,signature:signSnapshot(s,owner)},archiveBase64:zip,omitted,limits:LIMITS};
}
function validateChanges(changes,snapshot){
 if(!Array.isArray(changes)||!changes.length||changes.length>LIMITS.changes)throw err('Choose 1–80 file changes per commit.');
 const base=new Map(snapshot.manifest.map(x=>[x.path,x])),seen=new Set();let total=0;const out=[];
 for(const x of changes){
  if(!x||!safeTrackedPath(x.path)||seen.has(x.path)||!['write','delete'].includes(x.type))throw err('Invalid or protected file path in commit.');
  seen.add(x.path);const known=base.get(x.path);
  if(x.type==='delete'){if(!known)throw err('Cannot delete an omitted or untracked remote file.');out.push({path:x.path,type:'delete',mode:known.mode});continue;}
  if(typeof x.content!=='string')throw err('File content must be text.');
  const size=Buffer.byteLength(x.content);total+=size;if(size>LIMITS.fileBytes||total>LIMITS.commitBytes)throw err('Commit exceeds file/total size limit.',413);
  try{if(/\.json$/i.test(x.path))JSON.parse(x.content);if(/\.(js|mjs|cjs)$/i.test(x.path)){try{parse(x.content,{ecmaVersion:'latest',sourceType:'module',allowHashBang:true});}catch{parse(x.content,{ecmaVersion:'latest',sourceType:'script',allowHashBang:true});}}}catch{throw err('Static syntax check failed for '+x.path+'. No remote files were changed.');}
  out.push({path:x.path,type:'write',content:x.content,size,mode:known?.mode||'100644'});
 }
 return out;
}
function gitBlobSHA(content){const bytes=Buffer.from(content);return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');}
function resultReceipt(snapshot,repo,work,head,tree,newManifest,owner){
 const s={repo,branch:work,baseBranch:snapshot.baseBranch,head,tree,writable:true,manifest:[...newManifest.values()]};
 return {snapshot:{...s,signature:signSnapshot(s,owner)},commitUrl:'https://github.com/'+repo+'/commit/'+head,compareUrl:'https://github.com/'+repo+'/compare/'+encodeURIComponent(s.baseBranch)+'...'+encodeURIComponent(work)+'?expand=1'};
}
async function recoverCommit({snapshot,ops,work,head,operationId,token,owner,fetchImpl}){
 if(head.parent!==snapshot.head||!head.message.endsWith('[QC-STUDIO:'+operationId+']'))throw err('Remote branch changed; local files are safe. Review the remote version before retrying.',409);
 const a=await ghJSON(rp(snapshot.repo)+'/git/trees/'+snapshot.tree+'?recursive=1',token,{},fetchImpl);
 const b=await ghJSON(rp(snapshot.repo)+'/git/trees/'+head.tree+'?recursive=1',token,{},fetchImpl);
 if(a.truncated||b.truncated||!Array.isArray(a.tree)||!Array.isArray(b.tree))throw err('Cannot verify an interrupted commit. Refresh the repository.',409);
 const fingerprint=x=>x.mode+':'+x.type+':'+x.sha;
 const expected=new Map(a.tree.filter(x=>x.type!=='tree').map(x=>[x.path,fingerprint(x)]));
 const manifest=new Map(snapshot.manifest.map(x=>[x.path,x]));
 for(const op of ops){if(op.type==='delete'){expected.delete(op.path);manifest.delete(op.path);}else{const sha=gitBlobSHA(op.content);expected.set(op.path,op.mode+':blob:'+sha);manifest.set(op.path,{path:op.path,sha,mode:op.mode,size:op.size});}}
 const actual=new Map(b.tree.filter(x=>x.type!=='tree').map(x=>[x.path,fingerprint(x)]));
 if(expected.size!==actual.size||[...expected].some(([path,value])=>actual.get(path)!==value))throw err('Interrupted remote commit did not match the proposed changes. Local files are safe.',409);
 return {...resultReceipt(snapshot,snapshot.repo,work,head.head,head.tree,manifest,owner),recovered:true};
}
export async function commitRepository({snapshot,changes,message,operationId,token,owner,fetchImpl=fetch}){
 if(!token||!verifySnapshot(snapshot,owner)||!snapshot.writable)throw err('Reconnect GitHub and import this repository with write permission.',403);
 const repo=snapshot.repo,detail=await ghJSON(rp(repo),token,{},fetchImpl);
 if(detail.permissions?.push!==true||String(detail.full_name).toLowerCase()!==repo.toLowerCase()||!(await githubRepos(token,fetchImpl)).some(r=>r.repo.toLowerCase()===repo.toLowerCase()&&r.writable))throw err('Your GitHub App installation does not grant write permission for this repository.',403);
 if(typeof operationId!=='string'||!/^[a-f0-9]{32}$/.test(operationId))throw err('Missing or invalid secure commit operation ID.');
 const ops=validateChanges(changes,snapshot),newWork='qc-studio/'+operationId;
 let work=snapshot.branch.startsWith('qc-studio/')?snapshot.branch:newWork;
 let branchHead=await repoHead(repo,work,token,fetchImpl,true);
 if(!branchHead&&work===snapshot.branch){
  // GitHub commonly deletes a merged PR's head branch. Continue only when
  // the original target branch contains the exact entire verified tree,
  // including omitted/protected files. Never silently rebase divergent work.
  if(snapshot.baseBranch===snapshot.branch||newWork===snapshot.branch||newWork===snapshot.baseBranch)throw err('The work branch no longer exists. Import the latest base branch; local changes are safe.',409);
  const mergedBase=await repoHead(repo,snapshot.baseBranch,token,fetchImpl);
  if(mergedBase.tree!==snapshot.tree)throw err('The work branch was removed and the base branch has different files. Import and review the latest base; local changes are safe.',409);
  // Internal replacement of an already verified snapshot: identical tree,
  // current base commit as parent, and the same stable retry operation ID.
  snapshot={...snapshot,branch:snapshot.baseBranch,head:mergedBase.head};
  work=newWork;
  branchHead=await repoHead(repo,work,token,fetchImpl,true);
 }
 if(branchHead&&(work!==snapshot.branch||branchHead.head!==snapshot.head))return recoverCommit({snapshot,ops,work,head:branchHead,operationId,token,owner,fetchImpl});
 const current=work===snapshot.branch?branchHead:await repoHead(repo,snapshot.branch,token,fetchImpl);
 if(current.head!==snapshot.head||current.tree!==snapshot.tree)throw err('Remote branch changed. Import its latest version before committing; local changes were preserved.',409);
 const currentTree=await ghJSON(rp(repo)+'/git/trees/'+current.tree+'?recursive=1',token,{},fetchImpl);
 if(currentTree.truncated||!Array.isArray(currentTree.tree))throw err('Could not verify the current remote tree.',409);
 const remote=new Map(currentTree.tree.map(x=>[x.path,x])),base=new Map(snapshot.manifest.map(x=>[x.path,x]));
 for(const op of ops){const found=remote.get(op.path),known=base.get(op.path);
   if(known&&(!found||found.sha!==known.sha||found.mode!==known.mode||found.type!=='blob'))throw err('Remote file changed: '+op.path,409);
   if(!known&&found)throw err('Cannot overwrite a remote file omitted from the import: '+op.path,409);
 }
 const treeElements=[],newManifest=new Map(base);
 // Bounded concurrency avoids serial network latency without flooding GitHub.
 for(let offset=0;offset<ops.length;offset+=5){
  const batch=await Promise.all(ops.slice(offset,offset+5).map(async op=>{
    if(op.type==='delete')return {op,sha:null};
    const blob=await ghJSON(rp(repo)+'/git/blobs',token,{method:'POST',body:JSON.stringify({content:Buffer.from(op.content).toString('base64'),encoding:'base64'})},fetchImpl);
    if(!validSHA(blob.sha)||blob.sha!==gitBlobSHA(op.content))throw err('GitHub did not return a matching file SHA.',502);
    return {op,sha:blob.sha};
  }));
  for(const {op,sha} of batch){treeElements.push({path:op.path,mode:op.mode,type:'blob',sha});if(sha===null)newManifest.delete(op.path);else newManifest.set(op.path,{path:op.path,sha,mode:op.mode,size:op.size});}
 }
 if(newManifest.size>LIMITS.files||[...newManifest.values()].reduce((n,x)=>n+x.size,0)>LIMITS.textBytes)throw err('Project exceeds import limits.',413);
 const tree=await ghJSON(rp(repo)+'/git/trees',token,{method:'POST',body:JSON.stringify({base_tree:current.tree,tree:treeElements})},fetchImpl);
 if(!validSHA(tree.sha))throw err('Invalid GitHub tree result.',502);
 const msg=(String(message||'Quantum Studio update').trim().slice(0,110)||'Quantum Studio update')+' [QC-STUDIO:'+operationId+']';
 const commit=await ghJSON(rp(repo)+'/git/commits',token,{method:'POST',body:JSON.stringify({message:msg,tree:tree.sha,parents:[current.head]})},fetchImpl);
 if(!validSHA(commit.sha))throw err('Invalid GitHub commit result.',502);
 const recheck=await repoHead(repo,snapshot.branch,token,fetchImpl);
 if(recheck.head!==current.head)throw err('Remote branch changed while committing. No ref was updated. Local edits remain saved.',409);
 if(work===snapshot.branch)await ghJSON(rp(repo)+'/git/refs/heads/'+epath(work),token,{method:'PATCH',body:JSON.stringify({sha:commit.sha,force:false})},fetchImpl);
 else await ghJSON(rp(repo)+'/git/refs',token,{method:'POST',body:JSON.stringify({ref:'refs/heads/'+work,sha:commit.sha})},fetchImpl);
 const verified=await repoHead(repo,work,token,fetchImpl);if(verified.head!==commit.sha||verified.tree!==tree.sha)throw err('GitHub commit result could not be verified. Refresh the repository before retrying.',409);
 return resultReceipt(snapshot,repo,work,commit.sha,tree.sha,newManifest,owner);
}
export async function githubUser(token,fetchImpl=fetch){const u=await ghJSON('/user',token,{},fetchImpl);if(!u?.id||typeof u.login!=='string')throw err('GitHub user could not be verified.',401);return {login:u.login,id:u.id};}
export async function githubRepos(token,fetchImpl=fetch){
 const result=await ghJSON('/user/installations?per_page=20',token,{},fetchImpl),list=[];
 for(const i of (result.installations||[]).slice(0,10)){
  if(!Number.isSafeInteger(i.id))continue;
  const group=await ghJSON('/user/installations/'+i.id+'/repositories?per_page=100',token,{},fetchImpl);
  for(const r of group.repositories||[]){try{list.push({repo:repoName(r.full_name),private:!!r.private,branch:r.default_branch,writable:r.permissions?.push===true});}catch{}if(list.length>=100)return list;}
 }
 return list;
}

// Read only the linked revision. Never forward upstream URLs or credentials.
export async function deploymentReport({snapshot,owner,token,fetchImpl=fetch}){
 if(!verifySnapshot(snapshot,owner))throw err('Reconnect or reimport this GitHub snapshot.',403);
 const {repo,branch,head}=snapshot;
 const remote=await repoHead(repo,branch,token,fetchImpl);
 if(remote.head!==head)return {current:false,head:remote.head};
 const meta=await ghJSON(rp(repo),token,{},fetchImpl);
 const report={current:true,head,publicDefault:meta.private===false&&meta.default_branch===branch,deployments:[]};
 try{
  const rows=await ghJSON(rp(repo)+'/deployments?sha='+head+'&per_page=3',token,{},fetchImpl);
  if(!Array.isArray(rows))throw err('Invalid deployment list.',502);
  for(const row of rows.slice(0,3)){
   if(row.sha!==head||!Number.isSafeInteger(row.id)||row.id<=0)continue;
   const statuses=await ghJSON(rp(repo)+'/deployments/'+row.id+'/statuses?per_page=1',token,{},fetchImpl);
   const state=statuses?.[0]?.state;
   report.deployments.push({environment:String(row.environment||'Deployment').slice(0,80),
    state:['success','failure','error','inactive','queued','pending','in_progress'].includes(state)?state:'unknown'});
  }
 }catch{report.unavailable=true;}
 return report;
}

// Read-only repository workspace overview. The account-bound signed import
// snapshot is mandatory; never accept an arbitrary repo, ref, or upstream URL.
export async function repositoryOverview({snapshot,owner,token,fetchImpl=fetch}){
 if(!verifySnapshot(snapshot,owner))throw err('Reconnect or reimport this GitHub snapshot.',403);
 const {repo,branch,baseBranch,head}=snapshot;
 const meta=await ghJSON(rp(repo),token,{},fetchImpl);
 if(typeof meta.full_name!=='string'||meta.full_name.toLowerCase()!==repo.toLowerCase())throw err('Repository identity mismatch.',502);
 if(meta.private&&!token)throw err('Connect GitHub to view this private repository.',403);
 const remote=await repoHead(repo,branch,token,fetchImpl,true);
 const qp=(args)=>new URLSearchParams(args).toString();
 const report={repo,branch,baseBranch,linkedHead:head,remoteHead:remote?.head||null,
  current:remote?.head===head&&remote?.tree===snapshot.tree,
  defaultBranch:validBranch(meta.default_branch)?meta.default_branch:null,
  branches:[],commits:[],pullRequests:[],unavailable:[]};
 const paths=[
  ['branches',rp(repo)+'/branches?per_page=20'],
  ['commits',rp(repo)+'/commits?'+qp({sha:head,per_page:'10'})],
 ];
 if(branch!==baseBranch)paths.push(['pullRequests',rp(repo)+'/pulls?'+qp({state:'all',head:repo.split('/')[0]+':'+branch,base:baseBranch,sort:'updated',direction:'desc',per_page:'5'})]);
 const results=await Promise.allSettled(paths.map(([,url])=>ghJSON(url,token,{},fetchImpl)));
 for(let i=0;i<results.length;i++){
  const [key]=paths[i],row=results[i];
  if(row.status!=='fulfilled'||!Array.isArray(row.value)){report.unavailable.push(key);continue;}
  if(key==='branches')report.branches=row.value.slice(0,20).filter(x=>validBranch(x?.name)&&validSHA(x?.commit?.sha)).map(x=>({name:x.name,head:x.commit.sha,protected:x.protected===true}));
  if(key==='commits')report.commits=row.value.slice(0,10).filter(x=>validSHA(x?.sha)).map(x=>({sha:x.sha,message:String(x?.commit?.message||'Commit').split(/\r?\n/)[0].slice(0,180),date:typeof x?.commit?.committer?.date==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(x.commit.committer.date)?x.commit.committer.date:null}));
  if(key==='pullRequests')report.pullRequests=row.value.slice(0,5).filter(x=>Number.isSafeInteger(x?.number)&&x.number>0&&x?.head?.ref===branch&&x?.base?.ref===baseBranch&&x?.head?.repo?.full_name?.toLowerCase()===repo.toLowerCase()&&x?.base?.repo?.full_name?.toLowerCase()===repo.toLowerCase()).map(x=>({number:x.number,title:String(x.title||'Pull request').slice(0,180),state:x.merged_at?'merged':x.state==='open'?(x.draft?'draft':'open'):'closed'}));
 }
 return report;
}

// Explicit main publication: review an exact, owner-bound plan and update
// main only as a non-force fast-forward. The ordinary AI commit path never
// reaches this function. No branch is merged, rebased or deleted implicitly.
async function assertPublishAccess(snapshot,owner,token,fetchImpl){
 if(!token||!verifySnapshot(snapshot,owner)||!snapshot.writable||snapshot.baseBranch!=='main'||
   !(snapshot.branch==='main'||/^qc-studio\/[a-f0-9]{32}$/.test(snapshot.branch)))throw err('Import main with write permission or use its Studio work branch.',403);
 const detail=await ghJSON(rp(snapshot.repo),token,{},fetchImpl);
 if(detail.permissions?.push!==true||String(detail.full_name).toLowerCase()!==snapshot.repo.toLowerCase()||!(await githubRepos(token,fetchImpl)).some(r=>r.repo.toLowerCase()===snapshot.repo.toLowerCase()&&r.writable))throw err('Your GitHub App does not authorize publishing this repository.',403);
}
const publishCredential=text=>/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|rl_[A-Za-z0-9_-]{24,}|tvly-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{15,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Za-z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/.test(text);
function publishOps(changes,snapshot){
 const ops=Array.isArray(changes)&&changes.length===0?[]:validateChanges(changes,snapshot);
 for(const op of ops)if(op.type==='write'&&publishCredential(op.content))throw err('A potential credential was detected in '+op.path+'. Move secrets out of source before publishing.',409);
 return ops;
}
const planDigest=(snapshot,mainHead,mainTree,ops,owner)=>createHmac('sha256',hkey()).update(JSON.stringify(['qc-publish-v1',owner,snapshot.signature,mainHead,mainTree,ops.map(op=>[op.type,op.path,op.mode,op.type==='write'?gitBlobSHA(op.content):null])])).digest('hex');
async function publishTree(repo,tree,token,fetchImpl){
 const result=await ghJSON(rp(repo)+'/git/trees/'+tree+'?recursive=1',token,{},fetchImpl);
 if(result.truncated||!Array.isArray(result.tree)||result.tree.length>20000)throw err('Could not verify the complete remote tree.',409);
 const entries=new Map();
 for(const row of result.tree){if(row.type==='tree')continue;if(typeof row.path!=='string'||entries.has(row.path)||!validSHA(row.sha))throw err('Invalid remote tree.',502);entries.set(row.path,row);}
 return entries;
}
const publishFingerprint=row=>row?row.mode+':'+row.type+':'+row.sha:'';
const publishSafeRow=row=>!row||row.type==='blob'&&['100644','100755'].includes(row.mode)&&Number.isSafeInteger(row.size)&&row.size>=0&&row.size<=LIMITS.fileBytes;
async function inspectPublish(snapshot,ops,token,fetchImpl,main){
 const repo=snapshot.repo,source=snapshot.branch==='main'?main:await repoHead(repo,snapshot.branch,token,fetchImpl);
 if(source.head!==snapshot.head||source.tree!==snapshot.tree)throw err('Linked source branch changed. Import and review the latest revision. Local changes are safe.',409);
 if(main.head!==source.head){
  const compare=await ghJSON(rp(repo)+'/compare/'+main.head+'...'+source.head+'?per_page=1',token,{},fetchImpl);
  if(compare.status!=='ahead'||compare.behind_by!==0||compare.base_commit?.sha!==main.head||compare.merge_base_commit?.sha!==main.head)throw err('Main and the work branch diverged. Review and merge using a GitHub pull request; local files remain safe.',409);
 }
 const sourceTree=await publishTree(repo,source.tree,token,fetchImpl),mainTree=main.tree===source.tree?sourceTree:await publishTree(repo,main.tree,token,fetchImpl);
 const linked=new Map(snapshot.manifest.map(x=>[x.path,x]));
 // All differences already committed on the work branch are examined,
 // including omitted files, modes, symlinks and submodules.
 for(const path of new Set([...sourceTree.keys(),...mainTree.keys()])){
  const a=mainTree.get(path),b=sourceTree.get(path);
  if(publishFingerprint(a)===publishFingerprint(b))continue;
  if(!safeTrackedPath(path)||!publishSafeRow(a)||!publishSafeRow(b)||b&&(!linked.has(path)||linked.get(path).sha!==b.sha||linked.get(path).mode!==b.mode))
    throw err('Work branch includes protected or unsupported remote changes. Use a reviewed GitHub pull request.',409);
 }
 const projected=new Map(sourceTree);
 for(const op of ops){
  const found=sourceTree.get(op.path),known=linked.get(op.path);
  if(known&&(!found||found.sha!==known.sha||found.mode!==known.mode||found.type!=='blob')||!known&&found)throw err('Cannot overwrite an omitted or changed remote file: '+op.path,409);
  if(op.type==='delete')projected.delete(op.path);
  else projected.set(op.path,{path:op.path,mode:op.mode,type:'blob',sha:gitBlobSHA(op.content),size:op.size});
 }
 const paths=[];
 for(const path of new Set([...mainTree.keys(),...projected.keys()])){
  const a=mainTree.get(path),b=projected.get(path);
  if(publishFingerprint(a)!==publishFingerprint(b))paths.push({path,type:!a?'create':!b?'delete':'update'});
 }
 if(!paths.length&&main.head===source.head)throw err('No changes to publish.');
 if(paths.length>LIMITS.changes)throw err('Too many files differ from main. Use a reviewed GitHub pull request.',413);
 return {source,paths};
}
export async function publicationPlan({snapshot,changes,owner,token,fetchImpl=fetch}){
 await assertPublishAccess(snapshot,owner,token,fetchImpl);
 const ops=publishOps(changes,snapshot),main=await repoHead(snapshot.repo,'main',token,fetchImpl);
 const {paths}=await inspectPublish(snapshot,ops,token,fetchImpl,main);
 return {repo:snapshot.repo,sourceBranch:snapshot.branch,sourceHead:snapshot.head,mainHead:main.head,mainTree:main.tree,paths,
  signature:planDigest(snapshot,main.head,main.tree,ops,owner)};
}
function publishedReceipt(snapshot,head,tree,manifest,owner,recovered=false){
 const receipt=resultReceipt(snapshot,snapshot.repo,'main',head,tree,manifest,owner);
 return {...receipt,published:true,recovered,compareUrl:null};
}
export async function publishRepository({snapshot,changes,plan,operationId,owner,token,fetchImpl=fetch}){
 await assertPublishAccess(snapshot,owner,token,fetchImpl);
 const ops=publishOps(changes,snapshot);
 if(!plan||!validSHA(plan.mainHead)||!validSHA(plan.mainTree)||typeof plan.signature!=='string'||!/^[a-f0-9]{64}$/.test(plan.signature)||
   !timingSafeEqual(Buffer.from(plan.signature),Buffer.from(planDigest(snapshot,plan.mainHead,plan.mainTree,ops,owner))))throw err('Review publication again. The signed plan does not match these files.',403);
 if(typeof operationId!=='string'||!/^[a-f0-9]{32}$/.test(operationId))throw err('Invalid publish operation ID.');
 const repo=snapshot.repo,main=await repoHead(repo,'main',token,fetchImpl);
 if(main.head!==plan.mainHead||main.tree!==plan.mainTree){
  if(!ops.length&&main.head===snapshot.head&&main.tree===snapshot.tree)return publishedReceipt(snapshot,main.head,main.tree,new Map(snapshot.manifest.map(x=>[x.path,x])),owner,true);
  if(ops.length){
   try{const recovered=await recoverCommit({snapshot,ops,work:'main',head:main,operationId,token,owner,fetchImpl});return {...recovered,published:true,compareUrl:null};}catch{}
  }
  throw err('Main changed since review. No new changes were published. Import the latest main or review a pull request.',409);
 }
 const {source}=await inspectPublish(snapshot,ops,token,fetchImpl,main);
 const manifest=new Map(snapshot.manifest.map(x=>[x.path,x]));
 let head=source.head,tree=source.tree;
 if(ops.length){
  const elements=[];
  for(let offset=0;offset<ops.length;offset+=5){
   const batch=await Promise.all(ops.slice(offset,offset+5).map(async op=>{
    if(op.type==='delete')return {op,sha:null};
    const blob=await ghJSON(rp(repo)+'/git/blobs',token,{method:'POST',body:JSON.stringify({content:Buffer.from(op.content).toString('base64'),encoding:'base64'})},fetchImpl);
    if(blob.sha!==gitBlobSHA(op.content))throw err('GitHub returned an unexpected blob SHA.',502);
    return {op,sha:blob.sha};
   }));
   for(const {op,sha} of batch){elements.push({path:op.path,mode:op.mode,type:'blob',sha});if(!sha)manifest.delete(op.path);else manifest.set(op.path,{path:op.path,mode:op.mode,sha,size:op.size});}
  }
  if(!manifest.size||manifest.size>LIMITS.files||[...manifest.values()].reduce((n,e)=>n+e.size,0)>LIMITS.textBytes)throw err('Project exceeds safe workspace limits.',413);
  const createdTree=await ghJSON(rp(repo)+'/git/trees',token,{method:'POST',body:JSON.stringify({base_tree:source.tree,tree:elements})},fetchImpl);
  if(!validSHA(createdTree.sha))throw err('GitHub returned an invalid tree.',502);
  tree=createdTree.sha;
  const commit=await ghJSON(rp(repo)+'/git/commits',token,{method:'POST',body:JSON.stringify({message:'Quantum Studio reviewed main publication [QC-STUDIO:'+operationId+']',tree,parents:[source.head]})},fetchImpl);
  if(!validSHA(commit.sha))throw err('GitHub returned an invalid commit.',502);head=commit.sha;
 }
 // Recheck both refs immediately before the atomic update. GitHub's non-force
 // update is the final race/branch protection barrier.
 const latestMain=await repoHead(repo,'main',token,fetchImpl);
 if(latestMain.head!==main.head||latestMain.tree!==main.tree)throw err('Main changed during publication. No ref was updated.',409);
 if(snapshot.branch!=='main'){
  const latestSource=await repoHead(repo,snapshot.branch,token,fetchImpl);
  if(latestSource.head!==source.head||latestSource.tree!==source.tree)throw err('Work branch changed during publication. No ref was updated.',409);
 }
 try{await ghJSON(rp(repo)+'/git/refs/heads/main',token,{method:'PATCH',body:JSON.stringify({sha:head,force:false})},fetchImpl);}
 catch(error){if([403,409].includes(error.status))throw err('GitHub refused the main update (permissions, branch protection, or conflict). Use a pull request. Local files are safe.',error.status);throw error;}
 const verified=await repoHead(repo,'main',token,fetchImpl);
 if(verified.head!==head||verified.tree!==tree)throw err('Could not verify the publication receipt. Resume the same operation; local files remain safe.',409);
 return publishedReceipt(snapshot,head,tree,manifest,owner);
}

// Commit-specific Vercel status as reported by GitHub. This is deliberately
// distinct from the direct Vercel installation's authoritative deployment API.
export async function githubVercelStatus({snapshot,owner,token,fetchImpl=fetch}){
 if(!verifySnapshot(snapshot,owner))throw err('Reconnect or reimport this GitHub snapshot.',403);
 const {repo,head}=snapshot;
 const meta=await ghJSON(rp(repo),token,{},fetchImpl);
 if(String(meta.full_name).toLowerCase()!==repo.toLowerCase()||meta.private&&!token)throw err('Repository access unavailable.',403);
 const results=await Promise.allSettled([
  ghJSON(rp(repo)+'/commits/'+head+'/status?per_page=20',token,{},fetchImpl),
  ghJSON(rp(repo)+'/commits/'+head+'/check-runs?filter=latest&per_page=20',token,{},fetchImpl),
  ghJSON(rp(repo)+'/deployments?sha='+head+'&per_page=3',token,{},fetchImpl)
 ]);
 const reports=[],unavailable=[];
 const clean=s=>String(s||'Vercel').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,100);
 const isVercel=s=>typeof s==='string'&&/^vercel(?:$|\s*[-:—])/i.test(s);
 const combined=results[0];
 if(combined.status==='fulfilled'&&combined.value?.sha===head&&Array.isArray(combined.value.statuses)){
  for(const row of combined.value.statuses.slice(0,20))if(isVercel(row?.context)&&['pending','success','failure','error'].includes(row.state)&&!reports.some(x=>x.name===row.context))
   reports.push({name:clean(row.context),state:row.state==='success'?'READY':row.state==='pending'?'PENDING':'FAILED',source:'GitHub commit status'});
 }else unavailable.push('commit statuses');
 const checks=results[1];
 if(checks.status==='fulfilled'&&Array.isArray(checks.value?.check_runs)){
  for(const row of checks.value.check_runs.slice(0,20))if(row?.head_sha===head&&row?.app?.slug==='vercel'){
   const state=row.status==='queued'?'QUEUED':row.status==='in_progress'?'BUILDING':row.status==='completed'?(row.conclusion==='success'?'READY':row.conclusion==='cancelled'?'CANCELED':['failure','timed_out','action_required'].includes(row.conclusion)?'FAILED':'UNKNOWN'):'UNKNOWN';
   reports.push({name:clean(row.name),state,source:'GitHub check run'});
  }
 }else unavailable.push('check runs');
 const deployments=results[2];
 if(deployments.status==='fulfilled'&&Array.isArray(deployments.value)){
  for(const d of deployments.value.slice(0,3)){
   if(d?.sha!==head||!Number.isSafeInteger(d.id)||d.id<=0||!(d?.creator?.login==='vercel[bot]'||d?.performed_via_github_app?.slug==='vercel'))continue;
   try{
    const list=await ghJSON(rp(repo)+'/deployments/'+d.id+'/statuses?per_page=1',token,{},fetchImpl),state=list?.[0]?.state;
    const mapped=state==='success'?'READY':state==='in_progress'?'BUILDING':state==='queued'?'QUEUED':state==='pending'?'PENDING':['failure','error'].includes(state)?'FAILED':'UNKNOWN';
    reports.push({name:clean(d.environment||'Vercel deployment'),state:mapped,source:'GitHub deployment status'});
   }catch{if(!unavailable.includes('deployments'))unavailable.push('deployments');}
  }
 }else unavailable.push('deployments');
 return {head,reports:reports.slice(0,30),unavailable};
}

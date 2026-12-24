import { Readable, Writable } from 'node:stream';
import { HttpError, endpointIdentity, consumeRateLimit, safeError } from './endpoint-security.js';
import {validateBackendProbe,BACKEND_LAUNCHER_SOURCE,parseBackendProbe} from './studio-http-probe.js';

export const RUN_LIMITS=Object.freeze({files:30,bytes:180000,fileBytes:80000,stdinBytes:4000,outputBytes:16000,userDaily:3,globalDaily:12,executionMs:8000,sessionMs:30000});
const IMAGE='vercel/sandbox/universal@sha256:839b03a57b75a364d69aa3c13f26a7f48205eac8c7d436f50c7296b11f87f622';
const WORK='/vercel/qc-workspace';
const extension=/\.(?:js|mjs|cjs|py|json|txt|csv|md|html?|css|xml|ya?ml|toml)$/i;
const BLOCKED_SEGMENT=/^(?:node_modules|credentials?[^/]*|secrets?[^/]*|service[-_]?account[^/]*|id_[^/]+)$/i;
const protectedText=/\b(?:rl_[A-Za-z0-9_-]{24,}|tvly-[A-Za-z0-9_-]{20,})|\bBearer[ \t]+[A-Za-z0-9._~+/-]{20,}={0,2}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{15,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|(?:api[_ -]?key|secret|password|access[_ -]?token|refresh[_ -]?token|authorization|private[_ -]?key)\s*["']?\s*[:=]\s*["']?[^\s"'{},;]{8,}/i;
export function runnerPath(path){
 return typeof path==='string'&&path.length<=180&&!/[\x00-\x1f\x7f]/.test(path)&&extension.test(path)&&path.split('/').length<=10&&path.split('/').every(seg=>/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,79}$/.test(seg)&&!BLOCKED_SEGMENT.test(seg))&&!protectedText.test(path);
}
export function validateRun(body){
 if(!body||!['node','python'].includes(body.runtime)||!runnerPath(body.entry)||!Array.isArray(body.files)||body.files.length<1||body.files.length>RUN_LIMITS.files)throw new HttpError(400,'Choose node or python and an eligible local file.');
 if(!(body.runtime==='node'?/\.(?:js|mjs|cjs)$/i:/\.py$/i).test(body.entry))throw new HttpError(400,'The selected file does not match the runtime.');
 const seen=new Set(),files=[];let bytes=0;
 for(const f of body.files){
  if(!f||!runnerPath(f.path)||seen.has(f.path)||typeof f.content!=='string'||protectedText.test(f.content))throw new HttpError(400,'Unsafe, duplicate, or protected file. Review the selected files.');
  const size=Buffer.byteLength(f.content);bytes+=size;
  if(size>RUN_LIMITS.fileBytes||bytes>RUN_LIMITS.bytes)throw new HttpError(413,'Run input exceeds the free execution limits.');
  seen.add(f.path);files.push({path:f.path,content:f.content});
 }
 if(!seen.has(body.entry))throw new HttpError(400,'Entry file was not included.');
 for(const path of seen)if(path.split('/').some((_,i,parts)=>i<parts.length-1&&seen.has(parts.slice(0,i+1).join('/'))))throw new HttpError(400,'A file conflicts with a directory path.');
 const mode=body.mode??'script';
 if(!['script','backend'].includes(mode)||mode==='script'&&body.probe!==undefined)throw new HttpError(400,'Choose script or backend test mode.');
 const stdin=body.stdin??'';
 if(typeof stdin!=='string'||Buffer.byteLength(stdin)>RUN_LIMITS.stdinBytes||protectedText.test(stdin))throw new HttpError(400,'Input is too large or contains protected data.');
 if(mode==='backend'){
  if(stdin!=='')throw new HttpError(400,'Backend tests use an HTTP request, not standard input.');
  let probe;try{probe=validateBackendProbe(body.probe,{protectedText});}catch(error){throw new HttpError(400,error.message||'Invalid backend request.');}
  return {runtime:body.runtime,entry:body.entry,files,stdin,mode,probe};
 }
 return {runtime:body.runtime,entry:body.entry,files,stdin};
}
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function executeStudioRun(input,{create=async opts=>{const {Sandbox}=await import('@vercel/sandbox');return Sandbox.create(opts)},signal}={}){
 const controller=new AbortController();
 let sandbox,executionTimer,reason='',stdout=[],stderr=[],count=0,exitCode=null,result,cleanupConfirmed=false;
 const cancel=()=>{reason||='stopped';controller.abort()};
 signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 const deadline=setTimeout(()=>{reason||='timeout';controller.abort()},25000);
 const capture=collection=>new Writable({write(chunk,encoding,cb){
  const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk,encoding);
  const remain=Math.max(0,RUN_LIMITS.outputBytes-count);
  if(remain)collection.push(data.subarray(0,remain));
  count+=Math.min(remain,data.length);
  if(data.length>remain){reason||='output_limit';controller.abort()}
  cb();
 }});
 const out=capture(stdout),err=capture(stderr);
 try{
  if(controller.signal.aborted)throw Error('cancelled');
  sandbox=await create({image:IMAGE,persistent:false,networkPolicy:'deny-all',ports:[],resources:{vcpus:1},timeout:RUN_LIMITS.sessionMs,region:'iad1',env:{},tags:{purpose:'quantum-studio-terminal'},signal:controller.signal});
  // SDK 5.4.1 exposes currentSession() as a method, not a property. Fail
  // closed if route metadata cannot prove there are no exposed ports.
  const sessionInfo=typeof sandbox.currentSession==='function'?sandbox.currentSession():sandbox.currentSession;
  if(sandbox.persistent!==false||sandbox.networkPolicy!=='deny-all'||sessionInfo?.networkPolicy!=null&&sessionInfo.networkPolicy!=='deny-all'||!Array.isArray(sessionInfo?.routes)||sessionInfo.routes.length!==0||Object.keys(sandbox.mounts||{}).length||Object.keys(sandbox.credentials||{}).length)throw Error('Unsafe runtime configuration');
  await sandbox.writeFiles(input.files.map(f=>({path:WORK+'/'+f.path,content:Buffer.from(f.content),mode:0o600})),{signal:controller.signal});
  executionTimer=setTimeout(()=>{reason||="timeout";controller.abort()},RUN_LIMITS.executionMs);
  const backend=input.mode==='backend';
  const command=await sandbox.runCommand({cmd:backend||input.runtime==='node'?'node':'python3',args:backend?['--input-type=commonjs','-e',BACKEND_LAUNCHER_SOURCE,'--',JSON.stringify({runtime:input.runtime,entry:input.entry,probe:input.probe})]:input.runtime==='node'?['--',WORK+'/'+input.entry]:['-E','-B',WORK+'/'+input.entry],cwd:WORK,sudo:false,stdin:Readable.from([Buffer.from(input.stdin)]),stdout:out,stderr:err,timeoutMs:RUN_LIMITS.executionMs,signal:controller.signal});
  exitCode=Number.isInteger(command.exitCode)?command.exitCode:null;
  if(!reason&&exitCode===null)reason='interrupted';
  result={state:reason||'exited',exitCode:reason?null:exitCode};
 }catch(error){
  if(reason)result={state:reason,exitCode:null};
  else if(sandbox){result={state:'interrupted',exitCode:null};}
  else {
   const status=error?.statusCode??error?.status??error?.response?.status;
   if(status===402||status===429)throw new HttpError(429,'Shared free runtime quota is unavailable. Try later.');
   throw new HttpError(503,'Isolated runtime is temporarily unavailable. Local files are unchanged.');
  }
 }finally{
  clearTimeout(deadline);clearTimeout(executionTimer);signal?.removeEventListener('abort',cancel);
  if(sandbox)try{await sandbox.stop({signal:AbortSignal.timeout(5000)});cleanupConfirmed=true;}catch{/* platform hard session expiry still applies */}
 }
 const normalize=chunks=>Buffer.concat(chunks).toString('utf8').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'');
 if(input.mode==='backend'){
  const parsed=result.state==='exited'&&result.exitCode===0?parseBackendProbe(Buffer.concat(stdout).toString('utf8'),input.probe.expectedStatus):null;
  if(!parsed)return {...(result.state==='exited'?{state:'interrupted',exitCode:null}:result),mode:'backend',stdout:'',stderr:'',backend:null,cleanupConfirmed,outputLimit:RUN_LIMITS.outputBytes};
  return {...result,mode:'backend',...parsed,cleanupConfirmed,outputLimit:RUN_LIMITS.outputBytes};
 }
 return {...result,stdout:normalize(stdout),stderr:normalize(stderr),cleanupConfirmed,outputLimit:RUN_LIMITS.outputBytes};
}
export async function handleStudioRun(req,body,deps={}){
 // Browser applications cannot run code as a guest or cross-origin.
 const origin=req.headers.get('origin');
 if(origin&&origin!==new URL(req.url).origin)return json({error:'Request not allowed.'},403);
 if(!(deps.enabled??(process.env.STUDIO_TERMINAL_ENABLED==='1')))return json({error:'Isolated terminal is not enabled for this deployment.'},503);
 try{
  const input=validateRun(body);
  const identity=await (deps.identity||endpointIdentity)(req,null,{guestAllowed:false,anonymousAllowed:false});
  const rate=deps.rate||consumeRateLimit;
  await rate(req,identity,'studio_run',RUN_LIMITS.userDaily);
  await rate(req,{kind:'user',id:'qc-studio-runtime-global-v1'},'studio_run_global',RUN_LIMITS.globalDaily);
  const result=await (deps.execute||executeStudioRun)(input,{signal:req.signal});
  return json(result);
 }catch(error){const e=safeError(error);return json({error:e.message},e.status)}
}

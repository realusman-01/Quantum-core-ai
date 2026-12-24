// This trusted launcher runs INSIDE the existing ephemeral microVM only. It is
// not a host-side sandbox, public proxy, or production server. The project
// process receives a fixed loopback bind hint and no caller credentials.
export const BACKEND_PROBE_LIMITS=Object.freeze({pathChars:200,bodyBytes:4000,responseBytes:4000,logBytes:2000,startupMs:3400,requestMs:2200});
const validStatus=(n)=>Number.isInteger(n)&&n>=100&&n<=599;
export function validateBackendProbe(raw,{protectedText}={}){
 const err=message=>{const e=new Error(message);e.status=400;throw e;};
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==4||!['method','path','body','expectedStatus'].every(k=>Object.hasOwn(raw,k)))err('Choose a valid backend test request.');
 const {method,path,body,expectedStatus}=raw;
 if(!['GET','POST'].includes(method)||typeof path!=='string'||path.length>BACKEND_PROBE_LIMITS.pathChars||!path.startsWith('/')||path.startsWith('//')||/[^A-Za-z0-9_~.\/\-?=&+]/.test(path)||protectedText?.test(path)||!validStatus(expectedStatus))err('Use GET or POST, a local path such as /api/health, and an expected HTTP status from 100–599.');
 if(typeof body!=='string'||Buffer.byteLength(body)>BACKEND_PROBE_LIMITS.bodyBytes||protectedText?.test(body))err('Request input is too large or may contain credentials.');
 if(method==='GET'&&body!=='')err('GET requests do not include a body.');
 if(method==='POST'){
  let parsed;try{parsed=JSON.parse(body);}catch{err('Enter valid synthetic JSON for a POST request.');}
  const stack=[parsed],sensitive=/^(?:authorization|passwords?|passphrases?|credentials?|(?:api|private|secret|access|refresh|client)[_-]?(?:keys?|tokens?|secrets?)|tokens?|secrets?)$/i;
  while(stack.length){const v=stack.pop();if(typeof v==='string'){if(protectedText?.test(v))err('Request JSON may contain credentials.');}else if(v&&typeof v==='object'){for(const [k,val] of Object.entries(v)){if(sensitive.test(k)||protectedText?.test(k))err('Do not include credential fields in backend test JSON.');stack.push(val);}}}
 }
 return {method,path,body,expectedStatus};
}

// Keeping the program self-contained lets the SDK pass it as a fixed argument
// instead of placing a launcher in a project file that could replace it.
// A literal keeps bundlers from rewriting require() calls inside the VM code.
export const BACKEND_LAUNCHER_SOURCE=String.raw`(function backendLauncher(){
 const {spawn}=require('node:child_process'),net=require('node:net'),http=require('node:http'),path=require('node:path');
 const cfg=JSON.parse(process.argv[1]);
 const begin=Date.now(),LOOP='127.0.0.1',responseLimit=4000,logLimit=2000,startupMs=3400,requestMs=2200;
 let child,childDone=false,serverExitCode=null,launchFailed=false,logOverflow=false,closePromise=Promise.resolve();
 const stdout=[],stderr=[];let outN=0,errN=0;
 const clean=(str,max)=>{
  const value=String(str||'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'');
  let out='',bytes=0;for(const ch of value){const n=Buffer.byteLength(ch);if(bytes+n>max)break;bytes+=n;out+=ch;}return out;
 };
 const kill=()=>{if(!child?.pid)return;try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}};
 const capture=(collection,isError)=>chunk=>{
  const used=isError?errN:outN,remain=Math.max(0,logLimit-used);if(remain)collection.push(chunk.subarray(0,remain));
  if(isError)errN+=Math.min(remain,chunk.length);else outN+=Math.min(remain,chunk.length);
  if(chunk.length>remain){logOverflow=true;kill();}
 };
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const reservePort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,LOOP,()=>{const p=s.address().port;s.close(err=>err?reject(err):resolve(p));});});
 const socketReady=port=>new Promise(resolve=>{const s=net.connect({host:LOOP,port});let done=false;const finish=ok=>{if(done)return;done=true;clearTimeout(timer);s.destroy();resolve(ok);};const timer=setTimeout(()=>finish(false),120);s.once('connect',()=>finish(true));s.once('error',()=>finish(false));});
 const probeOnce=port=>new Promise(resolve=>{
  let request,res,done=false,status=null,mediaType='',n=0;const chunks=[];
  const finish=state=>{if(done)return;done=true;clearTimeout(timer);if(state!=='responded'){res?.destroy();request?.destroy();}resolve({state,status,contentType:mediaType,body:clean(Buffer.concat(chunks).toString('utf8'),responseLimit)});};
  const timer=setTimeout(()=>finish('request_timeout'),requestMs);
  const body=cfg.probe.body,headers={'User-Agent':'Quantum Studio local backend test','Connection':'close'};
  if(cfg.probe.method==='POST'){headers['Content-Type']='application/json';headers['Content-Length']=Buffer.byteLength(body);}
  try{
   // Fixed literal destination and port selected inside this microVM. No DNS,
   // caller-supplied headers, TLS, cross-origin requests, or redirect following.
   request=http.request({hostname:LOOP,port,path:cfg.probe.path,method:cfg.probe.method,headers,agent:false,maxHeaderSize:8192},response=>{
    res=response;status=Number.isInteger(response.statusCode)?response.statusCode:null;
    const type=typeof response.headers['content-type']==='string'?response.headers['content-type'].split(';')[0].trim():'';
    mediaType=type.length<=100&&/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(type)?type:'';
    response.on('data',chunk=>{const remain=Math.max(0,responseLimit-n);if(remain)chunks.push(chunk.subarray(0,remain));n+=Math.min(remain,chunk.length);if(chunk.length>remain)finish('response_limit');});
    response.once('end',()=>finish('responded'));response.once('aborted',()=>finish('interrupted'));response.once('error',()=>finish('interrupted'));
   });
   request.once('error',()=>finish('interrupted'));
   if(cfg.probe.method==='POST')request.end(body);else request.end();
  }catch{finish('interrupted');}
 });
 const run=async()=>{
  let result={state:'interrupted',status:null,contentType:'',body:''};
  try{
   const port=await reservePort(),entry=path.resolve(process.cwd(),cfg.entry),runtime=cfg.runtime==='node'?process.execPath:'python3';
   const args=cfg.runtime==='node'?['--',entry]:['-E','-B','-u',entry];
   // Never inherit credentials or app environment variables. Child can access
   // only the uploaded workspace and microVM, whose egress policy stays deny-all.
   child=spawn(runtime,args,{cwd:process.cwd(),shell:false,detached:true,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH||'/usr/local/bin:/usr/bin:/bin',HOST:LOOP,PORT:String(port),NODE_ENV:'test',LANG:'C.UTF-8',PYTHONUNBUFFERED:'1'}});
   closePromise=new Promise(resolve=>child.once('close',resolve));child.once('error',()=>{launchFailed=true;childDone=true;});child.once('exit',code=>{childDone=true;serverExitCode=Number.isInteger(code)?code:null;});
   child.stdout.on('data',capture(stdout,false));child.stderr.on('data',capture(stderr,true));
   let ready=false;const deadline=Date.now()+startupMs;
   // TCP readiness only, so no duplicate synthetic HTTP requests are sent.
   while(Date.now()<deadline&&!childDone&&!logOverflow&&!ready){ready=await socketReady(port);if(!ready)await sleep(75);}
   if(logOverflow)result.state='log_limit';else if(!ready||launchFailed||childDone)result.state='startup_failed';else result=await probeOnce(port);
   if(logOverflow)result={...result,state:'log_limit'};
  }catch{result.state='interrupted';}
  finally{kill();await Promise.race([closePromise,sleep(200)]);child?.stdout?.destroy();child?.stderr?.destroy();}
  if(logOverflow)result={...result,state:'log_limit'};
  const payload={...result,stdout:clean(Buffer.concat(stdout).toString('utf8'),logLimit),stderr:clean(Buffer.concat(stderr).toString('utf8'),logLimit),durationMs:Math.max(0,Math.min(8000,Date.now()-begin)),serverExitCode};
  // JSON escaping can expand adversarial text; keep the complete envelope under
  // the existing 16 KB sandbox output cap. Text is data, never rendered as HTML.
  while(Buffer.byteLength(JSON.stringify(payload))>15000){if(payload.stdout.length>=payload.stderr.length&&payload.stdout.length>=payload.body.length)payload.stdout=payload.stdout.slice(0,Math.floor(payload.stdout.length*0.8));else if(payload.stderr.length>=payload.body.length)payload.stderr=payload.stderr.slice(0,Math.floor(payload.stderr.length*0.8));else payload.body=payload.body.slice(0,Math.floor(payload.body.length*0.8));payload.state='response_limit';}
  process.stdout.write(JSON.stringify(payload),()=>process.exit(0));
 };
 run().catch(()=>process.exit(1));
})()`;
export function parseBackendProbe(text,expectedStatus){
 try{
  const v=JSON.parse(text);
  if(!v||typeof v!=='object'||Array.isArray(v)||!['responded','startup_failed','request_timeout','response_limit','log_limit','interrupted'].includes(v.state)||v.status!==null&&!validStatus(v.status)||v.state==='responded'&&!validStatus(v.status)||typeof v.contentType!=='string'||v.contentType.length>100||typeof v.body!=='string'||Buffer.byteLength(v.body)>BACKEND_PROBE_LIMITS.responseBytes||typeof v.stdout!=='string'||Buffer.byteLength(v.stdout)>BACKEND_PROBE_LIMITS.logBytes||typeof v.stderr!=='string'||Buffer.byteLength(v.stderr)>BACKEND_PROBE_LIMITS.logBytes||!Number.isInteger(v.durationMs)||v.durationMs<0||v.durationMs>8000||v.serverExitCode!==null&&!Number.isInteger(v.serverExitCode))return null;
  const clean=value=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'');
  return {stdout:clean(v.stdout),stderr:clean(v.stderr),backend:{state:v.state,status:v.status,body:clean(v.body),contentType:clean(v.contentType),durationMs:v.durationMs,serverExitCode:v.serverExitCode,expectedStatus,statusMatch:v.state==='responded'?v.status===expectedStatus:null}};
 }catch{return null;}
}

// Only the pinned parser and this handler are executable in the worker.
// Project text crosses the boundary exclusively as structured message data.
function syntaxWorker(){
  self.onmessage=({data})=>{
    const errors=[];
    for(const {path,source} of data){
      const plugins=[];
      if(/\.(?:[cm]?ts|tsx)$/i.test(path))plugins.push(["typescript",{dts:/\.d\.[cm]?ts$/i.test(path)}]);
      if(!/\.[cm]?ts$/i.test(path))plugins.push("jsx");
      try{
        StudioParser.parse(source,{plugins,sourceType:/\.m[jt]s$/i.test(path)?"module":"unambiguous",attachComment:false});
      }catch(error){
        if(!error.loc)throw error;
        errors.push({path,line:error.loc.line,column:error.loc.column,reason:String(error.reasonCode||"Syntax error").slice(0,100)});
      }
    }
    self.postMessage(errors);
  };
}

let syntaxJob=null;
function finishSyntax(job,message){
  if(!job||syntaxJob!==job)return;
  syntaxJob=null;
  clearTimeout(job.timer);
  job.controller.abort();
  job.worker?.terminate();
  if(job.url)URL.revokeObjectURL(job.url);
  $("syntaxRun").disabled=false;
  $("syntaxStop").disabled=true;
  $("syntaxResult").textContent=message;
}
function stopSyntax(){
  finishSyntax(syntaxJob,"Check stopped.");
}
async function runSyntax(){
  if(syntaxJob||!project)return;
  const job={target:project,controller:new AbortController()};
  syntaxJob=job;
  $("syntaxRun").disabled=true;
  $("syntaxStop").disabled=false;
  $("syntaxResult").textContent="Checking syntax…";
  job.timer=setTimeout(()=>finishSyntax(job,"Timed out after 5 seconds. Check a smaller project."),5000);
  try{
    const inputs=[];
    let bytes=0,skipped=0;
    for(const path of Object.keys(project.files)){
      if(!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)||safeProjectPath(path)!==path||sensitivePath(path)||cloudSensitive(path)){
        skipped++;
        continue;
      }
      const source=path===file?editorGet():project.files[path];
      if(typeof source!=="string"||source.length>200000||inputs.length>=40
        ||(bytes+=new TextEncoder().encode(source).length)>600000){
        finishSyntax(job,"Project exceeds check limits. Up to 40 source files, 200,000 characters each and 600 KB total.");
        return;
      }
      inputs.push({path,source});
    }
    if(!inputs.length)return finishSyntax(job,"No eligible JS, JSX, TS or TSX files.");
    await createSyntaxWorker(job);
    if(syntaxJob!==job)return;
    job.worker.onerror=job.worker.onmessageerror=()=>finishSyntax(job,"Syntax check interrupted. Results unavailable.");
    job.worker.onmessage=({data})=>{
      if(syntaxJob!==job)return;
      if(project!==job.target)return stopSyntax();
      const summary=inputs.length+" checked · "+skipped+" skipped · "+data.length+" syntax errors";
      finishSyntax(job,[summary,...data.map(formatSyntaxError)].join("\n"));
    };
    job.worker.postMessage(inputs);
  }catch{
    finishSyntax(job,"Local parser unavailable or verification failed. Reload and retry.");
  }
}
$("syntaxOpen").onclick=()=>{
  $("syntaxResult").textContent="Ready to check "+project.name;
  $("syntaxDialog").showModal();
};
$("syntaxRun").onclick=runSyntax;
$("syntaxStop").onclick=stopSyntax;
$("syntaxDialog").addEventListener("close",stopSyntax);
window.addEventListener("pagehide",stopSyntax);

function formatSyntaxError(error){
  return error.path+":"+error.line+":"+(error.column+1)+" — "+error.reason;
}
async function createSyntaxWorker(job){
    const response=await fetch("/vendor/studio-parser.js",{credentials:"omit",redirect:"error",signal:job.controller.signal});
    if(!response.ok)throw Error();
    const parser=await response.arrayBuffer();
    const digest=await crypto.subtle.digest("SHA-256",parser);
    const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    if(hex!=="96cda307aafbbf3c59871eb1b274f8d8c2217b52028c9f045dc2ba0d87ffdf7e")throw Error();
    job.controller.signal.throwIfAborted();

    job.url=URL.createObjectURL(new Blob([parser,"\n;(",syntaxWorker.toString(),")();"],{type:"text/javascript"}));
    job.worker=new Worker(job.url);

}
async function checkBuildSyntax(staged,proposal,signal){
  const inputs=[];
  let bytes=0;
  for(const {path,type} of staged.changed){
    if(type==="delete"||!/[.](?:jsx|tsx|[cm]?ts)$/i.test(path))continue;
    const source=staged.next[path];
    if(source.length>200000||inputs.length>=40||(bytes+=new TextEncoder().encode(source).length)>600000)
      throw Error("Syntax check limit reached. Split the Build into smaller edits. No files changed.");
    inputs.push({path,source});
  }
  if(!inputs.length)return staged;
  const job={controller:new AbortController()};
  const cancel=()=>job.controller.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,5000);
  let errors;
  try{
    await createSyntaxWorker(job);
    errors=await new Promise((resolve,reject)=>{
      job.controller.signal.throwIfAborted();
      job.controller.signal.addEventListener("abort",()=>reject(Error()),{once:true});
      job.worker.onerror=job.worker.onmessageerror=()=>reject(Error());
      job.worker.onmessage=event=>resolve(event.data);
      job.worker.postMessage(inputs);
    });
  }catch{
    signal.throwIfAborted();
    throw Error("Local syntax check timed out or could not run. No files changed.");
  }finally{
    clearTimeout(timer);
    signal.removeEventListener("abort",cancel);
    job.worker?.terminate();
    if(job.url)URL.revokeObjectURL(job.url);
  }
  if(errors.length){
    const first=errors[0];
    const failure=Error(formatSyntaxError(first)+". No files changed.");
    const index=proposal.operations.findIndex(op=>normalizeAgentPath(op.path)===first.path);
    const op=proposal.operations[index];
    if(errors.length===1&&op&&!op.additional?.length&&!cloudSensitive(first.path)){
      const operation={type:op.type,path:first.path,content:op.content};
      if(op.type==="replace")operation.find=op.find;
      failure.repairIssue={index,operation,location:{line:first.line,column:first.column}};
    }
    throw failure;
  }
  for(const {path} of inputs){
    const index=staged.verification.indexOf(path+": Not statically verified");
    if(index>=0)staged.verification[index]=path+": syntax checked (no type checking)";
  }
  return staged;
}

// Observe only the existing preview. Never forward page-controlled text to AI.
async function observeBuildPreview(preview){
  await new Promise(resolve=>setTimeout(resolve,650));
  if(activePreview!==preview)return "Preview changed during checks. Review required.";
  if(preview.errors)return "Preview reported errors. Inspect Console, review the diff or undo the Build.";
  if(!preview.loaded)return "Preview load unconfirmed. Inspect Preview before syncing.";
  return "";
}

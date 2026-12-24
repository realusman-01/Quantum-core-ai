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
        errors.push(path+":"+error.loc.line+":"+(error.loc.column+1)+" — "+String(error.reasonCode||"Syntax error").slice(0,100));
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
    const response=await fetch("/vendor/studio-parser.js",{credentials:"omit",redirect:"error",signal:job.controller.signal});
    if(!response.ok)throw Error();
    const parser=await response.arrayBuffer();
    const digest=await crypto.subtle.digest("SHA-256",parser);
    const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    if(hex!=="96cda307aafbbf3c59871eb1b274f8d8c2217b52028c9f045dc2ba0d87ffdf7e")throw Error();
    if(syntaxJob!==job)return;
    if(project!==job.target)return stopSyntax();
    job.url=URL.createObjectURL(new Blob([parser,"\n;(",syntaxWorker.toString(),")();"],{type:"text/javascript"}));
    job.worker=new Worker(job.url);
    job.worker.onerror=job.worker.onmessageerror=()=>finishSyntax(job,"Syntax check interrupted. Results unavailable.");
    job.worker.onmessage=({data})=>{
      if(syntaxJob!==job)return;
      if(project!==job.target)return stopSyntax();
      const summary=inputs.length+" checked · "+skipped+" skipped · "+data.length+" syntax errors";
      finishSyntax(job,[summary,...data].join("\n"));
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

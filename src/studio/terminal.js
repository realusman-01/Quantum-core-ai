// A bounded execution console, not a persistent shell. Project files stay local.
const runPathPattern=/\.(?:js|mjs|cjs|py|json|txt|csv|md|html?|css|xml|ya?ml|toml)$/i;
const runAllowedPath=path=>typeof path==="string"&&path.length<=180&&safeProjectPath(path)===path&&runPathPattern.test(path)&&path.split("/").length<=10&&path.split("/").every(seg=>/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,79}$/.test(seg)&&seg.toLowerCase()!=="node_modules")&&!cloudSensitive(path)&&!cloudCredentialText(path);
const runBytes=text=>new TextEncoder().encode(text).length;
let terminalJob=null,terminalPrepared=null;
function collectTerminal(){
 const command=$("terminalCommand").value.trim(),match=command.match(/^(node|python3?|python)\s+(.+)$/);
 if(!match)throw Error("Enter node file.js or python file.py. Shell commands and package installation are not supported.");
 const runtime=match[1]==="node"?"node":"python",entry=match[2].trim(),stdin=$("terminalInput").value;
 if(!runAllowedPath(entry)||!(runtime==="node"?/\.(?:js|mjs|cjs)$/i:/\.py$/i).test(entry)||!own(project.files,entry))throw Error("Choose an existing eligible entry file for this runtime.");
 if(runBytes(stdin)>4000||cloudCredentialText(stdin))throw Error("Standard input is too large or may contain a credential.");
 const files=[],excluded=[];let bytes=0;
 for(const path of Object.keys(project.files)){
   if(!$("terminalInclude").checked&&path!==entry)continue;
   const content=path===file?editorGet():project.files[path];
   if(!runAllowedPath(path)||typeof content!=="string"||cloudCredentialText(content)){excluded.push(path);continue}
   if(runBytes(content)>80000||files.length>=30||(bytes+=runBytes(content))>180000)throw Error("Run input exceeds 30 files or 180 KB. Uncheck related files to run just the entry file, or use a smaller project.");
   files.push({path,content});
 }
 if(!files.some(f=>f.path===entry))throw Error("Entry file could not be included. Protected files are not sent.");
 return {request:{studioTerminal:true,runtime,entry,files,stdin},excluded,bytes};
}
function refreshTerminal(){
 terminalPrepared=null;
 $("terminalReview").textContent="";
 $("terminalRun").disabled=!!terminalJob;
 if(terminalJob)return;
 try{
   terminalPrepared=collectTerminal();
   const {request,excluded,bytes}=terminalPrepared;
   $("terminalReview").textContent="Will send "+request.files.length+" text file(s), "+Math.ceil(bytes/1000)+" KB:\n"+request.files.map(f=>f.path).join("\n")+(excluded.length?"\n\nExcluded: "+excluded.join(", "):"");
 }catch(error){$("terminalReview").textContent=error.message;$("terminalRun").disabled=true}
}
function finishTerminal(job,message){
 if(!job||terminalJob!==job)return;
 terminalJob=null;
 clearTimeout(job.timer);
 job.controller.abort();
 $("terminalResult").textContent=message;
 $("terminalStop").disabled=true;
 $("terminalCommand").disabled=$("terminalInput").disabled=$("terminalInclude").disabled=false;
 refreshTerminal();
}
function stopTerminal(){
 finishTerminal(terminalJob,"Stop requested. Late results are ignored. The remote environment has a hard 30-second expiry.");
}
async function executeTerminal(){
 if(terminalJob||activeJob||githubBusy||cloudSession)return toast("Wait for the current operation to finish.");
 let prepared;try{prepared=collectTerminal()}catch(e){refreshTerminal();return}
 if(!terminalPrepared||JSON.stringify(prepared)!==JSON.stringify(terminalPrepared)){
   refreshTerminal();$("terminalResult").textContent="Local files changed. Review the file list and run again.";return
 }
 const job={target:project,controller:new AbortController()};
 terminalJob=job;
 $("terminalRun").disabled=true;$("terminalStop").disabled=false;
 $("terminalCommand").disabled=$("terminalInput").disabled=$("terminalInclude").disabled=true;
 $("terminalResult").textContent="Starting a temporary isolated runtime…";
 job.timer=setTimeout(()=>finishTerminal(job,"Request timed out. The isolated environment expires automatically."),40000);
 try{
   const client=window.quantumStudioSupabase;
   if(!client?.auth?.getSession)throw Error("Sign in to Quantum Core to run code.");
   const {data,error}=await client.auth.getSession(),token=data?.session?.access_token;
   if(error||!token)throw Error("Sign in to Quantum Core to run code.");
   if(terminalJob!==job||project!==job.target||!$("terminalDialog").open)return stopTerminal();
   const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(prepared.request),signal:job.controller.signal});
   const result=await response.json();
   if(terminalJob!==job||project!==job.target||!$("terminalDialog").open)return;
   if(!response.ok)throw Error(typeof result.error==="string"?result.error:"Run failed.");
   if(!["exited","timeout","stopped","output_limit","interrupted"].includes(result.state)||typeof result.stdout!=="string"||typeof result.stderr!=="string")throw Error("Run response could not be verified.");
   const status=result.state==="exited"?"Exit code: "+(Number.isInteger(result.exitCode)?result.exitCode:"unavailable"):({timeout:"Time limit reached",stopped:"Stopped",output_limit:"Output limit reached",interrupted:"Execution interrupted"})[result.state];
   finishTerminal(job,status+"\n"+(result.stdout||"")+(result.stderr?"\n[stderr]\n"+result.stderr:"")+"\n"+(result.cleanupConfirmed?"Temporary environment stopped.":"Temporary environment has a hard expiry.")+"\nLocal project files are unchanged.");
 }catch(error){finishTerminal(job,error.message||"Run unavailable. Local files are unchanged.")}
}
$("terminalOpen").onclick=()=>{
 if(activeJob||githubBusy||cloudSession||terminalJob)return toast("Wait for the current operation to finish.");
 const candidate=([file,...Object.keys(project.files)]).find(path=>runAllowedPath(path)&&/\.(?:js|mjs|cjs|py)$/i.test(path));
 $("terminalCommand").value=candidate?(/\.py$/i.test(candidate)?"python ":"node ")+candidate:"";
 $("terminalInput").value="";$("terminalInclude").checked=true;
 $("terminalResult").textContent="Ready. Review the files before starting.";
 $("terminalDialog").showModal();refreshTerminal();
};
$("terminalCommand").oninput=refreshTerminal;
$("terminalInput").oninput=refreshTerminal;
$("terminalInclude").onchange=refreshTerminal;
$("terminalRun").onclick=executeTerminal;
$("terminalStop").onclick=stopTerminal;
$("terminalDialog").addEventListener("close",()=>{stopTerminal();terminalPrepared=null;});
window.addEventListener("pagehide",stopTerminal);

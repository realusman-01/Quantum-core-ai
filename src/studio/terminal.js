// A bounded execution console, not a persistent shell. Project files stay local.
const runPathPattern=/\.(?:js|mjs|cjs|py|json|txt|csv|md|html?|css|xml|ya?ml|toml)$/i;
const runAllowedPath=path=>typeof path==="string"&&path.length<=180&&!/[\x00-\x1f\x7f]/.test(path)&&safeProjectPath(path)===path&&runPathPattern.test(path)&&path.split("/").length<=10&&path.split("/").every(seg=>/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,79}$/.test(seg)&&seg.toLowerCase()!=="node_modules")&&!cloudSensitive(path)&&!cloudCredentialText(path);
const runBytes=text=>new TextEncoder().encode(text).length;
let terminalJob=null,terminalPrepared=null;
const terminalControls=["terminalMode","terminalCommand","terminalInput","terminalInclude","terminalProbeMethod","terminalProbeExpected","terminalProbePath","terminalProbeBody"];
function terminalProbe(){
 const method=$("terminalProbeMethod").value,path=$("terminalProbePath").value,rawExpected=$("terminalProbeExpected").value,expectedStatus=Number(rawExpected),body=method==="POST"?$("terminalProbeBody").value:"";
 if(!["GET","POST"].includes(method)||path.length>200||!path.startsWith("/")||path.startsWith("//")||/[^A-Za-z0-9_~.\/\-?=&+]/.test(path)||cloudCredentialText(path)||!rawExpected||!Number.isInteger(expectedStatus)||expectedStatus<100||expectedStatus>599)throw Error("Use a local path like /api/health and an HTTP status from 100–599. No external URLs.");
 if(runBytes(body)>4000||cloudCredentialText(body))throw Error("HTTP body is too large or may contain a credential.");
 if(method==="POST"){
  let data;try{data=JSON.parse(body);}catch{throw Error("Enter valid synthetic JSON for POST.");}
  const stack=[data],sensitive=/^(?:authorization|passwords?|passphrases?|credentials?|(?:api|private|secret|access|refresh|client)[_-]?(?:keys?|tokens?|secrets?)|tokens?|secrets?)$/i;
  while(stack.length){const v=stack.pop();if(typeof v==="string"&&cloudCredentialText(v))throw Error("HTTP body may contain a credential.");if(v&&typeof v==="object")for(const [key,value] of Object.entries(v)){if(sensitive.test(key)||cloudCredentialText(key))throw Error("Credential fields are not permitted in backend test JSON.");stack.push(value);}}
 }
 return {method,path,expectedStatus,body};
}
function renderTerminalMode(){const backend=$("terminalMode").value==="backend";$("terminalInputLabel").hidden=backend;$("terminalProbePanel").hidden=!backend;$("terminalProbeBodyLabel").hidden=$("terminalProbeMethod").value!=="POST";$("terminalRun").textContent=backend?"Run backend test":"Run";}

function collectTerminal(){
 const command=$("terminalCommand").value.trim(),match=command.match(/^(node|python3?|python)\s+(.+)$/);
 if(!match)throw Error("Enter node file.js or python file.py. Shell commands and package installation are not supported.");
 const runtime=match[1]==="node"?"node":"python",entry=match[2].trim(),backend=$("terminalMode").value==="backend",stdin=backend?"":$("terminalInput").value;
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
 const request={studioTerminal:true,runtime,entry,files,stdin};if(backend){request.mode="backend";request.probe=terminalProbe();}
 return {request,excluded,bytes};
}
function refreshTerminal(){
 terminalPrepared=null;renderTerminalMode();
 $("terminalReview").textContent="";
 $("terminalRun").disabled=!!terminalJob;
 if(terminalJob)return;
 try{
   terminalPrepared=collectTerminal();
   const {request,excluded,bytes}=terminalPrepared;
   $("terminalReview").textContent="Will send "+request.files.length+" text file(s), "+Math.ceil(bytes/1000)+" KB:\n"+request.files.map(f=>f.path).join("\n")+(excluded.length?"\n\nExcluded: "+excluded.join(", "):"")+(request.mode==="backend"?"\n\nOne isolated HTTP request: "+request.probe.method+" "+request.probe.path+"\nExpected status: "+request.probe.expectedStatus+"\nJSON input: "+runBytes(request.probe.body)+" bytes. No public port.":"");
 }catch(error){$("terminalReview").textContent=error.message;$("terminalRun").disabled=true}
}
function finishTerminal(job,message){
 if(!job||terminalJob!==job)return;
 terminalJob=null;
 clearTimeout(job.timer);
 job.controller.abort();
 $("terminalResult").textContent=message;
 $("terminalStop").disabled=true;
 for(const id of terminalControls)$(id).disabled=false;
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
 for(const id of terminalControls)$(id).disabled=true;
 $("terminalResult").textContent=prepared.request.mode==="backend"?"Starting a temporary isolated server and one local HTTP test…":"Starting a temporary isolated runtime…";
 job.timer=setTimeout(()=>finishTerminal(job,"Request timed out. The isolated environment expires automatically."),40000);
 try{
   const client=window.quantumStudioSupabase;
   if(!client?.auth?.getSession)throw Error("Sign in to Quantum Core to run code.");
   const {data,error}=await client.auth.getSession(),token=data?.session?.access_token;job.owner=data?.session?.user?.id||null;
   if(error||!token)throw Error("Sign in to Quantum Core to run code.");
   if(terminalJob!==job)return;
   if(project!==job.target||!$("terminalDialog").open)return finishTerminal(job,"Stop requested. Late results are ignored.");
   const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(prepared.request),signal:job.controller.signal});
   const result=await response.json();
   if(terminalJob!==job||project!==job.target||!$("terminalDialog").open)return;
   if(!response.ok)throw Error(typeof result.error==="string"?result.error:"Run failed.");
   if(!["exited","timeout","stopped","output_limit","interrupted"].includes(result.state)||typeof result.stdout!=="string"||typeof result.stderr!=="string")throw Error("Run response could not be verified.");
   if(prepared.request.mode==="backend"){
    const request=prepared.request.probe,cleanup=result.cleanupConfirmed?"Temporary environment stopped.":"Temporary environment has a hard expiry.";
    if(result.mode!=="backend")throw Error("Backend test result could not be verified.");
    const b=result.backend;let details="Local HTTP test: "+request.method+" "+request.path+"\nExpected status: "+request.expectedStatus+"\n";
    if(result.state!=="exited"||!b){details+="No HTTP response was verified: "+((({timeout:"time limit reached",stopped:"stopped",output_limit:"output limit reached",interrupted:"execution interrupted"})[result.state])||"unverified result")+".";}
    else {
     if(!["responded","startup_failed","request_timeout","response_limit","log_limit","interrupted"].includes(b.state)||b.expectedStatus!==request.expectedStatus||b.status!==null&&(!Number.isInteger(b.status)||b.status<100||b.status>599)||b.state==="responded"&&!Number.isInteger(b.status)||typeof b.body!=="string"||runBytes(b.body)>4000||typeof b.contentType!=="string"||b.contentType.length>100||!Number.isInteger(b.durationMs)||b.durationMs<0||b.durationMs>8000||runBytes(result.stdout)>2000||runBytes(result.stderr)>2000)throw Error("Backend test result could not be verified.");
     if(b.state==="responded")details+="HTTP "+b.status+" — "+(b.status===request.expectedStatus?"expected status matched":"expected status did not match")+".\nResponse body (text preview):\n"+(b.body||"(empty)");
     else {details+=({startup_failed:"Server did not start on the assigned PORT. No HTTP response was verified.",request_timeout:"The HTTP request timed out. No complete response was verified.",response_limit:"Response limit reached. Do not treat partial output as a passing test.",log_limit:"Server log limit reached. Test interrupted.",interrupted:"The backend test was interrupted. No complete response was verified."})[b.state];if(b.status!==null)details+="\nObserved HTTP status: "+b.status;if(b.body)details+="\nPartial text preview:\n"+b.body;}
     if(b.contentType)details+="\nContent type: "+b.contentType;details+="\nRun time: "+b.durationMs+" ms";
     if(result.stdout)details+="\n[server stdout]\n"+result.stdout;if(result.stderr)details+="\n[server stderr]\n"+result.stderr;
    }
    finishTerminal(job,details+"\n"+cleanup+"\nNo public preview or persistent server is created. Local project files are unchanged.");return;
   }
   const status=result.state==="exited"?"Exit code: "+(Number.isInteger(result.exitCode)?result.exitCode:"unavailable"):({timeout:"Time limit reached",stopped:"Stopped",output_limit:"Output limit reached",interrupted:"Execution interrupted"})[result.state];
   finishTerminal(job,status+"\n"+(result.stdout||"")+(result.stderr?"\n[stderr]\n"+result.stderr:"")+"\n"+(result.cleanupConfirmed?"Temporary environment stopped.":"Temporary environment has a hard expiry.")+"\nLocal project files are unchanged.");
 }catch(error){finishTerminal(job,error.message||"Run unavailable. Local files are unchanged.")}
}
$("terminalOpen").onclick=()=>{
 if(activeJob||githubBusy||cloudSession||terminalJob)return toast("Wait for the current operation to finish.");
 const candidate=([file,...Object.keys(project.files)]).find(path=>runAllowedPath(path)&&/\.(?:js|mjs|cjs|py)$/i.test(path));
 $("terminalCommand").value=candidate?(/\.py$/i.test(candidate)?"python ":"node ")+candidate:"";
 $("terminalMode").value="script";$("terminalInput").value="";$("terminalInclude").checked=true;$("terminalProbeMethod").value="GET";$("terminalProbePath").value="/api/health";$("terminalProbeExpected").value="200";$("terminalProbeBody").value="";renderTerminalMode();
 $("terminalResult").textContent="Ready. Review the files before starting.";
 $("terminalDialog").showModal();refreshTerminal();
};
$("terminalCommand").oninput=refreshTerminal;
$("terminalInput").oninput=refreshTerminal;
$("terminalInclude").onchange=refreshTerminal;
$("terminalMode").onchange=refreshTerminal;$("terminalProbeMethod").onchange=refreshTerminal;$("terminalProbePath").oninput=refreshTerminal;$("terminalProbeExpected").oninput=refreshTerminal;$("terminalProbeBody").oninput=refreshTerminal;
$("terminalRun").onclick=executeTerminal;
$("terminalStop").onclick=stopTerminal;
$("terminalDialog").addEventListener("close",()=>{stopTerminal();terminalPrepared=null;});
window.addEventListener("pagehide",stopTerminal);
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{if(terminalJob&&event!=="INITIAL_SESSION"&&(event==="SIGNED_OUT"||terminalJob.owner&&session?.user?.id!==terminalJob.owner))stopTerminal();});

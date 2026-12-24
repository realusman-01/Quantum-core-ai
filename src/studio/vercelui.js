// User-authorized read-only Vercel connection. Access tokens never run in
// the browser. Project and deployment references are short-lived opaque values.
let vercelJob=null,vercelConnected=false,vercelProjectsData=[];
const vercelSelections=new Map();
function stopVercelJob(){vercelJob?.controller.abort();vercelJob=null;}
function resetVercelView(){
 stopVercelJob();vercelConnected=false;vercelProjectsData=[];
 for(const id of ["vercelConnect","vercelDisconnect","vercelRefresh","vercelProjects"])$(id).disabled=false;
 $("vercelConnect").hidden=true;$("vercelDisconnect").hidden=true;
 $("vercelProjectLabel").hidden=true;$("vercelRefresh").hidden=true;$("vercelCheck").hidden=true;$("vercelCheck").disabled=true;
 $("vercelProjects").replaceChildren(new Option("Select a Vercel project",""));
 $("vercelDeploymentList").replaceChildren();$("vercelLogView").hidden=true;$("vercelLogView").textContent="";
}
async function vercelAction(action){
 if(vercelJob||!$("vercelDialog").open)return;
 const job={controller:new AbortController(),target:project};vercelJob=job;
 const current=()=>vercelJob===job&&project===job.target&&$("vercelDialog").open;
 const ids=["vercelConnect","vercelDisconnect","vercelRefresh","vercelCheck","vercelProjects"];
 for(const id of ids)$(id).disabled=true;
 try{await action(job,current);}
 catch(error){if(current())$("vercelStatus").textContent=error.message||"Vercel request not confirmed.";}
 finally{if(vercelJob===job){vercelJob=null;for(const id of ids)$(id).disabled=false;$("vercelCheck").disabled=!$("vercelProjects").value;}}
}
function renderVercelConnection(data,callback){
 vercelConnected=data.connected===true;
 $("vercelConnect").hidden=!data.configured||vercelConnected;
 $("vercelDisconnect").hidden=!vercelConnected;
 $("vercelProjectLabel").hidden=!vercelConnected;$("vercelRefresh").hidden=!vercelConnected;$("vercelCheck").hidden=!vercelConnected;
 $("vercelStatus").textContent=vercelConnected?"Vercel account connected. Refresh authorized projects to choose one."
  :!data.configured?"Connect Vercel is awaiting the app owner's read-only integration registration. GitHub-reported deployment checks remain available."
  :callback==="authorization-failed"?"Vercel authorization was not completed. Start again from Connect Vercel.":"Authorize access to the Vercel projects you choose.";
}
async function openStudioVercel(){
 if(activeJob||githubBusy||$("vercelDialog").open)return;
 if(!save())return;
 const url=new URL(location.href),callback=url.searchParams.get("vercel");
 if(callback){url.searchParams.delete("vercel");window.history.replaceState(null,"",url.href);}
 resetVercelView();$("vercelStatus").textContent="Checking connection…";$("vercelDialog").showModal();
 await vercelAction(async(job,current)=>{
  const data=await githubRequest({action:"vercel_connection"},job.controller.signal);if(current())renderVercelConnection(data,callback);
 });
}
$("vercelOpen").onclick=openStudioVercel;
$("vercelClose").onclick=()=>$("vercelDialog").close();
$("vercelDialog").onclose=resetVercelView;
$("vercelConnect").onclick=()=>vercelAction(async(job,current)=>{
 if(!save())throw Error("Save your workspace first.");await flushWorkspace();
 const data=await githubRequest({action:"vercel_authorize"},job.controller.signal);
 if(!current())return;
 const u=new URL(data.authorizeUrl);
 if(u.origin!=="https://vercel.com"||!/^\/integrations\/[a-z0-9-]{3,100}\/new$/.test(u.pathname)||!u.searchParams.get("state"))throw Error("Invalid Vercel authorization destination.");
 location.href=u.href;
});
$("vercelDisconnect").onclick=()=>vercelAction(async(job,current)=>{
 await githubRequest({action:"vercel_disconnect"},job.controller.signal);if(!current())return;
 resetVercelView();vercelSelections.clear();renderVercelConnection({configured:true,connected:false});
});
$("vercelRefresh").onclick=()=>vercelAction(async(job,current)=>{
 $("vercelStatus").textContent="Fetching authorized Vercel projects…";
 const data=await githubRequest({action:"vercel_projects"},job.controller.signal);if(!current())return;
 if(!Array.isArray(data.projects))throw Error("Invalid Vercel project response.");
 vercelProjectsData=data.projects.slice(0,20).filter(p=>typeof p?.ref==="string"&&p.ref.length<=3000&&typeof p.name==="string");
 const picker=$("vercelProjects");picker.replaceChildren(new Option("Select a Vercel project",""));
 for(const p of vercelProjectsData)picker.add(new Option(p.name.slice(0,100)+(p.repo?" · "+String(p.repo).slice(0,120):""),p.ref));
 $("vercelStatus").textContent=vercelProjectsData.length?"Choose an authorized project and check its deployments.":"No authorized projects found. Manage project access on Vercel.";
});
$("vercelProjects").onchange=()=>{$("vercelCheck").disabled=!$("vercelProjects").value;};
$("vercelCheck").onclick=()=>vercelAction(async(job,current)=>{
 const selected=vercelProjectsData.find(p=>p.ref===$("vercelProjects").value);if(!selected)return;
 const snapshot=localGitSnapshot(job.target.github)||null;
 $("vercelDeploymentList").replaceChildren();$("vercelLogView").hidden=true;$("vercelLogView").textContent="";
 $("vercelStatus").textContent="Checking Vercel deployment status…";
 const report=await githubRequest({action:"vercel_deployments",ref:selected.ref,snapshot},job.controller.signal);if(!current())return;
 if(!Array.isArray(report.deployments))throw Error("Invalid Vercel deployment report.");
 if(snapshot&&report.exactCommit===snapshot.head){
  vercelSelections.set(job.target.id,{repo:snapshot.repo,ref:selected.ref});
  $("vercelStatus").textContent="Vercel API · exact GitHub commit "+snapshot.head.slice(0,10)+".";
 }else $("vercelStatus").textContent="Vercel API · selected project's recent deployments. Not verified against the linked GitHub commit.";
 for(const row of report.deployments.slice(0,5)){
  const card=document.createElement("div"),label=document.createElement("p"),button=document.createElement("button");card.className="github-notice";
  label.textContent=String(row.name).slice(0,100)+" · "+String(row.target).slice(0,30)+" · "+String(row.state).slice(0,20)+(overviewSHA(row.commit)?" · "+row.commit.slice(0,10):"");card.append(label);
  if(typeof row.logRef==="string"&&row.logRef.length<=3000){button.type="button";button.className="btn";button.textContent="Show recent build logs";button.onclick=()=>vercelAction(async(logJob,stillCurrent)=>{
    $("vercelLogView").hidden=false;$("vercelLogView").textContent="Loading recent build logs…";
    const logs=await githubRequest({action:"vercel_logs",ref:row.logRef},logJob.controller.signal);if(!stillCurrent())return;
    if(!Array.isArray(logs.lines))throw Error("Invalid build log response.");
    $("vercelLogView").textContent=String(logs.note||"Recent logs").slice(0,200)+"\n"+logs.lines.slice(0,30).map(line=>String(line).slice(0,600)).join("\n");
   });card.append(button);}
  $("vercelDeploymentList").append(card);
 }
 if(!$("vercelDeploymentList").children.length)overviewMessage("vercelDeploymentList","No matching deployment reported yet.");
});
async function directVercelReport(target,snapshot,signal){
 const selection=vercelSelections.get(target.id);
 if(!selection||selection.repo!==snapshot.repo)return null;
 try{const report=await githubRequest({action:"vercel_deployments",ref:selection.ref,snapshot},signal);
  if(report.exactCommit!==snapshot.head||!Array.isArray(report.deployments))return null;
  return {head:snapshot.head,reports:report.deployments.slice(0,5).map(d=>({name:d.name,state:d.state==="ERROR"?"FAILED":d.state,source:"Vercel API"})),unavailable:[],direct:true};
 }catch{if(!signal.aborted)vercelSelections.delete(target.id);return null;}
}

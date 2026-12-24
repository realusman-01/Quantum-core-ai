let publishReviewData=null,githubDeploymentJob=null,githubDeploymentKey="";
function clearPublishReview(){
  publishReviewData=null;$("githubPublishPanel").hidden=true;$("githubPublish").hidden=true;$("githubPublishPaths").replaceChildren();
}
function stopGithubDeploymentReport(){
  githubDeploymentJob?.controller.abort();githubDeploymentJob=null;$("githubDeploymentRefresh").disabled=githubBusy;
}
function ensureGithubDeploymentReport(){
  const s=localGitSnapshot(project?.github),key=s?project.id+"|"+s.signature:"";
  if(key!==githubDeploymentKey){stopGithubDeploymentReport();githubDeploymentKey=key;$("githubDeploymentReport").textContent="No deployment check yet.";}
}
$("githubPublishReview").onclick=async()=>{
  if(githubBusy||activeJob||project.github?.pending)return;
  const target=project,s=localGitSnapshot(target.github);if(!s?.writable||s.baseBranch!=="main")return;
  clearPublishReview();githubReviewData=null;$("githubCommit").hidden=true;setGithubBusy(true);
  $("githubPublishPanel").hidden=false;$("githubPublishNotice").textContent="Checking exact main and source revisions…";
  try{
    if(!save())throw Error("Save your workspace first.");await flushWorkspace();
    const before={...target.files},changes=await gitChanges(before,s);
    for(const op of changes)if(op.type==="write")validateFile(op.path,op.content);
    // Compiled-language checks use the same bounded parser worker as Build.
    // No remote terminal or automatic model repair is consumed for publishing.
    await checkBuildSyntax({next:before,changed:changes,verification:[]},{operations:changes},new AbortController().signal);
    if(project!==target||target.github.snapshot!==s||!sameFiles(target.files,before)||file&&editorGet()!==before[file])throw Error("Files changed. Review again.");
    const plan=await githubRequest({action:"publish_plan",snapshot:s,changes});
    if(project!==target||target.github.snapshot!==s||!sameFiles(target.files,before)||file&&editorGet()!==before[file])throw Error("Files changed. Review again.");
    if(plan.repo!==s.repo||plan.sourceBranch!==s.branch||plan.sourceHead!==s.head||!overviewSHA(plan.mainHead)||!overviewSHA(plan.mainTree)||!/^[a-f0-9]{64}$/.test(plan.signature||"")||!Array.isArray(plan.paths)||plan.paths.length>80||plan.paths.some(row=>safeProjectPath(row?.path)!==row.path||!["create","update","delete"].includes(row.type)))throw Error("Invalid publication plan.");
    publishReviewData={target,s,before,changes,plan};
    $("githubPublishNotice").textContent="Destination: "+s.repo+" · main "+plan.mainHead.slice(0,10)+"\nSource: "+s.branch+" · "+s.head.slice(0,10)+"\nReview the "+plan.paths.length+" final changed file(s) below. If enabled, GitHub automation and Vercel production deployment may run. Main protection and conflicts are respected. Local syntax checks are limited; inspect Preview and run your own tests before publishing.";
    const list=$("githubPublishPaths");
    for(const row of plan.paths){const p=document.createElement("p");p.textContent=row.type.toUpperCase()+" · "+row.path;list.append(p);}
    if(s.branch!=="main")overviewLink("githubPublishPaths","Review already committed branch changes on GitHub","https://github.com/"+s.repo+"/compare/"+plan.mainHead+"..."+s.head);
    showGitReview(changes,s,"main branch");
    $("githubPublish").hidden=false;
    $("githubPublishPanel").scrollIntoView({block:"nearest"});
  }catch(error){$("githubPublishNotice").textContent=error.message||"Main publication cannot be reviewed. Use a GitHub pull request.";}
  finally{setGithubBusy(false);}
};
$("githubPublish").onclick=async()=>{
  const r=publishReviewData;if(!r||githubBusy||activeJob||project!==r.target||project.github?.snapshot!==r.s)return;
  if(!save()||!sameFiles(project.files,r.before)){clearPublishReview();return gitNotice("Files changed. Review main publication again.");}
  // This deliberately labeled button is the user action approving the plan.
  try{const result=await commitGitHub(project,r.changes,"Reviewed main publication",r.plan);if(result?.published)startGithubDeploymentReport(true);}
  catch(error){gitNotice("Publication not confirmed. Local edits are preserved. Resume the same operation or review GitHub. "+error.message);}
};
async function startGithubDeploymentReport(auto=false){
  if(githubBusy||!$("githubDialog").open||githubDeploymentJob)return;
  const target=project,s=localGitSnapshot(target.github);if(!s)return;
  ensureGithubDeploymentReport();
  const job={controller:new AbortController()};githubDeploymentJob=job;
  const current=()=>githubDeploymentJob===job&&project===target&&target.github?.snapshot===s&&$("githubDialog").open&&!job.controller.signal.aborted;
  $("githubDeploymentRefresh").disabled=true;
  $("githubDeploymentReport").textContent="Checking deployment events for "+s.head.slice(0,10)+"…";
  try{
    for(let attempt=0;attempt<(auto?3:1);attempt++){
      if(!current())return;
      let report=await directVercelReport(target,s,job.controller.signal);
      if(!current())return;
      if(!report)report=await githubRequest({action:"vercel_report",snapshot:s},job.controller.signal);
      if(!current())return;
      if(report.head!==s.head||!Array.isArray(report.reports)||!Array.isArray(report.unavailable))throw Error("Invalid deployment report.");
      const rows=report.reports.slice(0,30).filter(row=>["READY","FAILED","PENDING","BUILDING","QUEUED","INITIALIZING","BLOCKED","CANCELED","UNKNOWN"].includes(row?.state));
      $("githubDeploymentReport").textContent="Commit "+s.head.slice(0,10)+(report.direct?" · Vercel API status\n":" · GitHub-reported Vercel status\n")+(rows.length?rows.map(row=>String(row.name).slice(0,100)+" · "+row.state+" ("+String(row.source).slice(0,40)+")").join("\n"):"No Vercel status reported yet.")+(report.unavailable.length?"\nSome GitHub status permissions are unavailable. Check Vercel directly.":"");
      if(!auto||attempt===2||rows.length&&!rows.some(row=>["PENDING","BUILDING","QUEUED","INITIALIZING","UNKNOWN"].includes(row.state)))break;
      await new Promise(resolve=>{const cancel=()=>{clearTimeout(timer);resolve();},timer=setTimeout(()=>{job.controller.signal.removeEventListener("abort",cancel);resolve();},8000);job.controller.signal.addEventListener("abort",cancel,{once:true});});
    }
  }catch(error){if(current())$("githubDeploymentReport").textContent="Deployment status not confirmed. "+error.message;}
  finally{if(githubDeploymentJob===job){githubDeploymentJob=null;$("githubDeploymentRefresh").disabled=githubBusy;}}
}
$("githubDeploymentRefresh").onclick=()=>startGithubDeploymentReport();
$("githubDiscardPublish").onclick=async()=>{
 if(githubBusy||project.github?.pending?.kind!=="publish")return;
 if(!confirm("Discard only the local pending publication? Check GitHub first if its result is uncertain. Local files will stay saved and auto-commit will be off."))return;
 try{persistGitMeta(project,{...project.github,pending:null,autoCommit:false});await flushWorkspace();renderGithubLinked();gitNotice("Pending publication discarded locally. Import or review the latest main before trying again.");}
 catch(error){gitNotice(error.message);}
};

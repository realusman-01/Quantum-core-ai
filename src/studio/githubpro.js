// Read-only GitHub management. All repo creation, branch mutation, PR merging,
// deployment, rollback and domain changes remain explicit on provider sites.
let githubOverviewJob=null,githubOverviewKey="";
const overviewSHA=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
const overviewBranch=s=>typeof s==="string"&&s.length<=120&&/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(s)&&!s.includes("..")&&!s.includes("//")&&!s.endsWith("/")&&!s.endsWith(".")&&!s.split("/").some(p=>p.startsWith(".")||p.endsWith(".lock"));
const overviewRepo=s=>typeof s==="string"&&/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(s)&&![".",".."].includes(s.split("/")[1]);
function resetGithubOverview(){
  githubOverviewJob?.controller.abort();githubOverviewJob=null;githubOverviewKey="";
  $("githubOverviewResults").hidden=true;
  $("githubOverviewStatus").textContent="Refresh to see the recorded remote revision, branches, commits and pull requests. No files are changed.";
  $("githubOverviewBranches").replaceChildren(new Option("Choose a branch",""));
  $("githubOverviewImport").disabled=true;
  for(const id of ["githubOverviewLinks","githubOverviewCommits","githubOverviewPulls"])$(id).replaceChildren();
  $("githubOverviewRefresh").disabled=githubBusy;
}
function ensureGithubOverview(){
  const s=localGitSnapshot(project?.github);
  const key=s?project.id+"|"+s.signature:"";
  if(githubOverviewKey!==key){resetGithubOverview();githubOverviewKey=key;}
}
function overviewLink(container,label,url){
  const safe=gitSafeLink(url);
  if(!safe)return;
  const a=document.createElement("a");a.href=safe;a.target="_blank";a.rel="noopener noreferrer";a.textContent=label;a.className="btn";$(container).append(a);
}
function overviewMessage(container,message){
  const p=document.createElement("p");p.textContent=message;$(container).append(p);
}
$("githubOverviewRefresh").onclick=async()=>{
  if(githubBusy||activeJob||githubOverviewJob)return;
  const target=project,s=localGitSnapshot(target.github);
  if(!s||!overviewRepo(s.repo)||!overviewBranch(s.branch)||!overviewBranch(s.baseBranch))return;
  resetGithubOverview();githubOverviewKey=target.id+"|"+s.signature;
  const job={controller:new AbortController()};githubOverviewJob=job;
  const current=()=>githubOverviewJob===job&&project===target&&target.github?.snapshot===s&&$("githubDialog").open;
  $("githubOverviewRefresh").disabled=true;
  $("githubOverviewStatus").textContent="Fetching GitHub repository details…";
  try{
    const report=await githubRequest({action:"overview",snapshot:s},job.controller.signal);
    if(!current())return;
    if(report.repo!==s.repo||report.branch!==s.branch||report.baseBranch!==s.baseBranch||report.linkedHead!==s.head||
       !(report.remoteHead===null||overviewSHA(report.remoteHead))||!Array.isArray(report.branches)||!Array.isArray(report.commits)||!Array.isArray(report.pullRequests)||!Array.isArray(report.unavailable))
      throw Error("GitHub returned an invalid repository report.");
    const root="https://github.com/"+s.repo;
    $("githubOverviewStatus").textContent=report.current===true&&report.remoteHead===s.head
      ?"Remote branch matches your recorded GitHub revision "+s.head.slice(0,10)+". Unsynced local edits are separate."
      :report.remoteHead?"Remote branch moved to "+report.remoteHead.slice(0,10)+". Import it as a separate project and review conflicts. Your local files remain intact."
      :"The linked branch is unavailable. Review branches on GitHub or import the base branch. Your local files remain intact.";
    overviewLink("githubOverviewLinks","Open repository",root);
    overviewLink("githubOverviewLinks","Manage branches",root+"/branches");
    overviewLink("githubOverviewLinks","CI / Actions",root+"/actions");
    overviewLink("githubOverviewLinks","GitHub deployments",root+"/deployments");
    if(s.branch!==s.baseBranch&&report.remoteHead){
      overviewLink("githubOverviewLinks","Review remote PR / compare",root+"/compare/"+encodeURIComponent(s.baseBranch)+"..."+encodeURIComponent(s.branch)+"?expand=1");
    }
    const branchPicker=$("githubOverviewBranches"),names=new Set();
    for(const row of report.branches.slice(0,20)){
      if(!overviewBranch(row?.name)||!overviewSHA(row?.head)||names.has(row.name))continue;
      names.add(row.name);branchPicker.add(new Option(row.name+(row.protected===true?" (protected)":"")+" · "+row.head.slice(0,7),row.name));
    }
    if(!names.has(s.baseBranch))branchPicker.add(new Option(s.baseBranch+" (linked base)",s.baseBranch));
    for(const row of report.commits.slice(0,10)){
      if(!overviewSHA(row?.sha))continue;
      overviewLink("githubOverviewCommits",row.sha.slice(0,8)+" · "+String(row.message||"Commit").slice(0,180),root+"/commit/"+row.sha);
    }
    if(!$("githubOverviewCommits").children.length)overviewMessage("githubOverviewCommits",report.unavailable.includes("commits")?"History unavailable. Check repository permissions or rate limits.":"No commits returned for the recorded revision.");
    for(const row of report.pullRequests.slice(0,5)){
      if(!Number.isSafeInteger(row?.number)||row.number<=0)continue;
      const state=["open","draft","closed","merged"].includes(row.state)?row.state:"unknown";
      overviewLink("githubOverviewPulls","#"+row.number+" · "+state+" · "+String(row.title||"Pull request").slice(0,180),root+"/pull/"+row.number);
    }
    if(!$("githubOverviewPulls").children.length)overviewMessage("githubOverviewPulls",s.branch===s.baseBranch?"Commit reviewed changes to a work branch first.":report.unavailable.includes("pullRequests")?"Pull request list unavailable with current permissions. Open GitHub to review.":"No matching pull requests returned.");
    if(report.unavailable.includes("branches"))overviewMessage("githubOverviewLinks","Branch list unavailable; open GitHub to review.");
    $("githubOverviewResults").hidden=false;
  }catch(error){if(current())$("githubOverviewStatus").textContent=error.message||"Repository overview unavailable. Local files are preserved.";}
  finally{if(githubOverviewJob===job){githubOverviewJob=null;$("githubOverviewRefresh").disabled=githubBusy;}}
};
$("githubOverviewBranches").onchange=()=>{$("githubOverviewImport").disabled=!overviewBranch($("githubOverviewBranches").value);};
$("githubOverviewImport").onclick=()=>{
  const s=localGitSnapshot(project.github),branch=$("githubOverviewBranches").value;
  if(githubBusy||!s||!overviewRepo(s.repo)||!overviewBranch(branch))return;
  $("githubRepo").value=s.repo;$("githubBranch").value=branch;
  gitNotice("Branch selected. Press Import repository to create a separate local project. Existing files remain untouched.");
  $("githubImport").scrollIntoView({block:"nearest"});$("githubImport").focus({preventScroll:true});
};
$("githubOverviewDeploy").onclick=()=>{if(!githubBusy){$("githubDialog").close();$("versionsOpen").click();}};

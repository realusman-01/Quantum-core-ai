// Organize existing controls, without cloning actions or changing their handlers.
function initStudioPremiumShell(){
  const foot=$("side").querySelector(".side-foot");
  const groups=[
    ["Build & verify",["syntaxOpen","visualOpen","terminalOpen"]],
    ["Workspace",["versionsOpen","commandPaletteOpen","templatesOpen","professionalSettingsOpen"]],
    ["Connect & sync",["githubOpen","vercelOpen","integrationsOpen","cloudOpen"]],
    ["Collaborate",["collabOpen","teamOpen","liveCollabOpen"]],
    ["Manage files",["rename","renameFile","deleteFile","delete"]]
  ];
  const pairs=new Map(Array.from(foot.querySelectorAll(".file-tool-pair"),row=>[row.querySelector("button[id]")?.id,row]));
  if(groups.flatMap(g=>g[1]).some(id=>!pairs.has(id)))return;
  const header=document.createElement("div");header.className="studio-tools-heading";
  const title=document.createElement("div"),label=document.createElement("strong"),hint=document.createElement("span");label.textContent="Workspace tools";hint.textContent="Find a tool or tap its info icon.";title.append(label,hint);
  const counter=document.createElement("span");counter.className="studio-tools-count";counter.setAttribute("aria-live","polite");counter.textContent=String(pairs.size);const fold=document.createElement("button");fold.type="button";fold.className="studio-tools-fold";fold.id="studioToolsFold";fold.textContent="Collapse all";fold.setAttribute("aria-controls","studioToolGroups");const controls=document.createElement("div");controls.className="studio-tools-actions";controls.append(counter,fold);header.append(title,controls);
  const searchRow=document.createElement("div");searchRow.className="studio-tool-search";
  const icon=document.createElement("span");icon.className="studio-tool-search-glyph";icon.setAttribute("aria-hidden","true");
  const search=document.createElement("input");search.type="search";search.id="studioToolFilter";search.placeholder="Find tools…";search.autocomplete="off";search.setAttribute("aria-label","Find workspace tools");search.setAttribute("aria-controls","studioToolGroups");
  const clear=document.createElement("button");clear.type="button";clear.textContent="×";clear.className="studio-tool-clear";clear.setAttribute("aria-label","Clear tool search");clear.hidden=true;searchRow.append(icon,search,clear);
  const list=document.createElement("div");list.id="studioToolGroups";list.className="studio-tool-groups";
  const empty=document.createElement("p");empty.className="studio-tool-empty";empty.textContent="No matching workspace tools.";empty.hidden=true;
  const states=[];for(const [name,ids] of groups){
    const section=document.createElement("details");section.className="studio-tool-group";section.open=true;
    const heading=document.createElement("summary"),text=document.createElement("span"),count=document.createElement("small");text.textContent=name;count.textContent=String(ids.length);heading.append(text,count);
    const body=document.createElement("div");body.className="studio-tool-group-body";for(const id of ids){const row=pairs.get(id);row.dataset.toolSearch=(name+" "+($(id).getAttribute("aria-label")||$(id).textContent)+" "+($(id).title||"")).toLowerCase();body.append(row);}
    section.append(heading,body);list.append(section);states.push({section,rows:ids.map(id=>pairs.get(id)),beforeSearch:true});
  }
  // Keep the entire existing tool surface visible by default. Users may collapse
  // any category; searching temporarily reveals matches and restores their choices.
  const sticky=document.createElement("div");sticky.className="studio-tools-sticky";sticky.append(header,searchRow);foot.replaceChildren(sticky,list,empty);
  let filtering=false;
  function filter(){
    const term=search.value.trim().toLowerCase(),active=!!term;let shown=0;
    if(active&&!filtering)for(const item of states)item.beforeSearch=item.section.open;
    for(const item of states){let found=0;for(const row of item.rows){const match=!active||row.dataset.toolSearch.includes(term);row.hidden=!match;if(match)found++;}item.section.hidden=!found;if(active&&found)item.section.open=true;else if(!active&&filtering)item.section.open=item.beforeSearch;shown+=found;}
    filtering=active;clear.hidden=!search.value;counter.textContent=active?shown+" / "+pairs.size:String(pairs.size);empty.hidden=shown>0;fold.disabled=active;fold.textContent=states.some(v=>v.section.open)?"Collapse all":"Expand all";
  }
  fold.addEventListener("click",()=>{if(filtering)return;const collapse=states.some(v=>v.section.open);for(const item of states)item.section.open=!collapse;fold.textContent=collapse?"Expand all":"Collapse all";});for(const item of states)item.section.addEventListener("toggle",()=>{if(!filtering)fold.textContent=states.some(v=>v.section.open)?"Collapse all":"Expand all";});
  search.addEventListener("input",filter);search.addEventListener("keydown",e=>{if(e.key==="Escape"&&search.value){e.preventDefault();e.stopPropagation();search.value="";filter();}});clear.addEventListener("click",()=>{search.value="";filter();search.focus();});
}
initStudioPremiumShell();

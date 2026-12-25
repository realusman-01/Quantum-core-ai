// Phase 16: local-only navigation, editor view preferences and starter templates.
// No view preference is part of a project export, cloud backup or AI context.
const TAB_VIEW_KEY="qc_studio_file_tabs_v1",EDITOR_PREF_KEY="qc_studio_editor_preferences_v1",MAX_OPEN_TABS=10;
let tabViewState=new Map(),tabSignature="",professionalSplit=false;
let editorPreferences={fontSize:13,wrap:true};
try{const data=JSON.parse(sessionStorage.getItem(TAB_VIEW_KEY)||"[]");if(Array.isArray(data))for(const [id,v] of data.slice(0,24)){if(typeof id==="string"&&id.length<=180&&v&&Array.isArray(v.paths))tabViewState.set(id,{paths:v.paths.filter(x=>typeof x==="string"&&x.length<=240).slice(0,MAX_OPEN_TABS),active:typeof v.active==="string"?v.active:null});}}catch{}
try{const p=JSON.parse(localStorage.getItem(EDITOR_PREF_KEY)||"{}");if(Number.isInteger(p.fontSize)&&p.fontSize>=11&&p.fontSize<=20)editorPreferences.fontSize=p.fontSize;if(typeof p.wrap==="boolean")editorPreferences.wrap=p.wrap;}catch{}
function saveTabViews(){try{sessionStorage.setItem(TAB_VIEW_KEY,JSON.stringify([...tabViewState].slice(-24)));}catch{}}
function professionalRememberedFile(p){const v=tabViewState.get(p?.id);return v?.active&&own(p.files||{},v.active)?v.active:Object.keys(p?.files||{})[0]||null;}
function professionalTabsFor(p){
 const prior=tabViewState.get(p.id)||{paths:[],active:null};
 const paths=[...new Set(prior.paths.filter(path=>own(p.files,path)))];
 if(file&&own(p.files,file)&&!paths.includes(file)){if(paths.length>=MAX_OPEN_TABS)paths.shift();paths.push(file);}
 const view={paths:paths.slice(-MAX_OPEN_TABS),active:file&&own(p.files,file)?file:null};
 if(JSON.stringify(prior)!==JSON.stringify(view)){tabViewState.delete(p.id);tabViewState.set(p.id,view);saveTabViews();}
 return view;
}
function professionalOpenFile(path){if(!project||!own(project.files,path)||!save())return;openFile(path);}
function closeProfessionalTab(path){
 if(!project)return;const view=professionalTabsFor(project);if(view.paths.length<2||!view.paths.includes(path))return;
 if(path===file&&!save())return;
 const at=view.paths.indexOf(path),paths=view.paths.filter(p=>p!==path);
 tabViewState.set(project.id,{paths,active:path===file?paths[Math.min(at,paths.length-1)]:file});saveTabViews();tabSignature="";
 if(path===file)openFile(paths[Math.min(at,paths.length-1)]);else renderProfessionalTabs();
}
function renderProfessionalTabs(){
 if(!project)return;const host=$("professionalTabs"),view=professionalTabsFor(project);
 const signature=JSON.stringify([project.id,view.paths,view.active]);if(signature===tabSignature)return;tabSignature=signature;
 const frag=document.createDocumentFragment();
 for(const path of view.paths){const group=document.createElement("span"),button=document.createElement("button"),close=document.createElement("button");group.className="professional-tab";group.classList.toggle("selected",path===file);button.type="button";button.className="professional-file";button.textContent=path.split("/").at(-1);button.title=path;button.dataset.path=path;button.setAttribute("aria-label","Open "+path);button.setAttribute("role","tab");button.setAttribute("aria-controls","editor");button.setAttribute("aria-selected",String(path===file));button.tabIndex=path===file?0:-1;button.onclick=()=>professionalOpenFile(path);
  button.onkeydown=event=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();const i=view.paths.indexOf(path),next=event.key==="Home"?0:event.key==="End"?view.paths.length-1:(i+(event.key==="ArrowRight"?1:-1)+view.paths.length)%view.paths.length;const nextPath=view.paths[next];professionalOpenFile(nextPath);[...host.querySelectorAll("[role=tab]")].find(b=>b.dataset.path===nextPath)?.focus();};
  close.type="button";close.className="professional-tab-close";close.textContent="×";close.title="Close tab (keeps file)";close.setAttribute("aria-label","Close tab "+path);close.disabled=view.paths.length<2;close.onclick=()=>closeProfessionalTab(path);group.append(button,close);frag.append(group);
 }
 host.replaceChildren(frag);
}
function syncProfessionalView(section){const mobile=window.innerWidth<=900;$("codeTab").setAttribute("aria-pressed",String(section!=="preview"));$("previewTab").setAttribute("aria-pressed",String(section==="preview"));$("professionalTabs").hidden=section==="preview"||mobile&&section!=="code";$("splitToggle").hidden=window.innerWidth<1200;$("splitToggle").setAttribute("aria-pressed",String(professionalSplit&&section==="code"&&window.innerWidth>=1200));}
function professionalSplitActive(){return professionalSplit&&window.innerWidth>=1200&&activeSection==="code"&&!!activePreview&&activePreview.project===project;}
function showProfessionalSplit(){const work=document.querySelector(".work");work.classList.add("professional-split");$("editor").style.display="block";$("preview").style.display="block";$("previewFullscreen").hidden=true;monacoEditor?.layout?.();}
function toggleProfessionalSplit(){
 if(window.innerWidth<1200)return toast("Split view is available on wider screens. Use Code and Preview tabs on mobile.");
 if(professionalSplitActive()){professionalSplit=false;activateSection("code");return;}
 if(!save())return;if((!activePreview||activePreview.project!==project)&&!refreshPreview())return toast("Create a previewable entry file before splitting the workspace.");professionalSplit=true;activateSection("code");
}
$("splitToggle").onclick=toggleProfessionalSplit;
function applyProfessionalPreferences(){
 $("code").style.fontSize=editorPreferences.fontSize+"px";$("code").wrap=editorPreferences.wrap?"soft":"off";$("code").style.whiteSpace=editorPreferences.wrap?"pre-wrap":"pre";
 monacoEditor?.updateOptions?.({fontSize:editorPreferences.fontSize,wordWrap:editorPreferences.wrap?"on":"off"});
}
function openProfessionalSettings(){if($("professionalSettingsDialog").open)return;$("professionalFontSize").value=String(editorPreferences.fontSize);$("professionalWrap").checked=editorPreferences.wrap;$("professionalSettingsDialog").showModal();}
$("professionalSettingsOpen").onclick=openProfessionalSettings;
$("professionalSettingsForm").onsubmit=event=>{
 event.preventDefault();
 const fontSize=Number($("professionalFontSize").value);
 if(!Number.isInteger(fontSize)||fontSize<11||fontSize>20)return;
 editorPreferences={fontSize,wrap:$("professionalWrap").checked};
 let message="Editor preferences applied";
 try{localStorage.setItem(EDITOR_PREF_KEY,JSON.stringify(editorPreferences));}
 catch{message="Preferences apply for this session only.";}
 applyProfessionalPreferences();
 $("professionalSettingsDialog").close();
 toast(message);
};
$("professionalSettingsClose").onclick=()=>$("professionalSettingsDialog").close();
const professionalTemplates=[
 {id:"landing",name:"Landing page",detail:"Responsive product website with navigation and call to action",files:{"index.html":`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studio Launch</title><link rel="stylesheet" href="style.css"></head><body><nav><strong>Launch.</strong><a href="#features">Features</a></nav><main><section class="hero"><p>MAKE SOMETHING REMARKABLE</p><h1>Build a better first impression.</h1><p>Start with a responsive page and make it yours.</p><a class="button" href="#features">Explore features</a></section><section id="features"><article><h2>Fast</h2><p>Lightweight by design.</p></article><article><h2>Flexible</h2><p>Edit every component.</p></article><article><h2>Responsive</h2><p>Designed for every screen.</p></article></section></main></body></html>`,"style.css":`*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,sans-serif;background:#0b1020;color:#e8edff}nav{display:flex;justify-content:space-between;padding:20px max(24px,7vw);border-bottom:1px solid #29334c}a{color:#c4b5fd}main{max-width:1100px;margin:auto;padding:32px}.hero{padding:8vh 0}.hero h1{font-size:clamp(2.4rem,7vw,4.8rem);line-height:1.05;max-width:15ch}.button{display:inline-block;background:#a78bfa;color:#141128;border-radius:12px;padding:12px 18px;font-weight:700;text-decoration:none}#features{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px}article{padding:24px;background:#182239;border-radius:14px}html{scroll-behavior:smooth}`}},
 {id:"dashboard",name:"Dashboard",detail:"Mobile-friendly metric cards and interactive task tracking",files:{"index.html":`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Studio Dashboard</title><link rel="stylesheet" href="style.css"></head><body><main><header><p>WORKSPACE OVERVIEW</p><h1>Dashboard</h1></header><section class="cards"><article><h2>Projects</h2><strong>3</strong></article><article><h2>Tasks</h2><strong id="count">0</strong></article><article><h2>Status</h2><strong>Ready</strong></article></section><section class="tasks"><h2>Tasks</h2><form id="task-form"><label for="task">New task</label><div><input id="task" required maxlength="100"><button>Add</button></div></form><ul id="list"></ul></section></main><script src="script.js"><\/script></body></html>`,"style.css":`*{box-sizing:border-box}body{margin:0;background:#111827;color:#eef2ff;font:16px/1.5 system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:24px}header p{color:#a78bfa}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}article,.tasks{background:#202b40;padding:20px;border:1px solid #394761;border-radius:15px}article h2{font-size:14px;margin:0;color:#cbd5e1}article strong{font-size:26px}.tasks{margin-top:18px}.tasks form div{display:flex;gap:8px}input,button{min-height:44px;border-radius:8px;padding:8px;border:1px solid #8794aa}input{flex:1;min-width:0}button{background:#a78bfa;font-weight:700;cursor:pointer}li{margin:10px 0;overflow-wrap:anywhere}`,"script.js":`const form=document.querySelector('#task-form'),input=document.querySelector('#task'),list=document.querySelector('#list'),count=document.querySelector('#count');form.addEventListener('submit',event=>{event.preventDefault();const value=input.value.trim();if(!value)return;const item=document.createElement('li');item.textContent=value;list.append(item);input.value='';count.textContent=list.children.length;input.focus();});`}},
 {id:"fullstack",name:"Full-stack counter",detail:"A web page and a local API. Open Terminal → Local full-stack preview.",files:{
  "index.html":`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Counter</title>
<style>body{font:16px system-ui;background:#121124;color:#f5f3ff;margin:0;display:grid;place-items:center;min-height:100vh}main{text-align:center;padding:24px}output{font-size:56px;display:block;margin:16px}button{padding:12px 20px;border:0;border-radius:12px;background:#bda8ff;color:#211742;font-weight:700}p{color:#c0b7d8;max-width:32ch}</style>
</head><body><main><h1>Shared counter</h1><output id="total">0</output>
<button type="button" id="add">Add one</button> <button type="button" id="clear">Reset</button>
<p id="note">Open Terminal → Local full-stack preview and press Start.</p></main>
<script>
const note=document.getElementById("note");
async function change(action) {
  if(!window.qcLocalApi&&!document.URL.startsWith("http://127.0.0.1:"))return;
  try {
    const response=await fetch("/api/counter", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})});
    if(!response.ok)throw Error();
    document.getElementById("total").textContent=(await response.json()).count;
    note.textContent="Updated by the local API";
  } catch { note.textContent="Start the local API from Terminal, then try again."; }
}
document.getElementById("add").onclick=()=>change("add");
document.getElementById("clear").onclick=()=>change("reset");
<\/script></body></html>`,
  "server.js":`let count=0;
async function handle(request) {
  if(new URL(request.url).pathname!=="/api/counter")return new Response("Missing",{status:404});
  if(request.method==="POST"){
    const {action}=await request.json();
    if(action==="reset")count=0;
    else if(action==="add")count++;
    else return new Response("Bad action",{status:400});
  }
  return Response.json({count});
}
if(typeof module!=="undefined")module.exports=handle;`,
  "dev.cjs":`// Optional loopback-only development server for Node 24. Run: node dev.cjs
const http=require("node:http"),fs=require("node:fs"),handle=require("./server.js");
const origin="http://127.0.0.1:"+Number(process.env.PORT||3000);
http.createServer(async (req,res)=>{
  try {
    if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin){res.writeHead(403).end();return;}
    if(req.method==="GET"&&req.url==="/"){
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
      res.end(fs.readFileSync(__dirname+"/index.html"));return;
    }
    if(req.url!=="/api/counter"||!["POST","GET"].includes(req.method)){res.writeHead(404).end();return;}
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>4000){res.writeHead(413).end();return;}chunks.push(chunk);}
    const response=await handle(new Request(origin+req.url,{method:req.method,body:req.method==="POST"?Buffer.concat(chunks):undefined}));
    res.writeHead(response.status,{"Content-Type":response.headers.get("content-type")||"text/plain"});
    res.end(await response.text());
  }catch{res.writeHead(400).end();}
}).listen(Number(new URL(origin).port),"127.0.0.1",()=>console.log(origin));`
 }},
 {id:"react",name:"React counter",detail:"A small React component with state and reset",files:{"src/App.jsx":`import React, {useState} from 'react';\nimport './style.css';\nexport default function App(){const [count,setCount]=useState(0);return <main><h1>React Counter</h1><p aria-live="polite">{count}</p><button onClick={()=>setCount(n=>n+1)}>Increment</button> <button onClick={()=>setCount(0)}>Reset</button></main>;}`,"src/style.css":`*{box-sizing:border-box}body{margin:0;background:#101629;color:#e9e8ff;font:16px/1.5 system-ui,sans-serif}main{max-width:460px;margin:10vh auto;padding:28px;text-align:center}p{font-size:48px;font-weight:800}button{min-height:44px;padding:10px 18px;border:0;border-radius:10px;background:#a78bfa;color:#1c1831;font-weight:700}`}}
];
function createFromTemplate(template){
 if(activeJob||githubBusy||storageConflict)return toast("Wait for active work to finish before creating a project.");
 if($("templatesDialog").open)$("templatesDialog").close();
 openWorkspaceDialog({title:"Create "+template.name,description:"Create a new local project from this starter. Existing projects remain unchanged.",label:"Project name",value:template.name,maxLength:60,submit:"Create project",validate:raw=>validProjectName(raw),action:n=>{
  if(!save())throw Error("Save the current workspace first.");const created={id:"p"+Date.now()+"_"+crypto.randomUUID().slice(0,8),name:n,files:{...template.files},updated:Date.now()};
  persistProjects([created,...projects]);resetPreview();project=created;projects.unshift(created);file=Object.keys(created.files)[0];switchAgentState();openFile(file);save();return "Template project created";
 }});
}
function openProfessionalTemplates(){if(!project||activeJob||githubBusy||storageConflict||$("templatesDialog").open)return;const list=$("templateList");list.replaceChildren();for(const t of professionalTemplates){const b=document.createElement("button"),title=document.createElement("strong"),description=document.createElement("small");b.type="button";b.className="btn template-card";title.textContent=t.name;description.textContent=t.detail;b.append(title,description);b.onclick=()=>createFromTemplate(t);list.append(b);}$("templatesDialog").showModal();}
$("templatesOpen").onclick=openProfessionalTemplates;$("templatesClose").onclick=()=>$("templatesDialog").close();
let manualSaveSequence=0;
async function saveProfessionalWorkspace(){
 const target=project;
 const request=++manualSaveSequence;
 if(!save())return;
 try{
  await flushWorkspace();
  if(request===manualSaveSequence&&project===target&&!timer&&!writing&&
     (!file||editorGet()===target.files[file]))toast("Workspace saved locally");
 }catch{
  if(request===manualSaveSequence&&project===target)
   toast("Save failed. Download a recovery backup before reloading.");
 }
}
const professionalCommands=[
 ["Save project locally","Ctrl / Cmd + S",saveProfessionalWorkspace],
 ["Find a file","Ctrl / Cmd + P",()=>{activateSection("files");$("fileFilter").focus();}],
 ["Browse local project gallery","",openProfessionalGallery],
 ["Recent workspace notifications","",openProfessionalNotices],
 ["Create project from template","",openProfessionalTemplates],
 ["Create a new project","",()=>$("newProject").click()],
 ["Run project preview","",()=>run()],
 ["Open browser preview","",()=>openPreview()],
 ["Toggle split editor and preview","Wide screens",toggleProfessionalSplit],
 ["Open integrations","",()=>openStudioIntegrations()],
 ["GitHub repository","",()=>openGithubDialog()],
 ["Vercel deployments","",()=>openStudioVercel()],
 ["Local version history","",()=>$("versionsOpen").click()],
 ["Cloud project backup","",()=>$("cloudOpen").click()],
 ["Collaboration and project sharing","",openCollaboration],
 ["Team workspaces","",openTeamWorkspace],
 ["Start or stop live revision updates","",startLiveCollaboration],
 ["Run a local syntax check","",()=>$("syntaxOpen").click()],
 ["Visual Builder","",()=>$("visualOpen").click()],
 ["Open isolated terminal","",()=>$("terminalOpen").click()],
 ["Editor preferences","",openProfessionalSettings],
 ["Export local project","",()=>exportProject()]
];
let paletteIndex=0,paletteRows=[];
function renderProfessionalPalette(){const list=$("paletteResults"),query=$("paletteQuery").value.trim().toLowerCase();paletteRows=professionalCommands.filter(row=>row[0].toLowerCase().includes(query));paletteIndex=0;list.replaceChildren();for(const [index,row] of paletteRows.entries()){const b=document.createElement("button"),label=document.createElement("span"),hint=document.createElement("small");b.className="btn palette-command";b.type="button";b.setAttribute("role","option");b.dataset.index=String(index);label.textContent=row[0];hint.textContent=row[1];b.append(label,hint);b.onclick=()=>executeProfessionalCommand(index);list.append(b);}if(!paletteRows.length){const p=document.createElement("p");p.textContent="No matching commands.";list.append(p);}highlightProfessionalCommand();}
function highlightProfessionalCommand(){const rows=[...$("paletteResults").querySelectorAll("button")];rows.forEach((button,i)=>{button.setAttribute("aria-selected",String(i===paletteIndex));button.classList.toggle("selected",i===paletteIndex);button.id="palette-option-"+i;});const row=rows[paletteIndex];if(row){$("paletteQuery").setAttribute("aria-activedescendant",row.id);row.scrollIntoView({block:"nearest"});}else $("paletteQuery").removeAttribute("aria-activedescendant");}
function executeProfessionalCommand(index){const command=paletteRows[index];if(!command||activeJob||githubBusy||storageConflict)return;$("paletteDialog").close();command[2]();}
function openProfessionalPalette(){if(!project||!booted||activeJob||githubBusy||storageConflict||document.querySelector("dialog[open]"))return;$("paletteQuery").value="";$("paletteDialog").showModal();renderProfessionalPalette();$("paletteQuery").focus();}
$("commandPaletteOpen").onclick=openProfessionalPalette;$("paletteClose").onclick=()=>$("paletteDialog").close();$("paletteQuery").oninput=renderProfessionalPalette;$("paletteQuery").onkeydown=e=>{if(e.isComposing)return;if(["ArrowDown","ArrowUp"].includes(e.key)){e.preventDefault();if(paletteRows.length)paletteIndex=(paletteIndex+(e.key==="ArrowDown"?1:-1)+paletteRows.length)%paletteRows.length;highlightProfessionalCommand();}else if(e.key==="Enter"){e.preventDefault();executeProfessionalCommand(paletteIndex);}};
document.addEventListener("keydown",e=>{if(!booted||!project||e.isComposing||!(e.ctrlKey||e.metaKey)||e.altKey||document.querySelector("dialog[open]")||previewFullscreenActive)return;const key=e.key.toLowerCase();if(key==="p"&&e.shiftKey){e.preventDefault();e.stopPropagation();openProfessionalPalette();}else if(key==="s"&&!e.shiftKey){e.preventDefault();e.stopPropagation();void saveProfessionalWorkspace();}},true);
// Compact activity notifications and a local project gallery. Project cards are
// metadata-only, never execute user code or load a screenshot from a project.
const professionalNoticeLog=new Map();
function recordProfessionalNotice(message){if(!booted||!project||typeof message!=="string")return;let rows=professionalNoticeLog.get(project.id)||[];const text=message.replace(/[\x00-\x1f\x7f]/g," ").slice(0,240);if(!text)return;if(rows[0]?.text===text&&Date.now()-rows[0].time<1000)return;rows=[{text,time:Date.now()},...rows].slice(0,15);professionalNoticeLog.delete(project.id);professionalNoticeLog.set(project.id,rows);while(professionalNoticeLog.size>24)professionalNoticeLog.delete(professionalNoticeLog.keys().next().value);}
function renderProfessionalNotices(){const list=$("professionalNoticeList");list.replaceChildren();const rows=professionalNoticeLog.get(project?.id)||[];if(!rows.length){const p=document.createElement("p");p.textContent="No recent workspace notifications in this session.";list.append(p);}else for(const row of rows){const card=document.createElement("div"),text=document.createElement("span"),time=document.createElement("small");card.className="professional-notice";text.textContent=row.text;time.textContent=new Date(row.time).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});card.append(text,time);list.append(card);}}
function openProfessionalNotices(){renderProfessionalNotices();$("professionalNoticeDialog").showModal();}
$("professionalNoticeClose").onclick=()=>$("professionalNoticeDialog").close();$("professionalNoticeClear").onclick=()=>{professionalNoticeLog.delete(project?.id);renderProfessionalNotices();};
function galleryType(p){const names=Object.keys(p.files||{});if(names.some(n=>/\.[jt]sx$/.test(n)))return ["React / JSX","⚛"];if(names.some(n=>/\.html?$/.test(n)))return ["Website","◇"];if(names.some(n=>/\.py$/.test(n)))return ["Python","Py"];return ["Code project","{ }"]}
function openProfessionalGallery(){if(!project||activeJob||githubBusy||storageConflict)return;const list=$("professionalGalleryList");list.replaceChildren();for(const p of projects){const b=document.createElement("button"),graphic=document.createElement("span"),name=document.createElement("strong"),detail=document.createElement("small"),type=galleryType(p);b.className="btn gallery-card";b.type="button";b.setAttribute("aria-label","Open project "+p.name);graphic.className="gallery-type";graphic.textContent=type[1];graphic.setAttribute("aria-hidden","true");name.textContent=p.name;detail.textContent=type[0]+" · "+Object.keys(p.files||{}).length+" files"+(p===project?" · Current":"");b.append(graphic,name,detail);b.onclick=()=>{$("professionalGalleryDialog").close();if(p!==project)switchProject(p.id);};list.append(b);}$("professionalGalleryDialog").showModal();}
$("professionalGalleryClose").onclick=()=>$("professionalGalleryDialog").close();$("professionalGalleryTemplates").onclick=()=>{$("professionalGalleryDialog").close();openProfessionalTemplates();};

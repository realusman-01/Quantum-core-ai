// Compare only explicitly opened, linked snapshots. Do not send local files.
async function compareShared(s,row,team){
 const link=liveProjectLink(s.target);
 if(!link||link.account!==s.account||link.projectId!==row.id||link.teamId!==(team?row.team:null))throw Error("Select the linked project first.");
 const data=await (team?teamRequest(s,{action:"team_read",teamId:row.team,projectId:row.id,revision:row.revision}):collabRequest(s,{action:"collab_read",projectId:row.id,revision:row.revision}));
 const p=data.project;
 if(!(team?teamProjectRow(p,row.team):collabRow(p)&&p.state==="active")||p.revision!==row.revision||p.id!==row.id||p.role!==row.role||p.owner!==row.owner)throw Error("Shared revision could not be verified.");
 const remote=cloudValidatePayload({name:p.name,payload:{files:data.files,buildMemory:[]}}).files;
 if(!(team?teamCurrent(s):collabCurrent(s)))return;
 const local=collabSnapshot(s.target,p.name).files;
 const paths=[...new Set([...Object.keys(local),...Object.keys(remote)])].filter(path=>local[path]!==remote[path]).sort();
 const select=$("comparePath");
 select.replaceChildren(...paths.map(path=>new Option((!own(remote,path)?"Local only":!own(local,path)?"Shared only":"Changed")+" · "+path,path)));
 select.disabled=!paths.length;
 $("compareStatus").textContent=paths.length+" eligible file difference(s) against "+row.revision.slice(0,8)+". Protected files omitted. This view makes no changes.";
 select.onchange=()=>{
  for(const [id,map] of [["compareLocal",local],["compareRemote",remote]])$(id).textContent=own(map,select.value)?map[select.value]:"—";
 };
 select.onchange();$("sharedCompare").showModal();
}
$("compareClose").onclick=()=>$("sharedCompare").close();
$("sharedCompare").onclose=()=>{
 $("comparePath").onchange=null;$("comparePath").replaceChildren();
 $("compareLocal").textContent=$("compareRemote").textContent="";
};
for(const id of ["collabDialog","teamDialog"])$(id).addEventListener("close",()=>$("sharedCompare").close());

// A bounded replicated sequence. Each insert names its predecessor, each
// deletion names exactly the observed characters. Sibling inserts are ordered
// by Lamport clock and actor, never arrival order. Base IDs are deterministic.
// A full operation set on join/renewal also repairs dropped Broadcast packets.
function draftValid(text){
 return typeof text==="string"&&text.length<=12000&&!cloudBinary("draft.txt",text)&&!cloudCredentialText(text)&&!collabExtraCredential(text)&&!/[\r\ud800-\udfff]/u.test(text);
}
function draftSequence(base,ops){
 const fail=()=>{throw Error("Invalid or oversized draft update.");};
 if(!Array.isArray(ops)||ops.length>360||JSON.stringify(ops).length>24000)fail();
 const nodes=new Map(),deleted=new Set();
 const root={children:[]};nodes.set("",root);
 let clock=0;
 function insert(id,after,text){
  let parent=nodes.get(after);
  if(!parent||nodes.size+text.length>24001)fail();
  let i=0;
  for(const ch of text){
   const node={id:id+"."+i++,ch,children:[]};
   parent.children.push(node);nodes.set(node.id,node);parent=node;
  }
 }
 insert("0","",base);
 const seen=new Map();
 for(const op of ops){
  if(!Array.isArray(op)||op.length!==4||typeof op[0]!=="string"||!/^\d{6}-[a-f0-9]{16}$/.test(op[0])||op[0][0]==="9"||!+op[0].slice(0,6)||typeof op[1]!=="string"||!Array.isArray(op[2])||!draftValid(op[3]))fail();
  if(seen.has(op[0])&&JSON.stringify(op)!==JSON.stringify(seen.get(op[0])))fail();
  seen.set(op[0],op);
 }
 for(const id of [...seen.keys()].sort()){
  const [,after,remove,text]=seen.get(id);
  for(const x of remove){if(!x||!nodes.has(x))fail();deleted.add(x);}
  insert(id,after,text);clock=+id.slice(0,6);
 }
 const stack=[...root.children],chars=[],ids=[];
 while(stack.length){
  const n=stack.pop();
  if(!deleted.has(n.id)){ids.push(n.id);chars.push(n.ch);}
  stack.push(...n.children);
 }
 const text=chars.join("");
 if(!draftValid(text))fail();
 return {ops:[...seen.values()],text,ids,chars,clock};
}
function draftLocal(s,value){
 const old=s.doc;
 if(value===old.text)return;
 if(!draftValid(value))throw Error("Remove protected data or shorten your draft.");
 const chars=Array.from(value);
 let left=0,right=0;
 while(left<chars.length&&chars[left]===old.chars[left])left++;
 while(left+right<Math.min(chars.length,old.chars.length)&&chars.at(-1-right)===old.chars.at(-1-right))right++;
 const op=[String(old.clock+1).padStart(6,"0")+"-"+s.actor,old.ids[left-1]||"",old.ids.slice(left,old.ids.length-right),chars.slice(left,chars.length-right).join("")];
 const next=draftSequence(s.base,old.ops.concat([op]));
 if(next.text!==value)throw Error("Draft could not be merged.");
 s.doc=next;s.dirty=true;
}
let draftSession=null;
function draftCurrent(s){
 const link=liveProjectLink(project);
 return draftSession===s&&$("draftDialog").open&&s.target===project&&s.path===file&&!!link&&link.projectId===s.projectId&&link.teamId===s.teamId&&link.revision===s.revision&&link.account===s.account;
}
function draftEnd(s,message){
 if(!s||draftSession!==s)return;
 s.live=false;clearInterval(s.sendTimer);clearTimeout(s.renew);clearTimeout(s.stopTimer);clearTimeout(s.joinTimer);
 s.controller?.abort();s.key=null;
 if(s.channel){const channel=s.channel;s.channel=null;void window.quantumStudioSupabase.removeChannel(channel).catch(()=>{});}
 $("draftText").readOnly=true;$("draftStop").hidden=true;$("draftInvite").hidden=true;
 $("draftStatus").textContent=message;
 const text=$("draftText").value;
 $("draftApply").disabled=!draftCurrent(s)||text===s.base||!draftValid(text);
}
const draftHex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
function draftActive(s){return s.live&&draftCurrent(s)&&!document.hidden&&performance.now()<s.until&&Date.now()<s.expires;}
async function draftTicket(s){
 const auth=async()=>{
  const session=(await cloudAwait(window.quantumStudioSupabase.auth.getSession()))?.data?.session;
  if(!session?.access_token||session.user?.id!==s.account||session.user.is_anonymous!==false||!draftCurrent(s))throw Error("Account changed.");
  return session.access_token;
 };
 const token=await auth();
 if(!s.live)return;
 const start=performance.now(),wall=Date.now();
 const response=await fetch("/api/github",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},credentials:"same-origin",signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(12000)]),
  body:JSON.stringify({action:"team_draft_ticket",teamId:s.teamId,projectId:s.projectId,scope:s.scope,room:s.room,revision:s.revision})});
 if(!response.ok)throw Error("Access expired.");
 const d=await response.json();
 await auth();
 if(!s.live)return;
 if(d.accountId!==s.account||d.scope!==s.scope||d.teamId!==s.teamId||d.projectId!==s.projectId||d.revision!==s.revision||!["owner","editor"].includes(d.role)||!Number.isSafeInteger(d.epoch)||!Number.isInteger(d.ttl)||d.ttl<1||d.ttl>20000||![d.topic,d.key].every(x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x))||s.topic&&s.topic!==d.topic)throw Error("Unverified access.");
 const key=await crypto.subtle.importKey("raw",new Uint8Array(d.key.match(/../g).map(x=>parseInt(x,16))),"AES-GCM",false,["encrypt","decrypt"]);
 if(!s.live||!draftCurrent(s))return;
 s.key=key;s.epoch=d.epoch;s.topic=d.topic;s.until=start+d.ttl;s.expires=wall+d.ttl;s.sync=true;
 s.renew=setTimeout(()=>{
  if(!s.live||!draftCurrent(s)||document.hidden||++s.checks>=30)return draftEnd(s,"Live access paused. Review your current draft.");
  draftTicket(s).catch(()=>draftEnd(s,"Access, quota or revision changed. Sharing stopped. Review your draft."));
 },d.ttl+50);
}
async function draftSend(s){
 if(!draftActive(s)||!s.connected||s.sending||s.composing)return;
 s.sending=true;
 try{
  draftLocal(s,$("draftText").value);
  if(!s.dirty&&!s.sync)return;
  if(++s.sent>400)throw Error("Draft limit.");
  const key=s.key,epoch=s.epoch,iv=crypto.getRandomValues(new Uint8Array(12));
  const packet={actor:s.actor,hello:s.sync,ops:s.doc.ops};
  s.sync=s.dirty=false;
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(JSON.stringify(packet)));
  if(!draftActive(s)||key!==s.key){s.dirty=true;return;}
  s.bytes+=Math.ceil((data.byteLength+12)/3)*4;
  if(s.bytes>2000000)throw Error("Sharing allowance reached.");
  const status=await s.channel.send({type:"broadcast",event:"edit",payload:{epoch,data:btoa(String.fromCharCode(...iv,...new Uint8Array(data)))}});
  if(status!=="ok")throw Error("Connection lost.");
 }catch{if(s.live)draftEnd(s,"Sharing stopped due to a connection, size or protected text check. Copy or review your draft.");}
 finally{s.sending=false;}
}
async function draftReceive(s,p){
 if(!draftActive(s)||s.composing||s.stopping||p?.epoch!==s.epoch||typeof p.data!=="string"||p.data.length>99000)return;
 if(++s.received>3600||(s.receivedBytes+=p.data.length)>16000000)return draftEnd(s,"Incoming draft limit reached. Review your copy.");
 const key=s.key;
 let packet;
 try{
  const bytes=Uint8Array.from(atob(p.data),ch=>ch.charCodeAt(0));
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
  packet=JSON.parse(new TextDecoder().decode(clear));
 }catch{return;}
 if(!draftActive(s)||s.key!==key||s.composing||s.stopping||!packet||typeof packet.actor!=="string"||!/^[0-9a-f]{16}$/.test(packet.actor)||s.actor===packet.actor||!Array.isArray(packet.ops))return;
 const area=$("draftText");
 try{
  draftLocal(s,area.value);
  const other=draftSequence(s.base,packet.ops),merged=new Map(s.doc.ops.map(op=>[op[0],op]));
  for(const op of other.ops){
   if(merged.has(op[0])&&JSON.stringify(merged.get(op[0]))!==JSON.stringify(op))throw Error("Mismatched draft.");
   merged.set(op[0],op);
  }
  const next=draftSequence(s.base,[...merged.values()]);
  if(packet.hello===true&&other.ops.length<next.ops.length)s.dirty=true;
  if(next.text!==s.doc.text){
   const positions=[area.selectionStart,area.selectionEnd].map(pos=>{
    let i=Array.from(area.value.slice(0,pos)).length;
    while(i){const idx=next.ids.indexOf(s.doc.ids[--i]);if(idx>=0)return next.chars.slice(0,idx+1).join("").length;}
    return 0;
   });
   area.value=next.text;area.setSelectionRange(...positions);
  }
  s.doc=next;
  $("draftStatus").textContent="Editor joined · Live draft only. Stop and review before saving.";
 }catch{draftEnd(s,"Could not safely combine edits. Sharing stopped. Review the local draft.");}
}
$("draftOpen").onclick=()=>{
 if(!liveCollab||!liveCurrent(liveCollab)||$("draftOpen").hidden||!file||activeJob||githubBusy)return;
 const link=liveProjectLink(project),base=editorGet();
 if(!draftValid(base)||cloudSensitive(file)||cloudBinary(file,base)||collabExtraCredential(file)||cloudCredentialText(file)||collabUnsafeLabel(file)||/(^|\/)\.git(\/|$)/i.test(file))return toast("Choose an eligible text file up to 12,000 characters.");
 if(!window.quantumStudioSupabase?.channel||!crypto.subtle)return toast("Realtime is unavailable in this browser.");
 stopLiveCollaboration();
 draftSession={...link,target:project,path:file,base,actor:draftHex(crypto.getRandomValues(new Uint8Array(8))),doc:draftSequence(base,[]),sent:0,bytes:0,receivedBytes:0,checks:0,received:0,controller:new AbortController()};
 $("draftPath").textContent=file+" · "+link.scope+" · "+link.revision.slice(0,8);
 $("draftInvite").hidden=true;$("draftCode").value=crypto.randomUUID();$("draftSetup").hidden=false;
 $("draftBase").textContent=$("draftText").value=base;$("draftText").readOnly=true;$("draftApply").disabled=true;
 $("draftStatus").textContent="Private draft ready. No edits shared yet.";$("draftDialog").showModal();
};
$("draftJoin").onclick=async()=>{
 const s=draftSession,code=$("draftCode").value.trim().toLowerCase();
 if(!s||s.live||!draftCurrent(s))return;
 if(!cloudUUID(code)){$("draftStatus").textContent="Enter a valid room code.";return;}
 s.live=true;$("draftSetup").hidden=true;$("draftStop").hidden=false;
 $("draftStatus").textContent="Checking editor access…";
 try{
  s.room=draftHex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([code,s.path,s.base])))));
  await draftTicket(s);
  if(!s.live||!draftCurrent(s))return;
  s.joinTimer=setTimeout(()=>draftEnd(s,"Could not join Realtime. Local files unchanged."),12000);
  s.stopTimer=setTimeout(()=>draftEnd(s,"Five minutes elapsed. Review this draft before applying."),300000);
  s.channel=window.quantumStudioSupabase.channel("qc-draft-"+s.topic,{config:{broadcast:{ack:true,self:false}}});
  s.channel.on("broadcast",{event:"edit"},e=>void draftReceive(s,e.payload)).subscribe(status=>{
   if(!s.live||!draftCurrent(s))return;
   if(status!=="SUBSCRIBED"){draftEnd(s,"Connection closed. Review your draft.");return;}
   clearTimeout(s.joinTimer);s.connected=true;$("draftText").readOnly=false;$("draftInvite").hidden=false;$("draftInviteCode").textContent=code;
   $("draftStatus").textContent="Connected · Waiting for a matching editor. Draft edits are shared.";
   s.sendTimer=setInterval(()=>void draftSend(s),500);void draftSend(s);
  });
 }catch{draftEnd(s,"Could not join. Check editor access, revision, live quota and connection.");}
};
$("draftText").oncompositionstart=()=>{if(draftSession)draftSession.composing=true;};
$("draftText").oncompositionend=()=>{if(draftSession)draftSession.composing=false;};
$("draftStop").onclick=async()=>{
 const s=draftSession;if(!s?.live||s.composing||s.stopping)return;
 s.stopping=true;$("draftText").readOnly=true;clearInterval(s.sendTimer);
 $("draftStatus").textContent="Finishing the last update…";
 const waitUntil=performance.now()+2500;
 while(s.live&&s.sending&&performance.now()<waitUntil)await new Promise(resolve=>setTimeout(resolve,25));
 if(!s.live)return;
 if(!s.sending)await draftSend(s);
 if(s.live)draftEnd(s,s.sending||s.dirty||s.doc.text!==$("draftText").value?"Stopped. The last edit may be local only. Review your copy.":"Sharing stopped. Review your copy. Confirm the last edits with your teammate.");
};
$("draftApply").onclick=async()=>{
 const s=draftSession,result=$("draftText").value;
 if(!s||s.live||s.busy||result===s.base||!draftValid(result)||!draftCurrent(s))return;
 s.busy=true;
 try{
  await flushWorkspace();
  if(!draftCurrent(s)||activeJob||githubBusy||editorGet()!==s.base||project.files[s.path]!==s.base)throw Error("Workspace changed. Copy your draft before closing.");
  const before={...project.files},after={...before,[s.path]:result};
  if(Object.values(after).reduce((n,v)=>n+new TextEncoder().encode(v).length,0)>10000000)throw Error("Project size limit reached.");
  commitFiles(after,false,undefined,"Before shared draft");
  undoStack.push({projectId:project.id,files:before,after:{...after},file,priorMemory:history.slice()});
  if(undoStack.length>20)undoStack.shift();
  editorSet(result);await flushWorkspace();
  if(draftCurrent(s)){$("draftDialog").close();render();toast("Draft saved locally. Publish separately when ready.");}
 }catch(e){$("draftStatus").textContent=e.message;}
 finally{s.busy=false;}
};
function closeDraft(force=false){
 const s=draftSession;
 if(!s||!force&&(s.busy||$("draftText").value!==s.base&&!confirm("Close and discard this draft?")))return;
 draftEnd(s,"");$("draftDialog").close();
}
$("draftClose").onclick=()=>closeDraft();
$("draftDialog").oncancel=e=>{e.preventDefault();closeDraft();};
$("draftDialog").onclose=()=>{
 draftEnd(draftSession,"");draftSession=null;
 $("draftInviteCode").textContent=$("draftCode").value=$("draftText").value=$("draftBase").textContent="";
};
document.addEventListener("visibilitychange",()=>{if(document.hidden&&draftSession?.live)draftEnd(draftSession,"Sharing stopped while hidden. Review this draft.");});
window.addEventListener("pagehide",()=>closeDraft(true));
window.quantumStudioSupabase?.auth?.onAuthStateChange?.((event,session)=>{
 if(event==="INITIAL_SESSION")return;
 if(draftSession&&(event==="SIGNED_OUT"||session?.user?.id!==draftSession.account))closeDraft(true);
 if($("sharedCompare").open)$("sharedCompare").close();
});

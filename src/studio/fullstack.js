// The bridge and its worker live only inside a disposable opaque-origin
// preview. No project request is forwarded through the Studio account.
function studioApiWorker(){
 const send=self.postMessage.bind(self);
 self.onmessage=async({data})=>{
  const {id,path,method,body}=data;
  try{
   const request=new Request("https://studio.invalid"+path,{method,...(method==="POST"?{headers:{"Content-Type":"application/json"},body}:{})});
   const res=await handle(request);
   if(!(res instanceof Response)||res.status>=300&&res.status<400)throw Error();
   const text=await res.text();
   if(new TextEncoder().encode(text).length>16000)throw Error();
   const type=res.headers.get("content-type")?.split(";")[0];
   send({id,status:res.status,text,type:type==="application/json"?type:"text/plain"});
  }catch{send({id,status:500,type:"text/plain",text:"Local handler failed or returned an unsupported response."});}
 };
 if(typeof handle!=="function")throw Error("Define handle(request) in server.js.");
 send({ready:true});
}
function studioApiBridge(source,nonce){
 const post=parent.postMessage.bind(parent);
 const notify=(state,extra={})=>post({kind:"qc-local-api",nonce,state,...extra},"*");
 const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
 const worker=new Worker(url),pending=new Map();
 URL.revokeObjectURL(url);
 let calls=0,stopped=false;
 function stop(){
  if(stopped)return;
  stopped=true;worker.terminate();
  for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(Error("Local API stopped."));}
  pending.clear();notify("stopped");
 }
 worker.onerror=e=>{e.preventDefault();stop();};
 worker.onmessage=({data})=>{
  if(stopped)return;
  if(data?.ready){notify("ready");return;}
  const entry=pending.get(data?.id);
  if(!entry)return;
  const {status,text,type}=data;
  if(!Number.isInteger(status)||status<200||status>599||status>=300&&status<400||typeof text!=="string"||new TextEncoder().encode(text).length>16000)return stop();
  const res=new Response([204,205,304].includes(status)?null:text,{status,headers:{"Content-Type":type==="application/json"?type:"text/plain"}});
  pending.delete(data.id);clearTimeout(entry.timer);entry.resolve(res);
  notify("response",{method:entry.method,status,count:calls});
 };
 window.qcLocalApi=true;
 window.fetch=async(path,init={})=>{
  const method=init.method||"GET",body=init.body??"";
  if(stopped||typeof path!=="string"||path.length>200||!/^\/api\/[a-z0-9_/-]+(?:\?[a-z0-9_=&+-]*)?$/i.test(path)||!["GET","POST"].includes(method)||
     typeof body!=="string"||new TextEncoder().encode(body).length>4000||method==="GET"&&body||pending.size>=4||calls>=60)throw Error("Use local GET or JSON POST to /api/... within the preview limits.");
  if(method==="POST")JSON.parse(body);
  const id=++calls;
  return new Promise((resolve,reject)=>{
   pending.set(id,{resolve,reject,method,timer:setTimeout(stop,2000)});
   worker.postMessage({id,method,path,body});
  });
 };
 addEventListener("pagehide",stop,{once:true});
}
let localApiSession=null;
function endLocalApi(message=""){
 const s=localApiSession;localApiSession=null;
 if(s){clearTimeout(s.deadline);clearTimeout(s.startup);window.removeEventListener("message",s.receive);}
 $("localApiFrame").replaceChildren();$("localApiStatus").textContent=message;
 $("localApiStop").disabled=true;$("localApiStart").disabled=false;
}
function startLocalApi(){
 if(localApiSession||terminalJob||activeJob||githubBusy||!$("localApiDialog").open)return;
 const files={...project.files,...(file?{[file]:editorGet()}:{})},backend=files["server.js"];
 try{
  if(typeof backend!=="string"||!backend.trim()||runBytes(backend)>80000||cloudCredentialText(backend)||collabExtraCredential(backend)||cloudBinary("server.js",backend))throw Error("Use a non-sensitive server.js up to 80 KB with a handle(request) function.");
  const nonce=previewStorageNonce();
  const prepared=studioDebugDocument(files,nonce,null,backend);
  const frame=document.createElement("iframe");
  frame.setAttribute("sandbox","allow-scripts");frame.referrerPolicy="no-referrer";frame.title="Local full-stack preview";
  const s={target:project,frame,loaded:false};localApiSession=s;
  s.receive=e=>{
   const d=e.data;
   if(localApiSession!==s||s.target!==project||e.source!==frame.contentWindow||e.origin!=="null"||d?.kind!=="qc-local-api"||d.nonce!==nonce)return;
   if(d.state==="stopped"){endLocalApi("Local handler stopped. Check server.js and its two-second request limit.");return;}
   if(d.state==="ready"){clearTimeout(s.startup);$("localApiStatus").textContent="Local API ready · state lasts until Stop, Close or timeout.";return;}
   if(d.state==="response"&&["GET","POST"].includes(d.method)&&Number.isInteger(d.status)&&d.status>=200&&d.status<600&&Number.isInteger(d.count)&&d.count>0&&d.count<=60)
    $("localApiStatus").textContent="Local API · "+d.method+" "+d.status+" · "+d.count+"/60 requests";
  };
  frame.onload=()=>{if(localApiSession===s){if(s.loaded)endLocalApi("Navigation ended this session.");s.loaded=true;}};
  s.startup=setTimeout(()=>endLocalApi("Could not start the local worker. Check server.js and browser support."),4500);
  s.deadline=setTimeout(()=>endLocalApi("Preview ended after five minutes."),300000);
  window.addEventListener("message",s.receive);
  $("localApiStart").disabled=true;$("localApiStop").disabled=false;
  $("localApiStatus").textContent="Starting local worker…";
  frame.srcdoc=prepared.srcdoc;$("localApiFrame").replaceChildren(frame);
 }catch(e){endLocalApi(e.message);}
}
$("localApiOpen").onclick=()=>{
 if(terminalJob||activeJob||githubBusy)return;
 $("localApiDialog").showModal();
 endLocalApi("Ready to run index.html and server.js in this browser.");
};
$("localApiStart").onclick=startLocalApi;
$("localApiStop").onclick=()=>endLocalApi("Stopped. Temporary server state was cleared.");
$("localApiClose").onclick=()=>$("localApiDialog").close();
$("localApiDialog").onclose=()=>endLocalApi();
$("terminalDialog").addEventListener("close",()=>{if($("localApiDialog").open)$("localApiDialog").close();});
window.addEventListener("pagehide",()=>endLocalApi());

// Map plain HTML leaves back to exact source ranges. Parse in a detached
// template and build the canvas from text and allowlisted properties only.
let visualSession=null;
function visualLeaves(source){
  if(source.length>300000)throw Error("Choose an HTML file under 300,000 characters.");
  const marker="data-q-"+crypto.randomUUID();
  const candidates=[];
  const pattern=/<(h[1-6]|p|button|a|span|li|label|strong|small|blockquote)(?=[\s>])([^<>]*)>([^<>]{1,3000})<\/\1\s*>/gi;
  const marked=source.replace(pattern,(raw,tag,attrs,body,start)=>{
    if(candidates.length>=150||!body.trim()||/[{}]/.test(body)||/[\r\n]/.test(body.trim()))return raw;
    const index=candidates.push({raw,tag,attrs,body,start})-1;
    return "<"+tag+" "+marker+'="'+index+'"'+raw.slice(tag.length+1);
  });
  const template=document.createElement("template");
  template.innerHTML=marked;
  const leaves=[];
  for(const node of template.content.querySelectorAll("["+marker+"]")){
    const item=candidates[Number(node.getAttribute(marker))];
    if(!item||node.localName!==item.tag.toLowerCase()||node.closest("svg,math,noscript,select")||node.childElementCount)continue;
    const text=node.textContent.trim();
    if(!text||text.length>1000)continue;
    const style=node.getAttribute("style");
    const match=/\sstyle\s*=\s*(["'])([^"']*)\1/i.exec(item.attrs);
    const canStyle=style===null||!!(match&&match[2]===style&&!/[{}<>]|\/\*|url\s*\(/i.test(style));
    const attributes=Array.from(node.attributes)
      .filter(attr=>attr.name!==marker&&attr.name!=="style")
      .map(attr=>[attr.name,attr.value]);
    const styles=Object.fromEntries(["font-size","text-align","color","all"].map(key=>[key,{value:node.style.getPropertyValue(key),priority:node.style.getPropertyPriority(key)}]));
    leaves.push({...item,text,style,match,canStyle,attributes,styles});
  }
  return leaves;
}
function visualRules(item){
  const rules=[];
  const add=(property,value)=>{
    const priority=item.styles[property]?.priority==="important"||item.styles.all?.priority==="important"?"important":"";
    const normalized=document.createElement("span").style;
    normalized.setProperty(property,value,priority);
    rules.push({property,value,normalized:normalized.getPropertyValue(property),priority});
  };
  const size=$("visualSize").value;
  const align=$("visualAlign").value;
  const color=$("visualColor").value;
  if(item.canStyle){
    if(size&&Number.isInteger(+size)&&+size>=10&&+size<=96)add("font-size",Number(size)+"px");
    if(["left","center","right"].includes(align))add("text-align",align);
    if($("visualTint").checked&&/^#[a-f0-9]{6}$/i.test(color))add("color",color);
  }
  return rules;
}
function visualDraft(){
  const s=visualSession,item=s.items[s.index],text=$("visualText").value.trim();
  const rules=visualRules(item).map(rule=>rule.property+":"+rule.value+(rule.priority?" !important":""));
  let attrs=item.attrs;
  if(rules.length){
    const css=rules.join(";")+";";
    if(item.style===null)attrs+=' style="'+css+'"';
    else{
      const end=item.match.index+item.match[0].length-1;
      attrs=attrs.slice(0,end)+";"+css+attrs.slice(end);
    }
  }
  const escaped=text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const body=text===item.text?item.body:item.body.replace(item.body.trim(),()=>escaped);
  const replacement="<"+item.tag+attrs+">"+body+item.raw.slice(item.tag.length+2+item.attrs.length+item.body.length);
  const button=$("visualCanvas").children[s.index];
  button.textContent=text;
  button.style.cssText=rules.join(";");
  $("visualBefore").textContent=item.raw;
  $("visualAfter").textContent=replacement;
  $("visualApply").disabled=s.busy||!text||text.length>1000||replacement===item.raw||!$("visualSize").validity.valid;
  return replacement;
}
function selectVisual(index){
  const s=visualSession;
  if(!s||s.busy||s.index===index)return;
  if(s.index>=0){
    const item=s.items[s.index];
    const dirty=$("visualText").value.trim()!==item.text||$("visualSize").value!==""||$("visualAlign").value!==""||$("visualTint").checked;
    if(dirty&&!confirm("Discard unsaved changes to this block?"))return;
  }
  s.index=index;
  const item=s.items[index];
  Array.from($("visualCanvas").children).forEach((button,i)=>{
    button.textContent=s.items[i].text;
    button.style.cssText="";
    button.setAttribute("aria-pressed",String(i===index));
  });
  $("visualText").value=item.text;
  $("visualSize").value="";
  $("visualAlign").value="";
  $("visualTint").checked=false;
  $("visualStyle").disabled=!item.canStyle;
  $("visualStatus").textContent=item.canStyle?"Review one element at a time.":"Complex inline style preserved. Text edits only.";
  visualDraft();
}
$("visualOpen").onclick=async()=>{
  if(activeJob||githubBusy||visualSession)return toast("Finish the current operation first.");
  const target=project;
  if(!save())return;
  try{
    await flushWorkspace();
    if(target!==project||activeJob||githubBusy||visualSession)return;
    const path=/\.html?$/i.test(file)?file:["index.html","index.htm"].find(p=>own(project.files,p));
    if(!path||sensitivePath(path))return toast("Open a static HTML file to use Visual Builder.");
    const source=project.files[path],items=visualLeaves(source);
    if(!items.length)return toast("No supported plain text elements. Try a heading, paragraph or button.");
    visualSession={target,path,source,items,index:-1,busy:false};
    $("visualPath").textContent=path;
    const canvas=$("visualCanvas");
    canvas.replaceChildren();
    items.forEach((item,i)=>{
      const button=document.createElement("button");
      button.type="button";
      button.dataset.tag=item.tag.toLowerCase();
      button.onclick=()=>selectVisual(i);
      canvas.append(button);
    });
    selectVisual(0);
    $("visualDialog").showModal();
  }catch(error){visualSession=null;toast(error.message);}
};
$("visualPanel").oninput=event=>{
  if(event.target===$("visualColor"))$("visualTint").checked=true;
  visualDraft();
};
$("visualClose").onclick=()=>$("visualDialog").close();
$("visualDialog").onclose=()=>{visualSession=null;};
$("visualDialog").oncancel=event=>{if(visualSession?.busy)event.preventDefault();};
$("visualApply").onclick=async()=>{
  const s=visualSession;
  if(!s||s.busy)return;
  const replacement=visualDraft(),item=s.items[s.index];
  if($("visualApply").disabled)return;
  s.busy=true;
  $("visualPanel").inert=true;
  try{
    if(project!==s.target)throw Error("Project changed. Reopen Visual Builder.");
    if(!save())throw Error("Local save failed.");
    await flushWorkspace();
    if(project!==s.target||activeJob||githubBusy||project.files[s.path]!==s.source||
       (file===s.path&&editorGet()!==s.source))throw Error("Project changed. Reopen Visual Builder.");
    const result=s.source.slice(0,item.start)+replacement+s.source.slice(item.start+item.raw.length);
    const parsed=visualLeaves(result).find(x=>x.start===item.start);
    if(!parsed||parsed.text!==$("visualText").value.trim()||
       JSON.stringify(parsed.attributes)!==JSON.stringify(item.attributes))
      throw Error("Edit cannot be represented safely in HTML.");
    for(const rule of visualRules(item)){
      if(parsed.styles[rule.property]?.value!==rule.normalized||parsed.styles[rule.property]?.priority!==rule.priority)
        throw Error("This inline style could not be changed reliably. Edit it in Code or change text only.");
    }
    const before={...project.files},after={...before,[s.path]:result};
    if(new TextEncoder().encode(result).length>1000000||Object.values(after).reduce((n,v)=>n+new TextEncoder().encode(v).length,0)>10000000)
      throw Error("Workspace size limit reached.");
    commitFiles(after,false,undefined,"Before visual edit");
    undoStack.push({projectId:project.id,files:before,after:{...after},file,priorMemory:history.slice()});
    if(undoStack.length>20)undoStack.shift();
    if(file===s.path)editorSet(result);
    await flushWorkspace();
    $("visualDialog").close();
    render();
    toast("Visual edit saved locally. Use Run to preview or Undo to restore.");
  }catch(error){$("visualStatus").textContent=error.message;}
  finally{s.busy=false;$("visualPanel").inert=false;}
};

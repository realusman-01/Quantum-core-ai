// Map plain HTML leaves back to exact source ranges. Parse in a detached
// template and build the canvas from text and allowlisted properties only.
let visualSession=null;
const VISUAL_FLOW_PARENTS=new Set(["fragment","body","main","section","article","div","header","footer","aside","nav","figure","figcaption","blockquote"]);
const VISUAL_LIST_PARENTS=new Set(["ul","ol"]);
const VISUAL_COMPONENTS=Object.freeze({
 heading:{label:"Heading",markup:"<h2>Section heading</h2>"},
 paragraph:{label:"Paragraph",markup:"<p>Add your text here.</p>"},
 button:{label:"Button",markup:'<button type="button">Call to action</button>'},
 link:{label:"Link",markup:'<a href="#">Learn more</a>'},
 listitem:{label:"List item",markup:"<li>New list item</li>"}
});
function visualComponent(key){return Object.prototype.hasOwnProperty.call(VISUAL_COMPONENTS,key)?VISUAL_COMPONENTS[key]:null;}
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
  const leaves=[],byNode=new Map();
  for(const node of template.content.querySelectorAll("["+marker+"]")){
    const item=candidates[Number(node.getAttribute(marker))];
    if(!item||node.localName!==item.tag.toLowerCase()||node.namespaceURI!=="http://www.w3.org/1999/xhtml"||node.closest("svg,math,noscript,select")||node.childElementCount)continue;
    const text=node.textContent.trim();
    if(!text||text.length>1000)continue;
    const style=node.getAttribute("style");
    const match=/\sstyle\s*=\s*(["'])([^"']*)\1/i.exec(item.attrs);
    const canStyle=style===null||!!(match&&match[2]===style&&!/[{}<>]|\/\*|url\s*\(/i.test(style));
    const attributes=Array.from(node.attributes)
      .filter(attr=>attr.name!==marker&&attr.name!=="style")
      .map(attr=>[attr.name,attr.value]);
    const styles=Object.fromEntries(["font-size","text-align","color","all"].map(key=>[key,{value:node.style.getPropertyValue(key),priority:node.style.getPropertyPriority(key)}]));
    const parentTag=node.parentElement?.localName||(node.parentNode===template.content?"fragment":"other");
    // Structural operations are conservative: no table, form, template or
    // inline/nested contexts. Plain text/style edits remain available there.
    const structural=!node.closest("table,form,template,textarea,select,datalist,ruby,svg,math,noscript")&&
      (VISUAL_FLOW_PARENTS.has(parentTag)||VISUAL_LIST_PARENTS.has(parentTag)&&node.localName==="li");
    const entry={...item,text,style,match,canStyle,attributes,styles,parentTag,structural,prevStart:null,nextStart:null};
    leaves.push(entry);byNode.set(node,entry);
  }
  // DOM sibling identity alone is insufficient (HTML can repair malformed
  // nesting). Require exact source ordering and whitespace-only gaps too.
  for(const [node,entry] of byNode){
    if(!entry.structural)continue;
    const next=byNode.get(node.nextElementSibling);
    if(next?.structural&&next.parentTag===entry.parentTag&&next.start>=entry.start+entry.raw.length&&/^\s*$/.test(source.slice(entry.start+entry.raw.length,next.start))){
      entry.nextStart=next.start;next.prevStart=entry.start;
    }
  }
  return leaves.sort((a,b)=>a.start-b.start);
}
// A static append slot is allowed only when an inert probe actually parses as
// a root-level HTML paragraph. A script/comment/unclosed container cannot
// accidentally become a component destination.
function visualAppendAnchor(source){
  if(source.length>300000)return null;
  const closings=[...source.matchAll(/<\/body\s*>/gi)];
  if(!closings.length&&/<\/?(?:html|head|body)(?=[\s>])/i.test(source))return null;
  const at=closings.at(-1)?.index??source.length;
  const marker="data-q-"+crypto.randomUUID(),template=document.createElement("template");
  template.innerHTML=source.slice(0,at)+`<p ${marker}>Builder anchor</p>`+source.slice(at);
  const node=template.content.querySelector("["+marker+"]");
  return node?.namespaceURI==="http://www.w3.org/1999/xhtml"&&node.localName==="p"&&node.parentNode===template.content?at:null;
}
function visualCanInsert(item,key){return !!visualComponent(key)&&!!item?.structural&&(VISUAL_LIST_PARENTS.has(item.parentTag)?key==="listitem":VISUAL_FLOW_PARENTS.has(item.parentTag)&&key!=="listitem");}
function visualSeparator(source,at){
  const line=source.lastIndexOf("\n",Math.max(0,at-1))+1,indent=source.slice(line,at);
  return /^[\t ]*$/.test(indent)?(source.includes("\r\n")?"\r\n":"\n")+indent:"";
}
function visualPatch(source,start,end,replacement,label,expected){
  const result=source.slice(0,start)+replacement+source.slice(end);
  if(result===source)throw Error("That change leaves the component order unchanged.");
  const parsed=visualLeaves(result),byStart=new Map(parsed.map(item=>[item.start,item]));
  const previous=visualLeaves(source),delta=replacement.length-(end-start);
  // Reject parser repair that changes any recognized block outside the patch.
  // This also fails closed when the bounded outline cannot represent the new
  // block without dropping previously visible ones.
  let affected=0;
  for(const old of previous){
    if(start<end&&old.start>=start&&old.start<end){affected++;continue;}
    const at=old.start>=end?old.start+delta:old.start,got=byStart.get(at);
    if(!got||got.raw!==old.raw||got.parentTag!==old.parentTag||got.structural!==old.structural)throw Error("The layout change affects another block. Edit this section in Code instead.");
  }
  if(parsed.length!==previous.length-affected+expected.length)throw Error("The layout exceeds the supported outline or changes another block. Edit this section in Code instead.");
  for(let i=0;i<expected.length;i++){
    const want=expected[i],got=byStart.get(want.start);
    if(!got?.structural||got.raw!==want.raw||got.parentTag!==want.parentTag||(i>0&&byStart.get(expected[i-1].start)?.nextStart!==want.start))
      throw Error("The HTML structure is ambiguous. Edit this section in Code instead.");
  }
  return {start,end,replacement,result,label,items:parsed,before:source.slice(start,end),after:replacement};
}
function visualInsertPatch(s,key,index,where){
  const component=visualComponent(key);
  if(!component)throw Error("Choose a supported component first.");
  if(where==="end"){
    const at=visualAppendAnchor(s.source);
    if(at===null||key==="listitem")throw Error("No safe document-end insertion point for this component.");
    const separator=visualSeparator(s.source,at),prefix=at>0&&!/[\r\n\t ]/.test(s.source[at-1])?(separator||"\n"):"";
    const suffix=at<s.source.length?(separator||"\n"):"";
    return visualPatch(s.source,at,at,prefix+component.markup+suffix,"Insert "+component.label+" at document end",[{start:at+prefix.length,raw:component.markup,parentTag:"fragment"}]);
  }
  const item=s.items[index];
  if(!visualCanInsert(item,key)||!["before","after"].includes(where))throw Error("Choose a compatible text block or list item.");
  const sep=visualSeparator(s.source,item.start),insertFirst=where==="before";
  const replacement=insertFirst?component.markup+sep+item.raw:item.raw+sep+component.markup;
  const raw=insertFirst?[component.markup,item.raw]:[item.raw,component.markup];
  const expected=[{start:item.start,raw:raw[0],parentTag:item.parentTag},{start:item.start+raw[0].length+sep.length,raw:raw[1],parentTag:item.parentTag}];
  return visualPatch(s.source,item.start,item.start+item.raw.length,replacement,"Insert "+component.label+" "+where+" selected block",expected);
}
function visualCanMove(items,from,to){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from===to||!items[from]?.structural||!items[to]?.structural)return false;
  const first=Math.min(from,to),last=Math.max(from,to);
  for(let i=first;i<last;i++)if(items[i].nextStart!==items[i+1].start||items[i+1].prevStart!==items[i].start)return false;
  return true;
}
function visualRange(s,from=s.index){
  if(!s?.items[from]?.structural)return 1;
  return from===s.index?s.range||1:1;
}
function visualAdjacent(s,from,to){
  const end=from+visualRange(s,from)-1;
  return (to<from||to>end)&&visualCanMove(s.items,from,to)&&
    (from===end||visualCanMove(s.items,from,end));
}
function visualWrap(s,kind){
  const count=visualRange(s),first=s.items[s.index],last=s.items[s.index+count-1];
  if(count<2||!visualCanMove(s.items,s.index,s.index+count-1)||!VISUAL_FLOW_PARENTS.has(first.parentTag))throw Error("Select two or more adjacent blocks outside a list.");
  const css=kind==="grid"?"display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:1rem":"display:flex;flex-direction:column;gap:1rem";
  const open='<div style="'+css+'">',end=last.start+last.raw.length;
  const expected=s.items.slice(s.index,s.index+count).map(item=>({start:item.start+open.length,raw:item.raw,parentTag:"div"}));
  return visualPatch(s.source,first.start,end,open+s.source.slice(first.start,end)+"</div>",kind==="grid"?"Responsive columns":"Vertical stack",expected);
}
function visualRangeControls(s,locked){
  const item=s.items[s.index],count=visualRange(s),select=$("visualRange");
  let max=1;
  while(max<8&&visualCanMove(s.items,s.index,s.index+max))max++;
  select.replaceChildren(...Array.from({length:max},(_,i)=>new Option(i?"Next "+(i+1)+" blocks":"One block",String(i+1))));
  select.value=String(count);select.disabled=locked||max===1;
  $("visualGrid").disabled=$("visualStack").disabled=locked||count<2||!VISUAL_FLOW_PARENTS.has(item?.parentTag);
  Array.from($("visualCanvas").children).forEach((node,i)=>node.classList.toggle("qc-range",!locked&&count>1&&i>=s.index&&i<s.index+count));
}
$("visualRange").onchange=()=>{
 const s=visualSession;if(!s||s.busy||s.structure)return;
 s.range=Number($("visualRange").value)||1;visualControls();
 $("visualStatus").textContent=s.range>1?"Drag the first highlighted block or use the move buttons. Styles and text apply to the first block.":"One block selected.";
};
$("visualGrid").onclick=()=>stageVisual(()=>visualWrap(visualSession,"grid"));
$("visualStack").onclick=()=>stageVisual(()=>visualWrap(visualSession,"stack"));
function visualMovePatch(s,from,to,where){
  if(!visualAdjacent(s,from,to)||!["before","after"].includes(where))throw Error("Move blocks only within an uninterrupted group of supported siblings.");
  const count=visualRange(s,from),first=Math.min(from,to),last=Math.max(from+count-1,to),group=s.items.slice(first,last+1),gaps=[];
  for(let i=0;i<group.length-1;i++)gaps.push(s.source.slice(group[i].start+group[i].raw.length,group[i+1].start));
  const order=group.slice(),moved=order.splice(from-first,count),target=s.items[to],dest=order.indexOf(target)+(where==="after"?1:0);
  order.splice(dest,0,...moved);
  let replacement="",cursor=group[0].start;const expected=[];
  order.forEach((item,i)=>{expected.push({start:cursor,raw:item.raw,parentTag:item.parentTag});const part=item.raw+(gaps[i]||"");replacement+=part;cursor+=part.length;});
  const end=group.at(-1).start+group.at(-1).raw.length;
  return visualPatch(s.source,group[0].start,end,replacement,"Reorder supported blocks",expected);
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
function visualTextDirty(){
  const s=visualSession,item=s?.items[s.index];
  return !!item&&($("visualText").value.trim()!==item.text||$("visualSize").value!==""||$("visualAlign").value!==""||$("visualTint").checked);
}
function visualControls(){
  const s=visualSession,item=s?.items[s.index],locked=!s||!!s.structure||s.busy;
  for(const b of $("visualPalette").querySelectorAll("[data-component]")){
    b.disabled=locked;b.draggable=!locked;b.setAttribute("aria-pressed",String(s?.component===b.dataset.component));
  }
  $("visualInsertBefore").disabled=$("visualInsertAfter").disabled=locked||!visualCanInsert(item,s.component);
  $("visualAddEnd").disabled=locked||s.append===null||s.component==="listitem";
  visualRangeControls(s,locked);
  $("visualMoveUp").disabled=locked||!visualAdjacent(s,s.index,s.index-1);
  $("visualMoveDown").disabled=locked||!visualAdjacent(s,s.index,s.index+visualRange(s));
  $("visualDiscard").hidden=!s?.structure;
  $("visualText").disabled=locked||!item;
  $("visualStyle").disabled=locked||!item?.canStyle;
}
function visualClearDrag(){
  if(visualSession)visualSession.drag=null;
  $("visualCanvas").querySelectorAll("[data-drop]").forEach(node=>node.removeAttribute("data-drop"));
  $("visualAddEnd").removeAttribute("data-drop");
}
function visualDropSide(event,button){const box=button.getBoundingClientRect();return event.clientY<box.top+box.height/2?"before":"after";}
function visualCanDrop(s,drag,index){return drag?.kind==="component"?visualCanInsert(s.items[index],drag.key):drag?.kind==="move"&&visualAdjacent(s,drag.from,index);}
function visualRenderCanvas(items,selected=-1,staged=false){
  const s=visualSession,canvas=$("visualCanvas"),scroll=canvas.scrollTop;
  canvas.replaceChildren();canvas.dataset.staged=String(staged);
  if(!items.length){const empty=document.createElement("p");empty.textContent="No supported plain-text blocks. Choose a component and use Add at end if available.";canvas.append(empty);return;}
  items.forEach((item,i)=>{
    const b=document.createElement("button");b.type="button";b.dataset.tag=item.tag.toLowerCase();b.textContent=item.text;
    b.setAttribute("aria-pressed",String(!staged&&i===selected));b.disabled=staged;
    b.draggable=!staged&&item.structural&&(item.prevStart!==null||item.nextStart!==null);
    if(staged){canvas.append(b);return;}
    b.onclick=()=>selectVisual(i);
    b.ondragstart=e=>{
      if(!b.draggable||s.structure||s.busy){e.preventDefault();return;}
      s.drag={kind:"move",from:i};
      if(e.dataTransfer){e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","Quantum Studio visual block");}
    };
    b.ondragover=e=>{
      if(!visualCanDrop(s,s.drag,i)||s.busy||s.structure)return;
      e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect=s.drag.kind==="move"?"move":"copy";
      b.dataset.drop=visualDropSide(e,b);
    };
    b.ondragleave=()=>b.removeAttribute("data-drop");b.ondragend=visualClearDrag;
    b.ondrop=e=>{
      const drag=s.drag;if(!visualCanDrop(s,drag,i)||s.busy||s.structure)return;
      e.preventDefault();const where=visualDropSide(e,b);visualClearDrag();
      if(drag.kind==="component")stageVisual(()=>visualInsertPatch(s,drag.key,i,where));
      else stageVisual(()=>visualMovePatch(s,drag.from,i,where));
    };
    canvas.append(b);
  });
  canvas.scrollTop=scroll;
}
function visualDraft(){
  const s=visualSession,item=s?.items[s.index];
  if(!s||s.structure)return s?.structure?.replacement||"";
  if(!item){$("visualBefore").textContent="";$("visualAfter").textContent="";$("visualApply").disabled=true;return "";}
  const text=$("visualText").value.trim();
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
function loadVisualSelection(index){
  const s=visualSession,item=s.items[index];s.index=item?index:-1;s.range=1;
  visualRenderCanvas(s.items,s.index);
  $("visualText").value=item?.text||"";
  $("visualSize").value="";$("visualAlign").value="";$("visualTint").checked=false;
  $("visualStatus").textContent=!item?"Choose a component and add it at the document end.":!item.structural?"Structural edits are unavailable in this HTML context. Text edits remain available.":item.canStyle?"Select or move a supported block. Review before applying.":"Complex inline style preserved. Text edits only for this style.";
  visualControls();visualDraft();
}
function selectVisual(index){
  const s=visualSession;
  if(!s||s.busy||s.structure||s.index===index)return;
  if(visualTextDirty()&&!confirm("Discard unsaved changes to this block?"))return;
  loadVisualSelection(index);
  // Keep keyboard focus on the selected outline row after rerender.
  $("visualCanvas").children[index]?.focus({preventScroll:true});
}
function stageVisual(make){
  const s=visualSession;if(!s||s.busy||s.structure)return;
  try{
    const patch=make();
    if(visualTextDirty()&&!confirm("Discard unsaved text or style changes before staging this layout change?"))return;
    s.structure=patch;visualClearDrag();visualRenderCanvas(patch.items,-1,true);
    $("visualBefore").textContent=patch.before||"(Insert at this point)";$("visualAfter").textContent=patch.after;
    $("visualStatus").textContent=patch.label+" — staged only. Review the source patch, then apply locally or discard.";
    $("visualApply").disabled=false;visualControls();$("visualDiscard").focus({preventScroll:true});
  }catch(error){$("visualStatus").textContent=error.message;}
}
function discardVisual(){
  const s=visualSession;if(!s||s.busy||!s.structure)return;s.structure=null;loadVisualSelection(s.index);
  $("visualPalette").querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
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
    const source=project.files[path],items=visualLeaves(source),append=visualAppendAnchor(source);
    if(!items.length&&append===null)return toast("No safe supported blocks. Use Code to add a static heading, paragraph or button.");
    visualSession={target,path,source,items,index:-1,busy:false,structure:null,component:"heading",append,drag:null};
    $("visualPath").textContent=path;loadVisualSelection(items.length?0:-1);$("visualDialog").showModal();
  }catch(error){visualSession=null;toast(error.message);}
};
$("visualPanel").oninput=event=>{
  if(!visualSession||visualSession.structure)return;
  if(event.target===$("visualColor"))$("visualTint").checked=true;
  visualDraft();
};
for(const button of $("visualPalette").querySelectorAll("[data-component]")){
  button.onclick=()=>{if(visualSession&&!visualSession.structure){visualSession.component=button.dataset.component;visualControls();}};
  button.ondragstart=e=>{
    const s=visualSession;if(!s||s.structure||s.busy||!visualComponent(button.dataset.component)){e.preventDefault();return;}
    s.component=button.dataset.component;s.drag={kind:"component",key:s.component};visualControls();
    if(e.dataTransfer){e.dataTransfer.effectAllowed="copy";e.dataTransfer.setData("text/plain","Quantum Studio component");}
  };
  button.ondragend=visualClearDrag;
}
$("visualInsertBefore").onclick=()=>stageVisual(()=>visualInsertPatch(visualSession,visualSession.component,visualSession.index,"before"));
$("visualInsertAfter").onclick=()=>stageVisual(()=>visualInsertPatch(visualSession,visualSession.component,visualSession.index,"after"));
$("visualMoveUp").onclick=()=>stageVisual(()=>visualMovePatch(visualSession,visualSession.index,visualSession.index-1,"before"));
$("visualMoveDown").onclick=()=>stageVisual(()=>visualMovePatch(visualSession,visualSession.index,visualSession.index+visualRange(visualSession),"after"));
$("visualAddEnd").onclick=()=>stageVisual(()=>visualInsertPatch(visualSession,visualSession.component,-1,"end"));
$("visualAddEnd").ondragover=e=>{const s=visualSession;if(!s||s.structure||s.busy||s.append===null||s.drag?.kind!=="component"||s.drag.key==="listitem")return;e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect="copy";$("visualAddEnd").dataset.drop="after";};
$("visualAddEnd").ondragleave=()=>$("visualAddEnd").removeAttribute("data-drop");
$("visualAddEnd").ondrop=e=>{const s=visualSession,drag=s?.drag;if(!s||s.structure||s.busy||s.append===null||drag?.kind!=="component"||drag.key==="listitem")return;e.preventDefault();visualClearDrag();stageVisual(()=>visualInsertPatch(s,drag.key,-1,"end"));};
$("visualDiscard").onclick=discardVisual;
$("visualClose").onclick=()=>$("visualDialog").close();
$("visualDialog").onclose=()=>{visualClearDrag();visualSession=null;};
$("visualDialog").oncancel=event=>{if(visualSession?.busy)event.preventDefault();};
$("visualApply").onclick=async()=>{
  const s=visualSession;
  if(!s||s.busy)return;
  const replacement=visualDraft(),item=s.items[s.index],structure=s.structure;
  if($("visualApply").disabled)return;
  s.busy=true;
  $("visualPanel").inert=true;
  try{
    if(project!==s.target)throw Error("Project changed. Reopen Visual Builder.");
    if(!save())throw Error("Local save failed.");
    await flushWorkspace();
    if(project!==s.target||activeJob||githubBusy||project.files[s.path]!==s.source||sensitivePath(s.path)||
       (file===s.path&&editorGet()!==s.source))throw Error("Project changed. Reopen Visual Builder.");
    let result;
    if(structure){
      if(s.source.slice(structure.start,structure.end)!==structure.before)throw Error("The layout source changed. Reopen Visual Builder.");
      result=s.source.slice(0,structure.start)+structure.replacement+s.source.slice(structure.end);
      if(result!==structure.result)throw Error("The reviewed layout patch is invalid.");
      // The patch was validated by an inert parse; verify again before commit.
      if(JSON.stringify(visualLeaves(result).map(x=>[x.start,x.raw,x.parentTag]))!==JSON.stringify(structure.items.map(x=>[x.start,x.raw,x.parentTag])))throw Error("The reviewed layout no longer parses safely.");
    }else{
      result=s.source.slice(0,item.start)+replacement+s.source.slice(item.start+item.raw.length);
      const parsed=visualLeaves(result).find(x=>x.start===item.start);
      if(!parsed||parsed.text!==$("visualText").value.trim()||JSON.stringify(parsed.attributes)!==JSON.stringify(item.attributes))
        throw Error("Edit cannot be represented safely in HTML.");
      for(const rule of visualRules(item)){
        if(parsed.styles[rule.property]?.value!==rule.normalized||parsed.styles[rule.property]?.priority!==rule.priority)
          throw Error("This inline style could not be changed reliably. Edit it in Code or change text only.");
      }
    }
    const before={...project.files},after={...before,[s.path]:result};
    if(new TextEncoder().encode(result).length>1000000||Object.values(after).reduce((n,v)=>n+new TextEncoder().encode(v).length,0)>10000000)
      throw Error("Workspace size limit reached.");
    commitFiles(after,false,undefined,structure?"Before visual layout edit":"Before visual edit");
    undoStack.push({projectId:project.id,files:before,after:{...after},file,priorMemory:history.slice()});
    if(undoStack.length>20)undoStack.shift();
    if(file===s.path)editorSet(result);
    await flushWorkspace();
    $("visualDialog").close();
    render();
    toast(structure?"Layout change saved locally. Use Run to preview or Undo to restore.":"Visual edit saved locally. Use Run to preview or Undo to restore.");
  }catch(error){$("visualStatus").textContent=error.message;}
  finally{s.busy=false;$("visualPanel").inert=false;}
};

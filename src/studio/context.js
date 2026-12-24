function sensitivePath(path){return /(^|\/)(?:\.env(?:\..*)?|\.git(?:\/|$)|id_(?:rsa|ed25519)|[^/]*\.(?:pem|key|p12|pfx)|secrets?\.json)(?:$|\/)/i.test(path)}
// Babel parses complete ECMAScript, JSX and TypeScript files without evaluation.
// Incomplete editor buffers fall back to the existing best-effort tokenizer.
function syntaxIndex(code,path){
  if(!globalThis.StudioParser?.parse||!/[.](?:[cm]?[jt]sx?)$/i.test(path))return null;
  try{
    const plugins=/[.]([cm]?ts|tsx)$/i.test(path)?["typescript"]:[];
    if(!/[.][cm]?ts$/i.test(path))plugins.push("jsx");
    const root=globalThis.StudioParser.parse(code,{sourceType:"unambiguous",plugins,attachComment:false,createImportExpressions:true});
    const stack=[root.program],ids=new Set(),symbols=[];
    while(stack.length){
      const n=stack.pop();
      if(["ImportDeclaration","ExportNamedDeclaration","ExportAllDeclaration","ImportExpression"].includes(n.type)&&n.source?.type==="StringLiteral")ids.add(n.source.value);
      if(n.type==="CallExpression"&&n.callee?.type==="Identifier"&&n.callee.name==="require"&&n.arguments.length===1&&n.arguments[0].type==="StringLiteral")ids.add(n.arguments[0].value);
      const name=n.id?.name||n.key?.name;
      if(name&&/^(FunctionDeclaration|ClassDeclaration|VariableDeclarator|ClassMethod|ObjectMethod|TSInterfaceDeclaration|TSTypeAliasDeclaration)$/.test(n.type))
        symbols.push({name,start:n.start,end:n.end});
      for(const value of Object.values(n)){
        if(Array.isArray(value)){for(const child of value)if(child?.type)stack.push(child);}
        else if(value?.type)stack.push(value);
      }
    }
    return {ids,symbols};
  }catch{return null;}
}
// Tokenize without running project code. Acorn skips comments and decodes
// string literals. JSX closing tags can end tokenization after the imports.
function moduleSpecifiers(code,path){
  const parsed=syntaxIndex(code,path);if(parsed)return parsed.ids;
  const ids=new Set();
  if(!globalThis.acorn?.tokenizer)return ids;
  let previous="",before="";
  try{
    for(const token of globalThis.acorn.tokenizer(code,{ecmaVersion:"latest",sourceType:"module",allowHashBang:true})){
      const kind=token.type.label;
      if(kind==="string"&&(previous==="from"||previous==="import"||
        (previous==="("&&(before==="require"||before==="import"))))ids.add(token.value);
      before=previous;previous=kind==="name"?token.value:kind;
    }
  }catch{/* Keep completed imports. The preview compiler diagnoses syntax. */}
  return ids;
}
// Keep offsets in original JS string units. Never concatenate disjoint slices.
function sourceWindows(source,terms,symbols=[],literal=""){
  const lower=source.toLowerCase(),hits=[];
  for(const symbol of symbols)if(terms.includes(symbol.name.toLowerCase())&&hits.length<12)
    hits.push({at:symbol.start,score:1000,end:symbol.end});
  for(const word of terms){
    let from=0;
    for(let i=0;i<32;i++){
      const at=lower.indexOf(word,from);
      if(at<0)break;
      hits.push({at,score:word.length+(/(?:function|class|const|let|var)\s+$/.test(lower.slice(Math.max(0,at-20),at))?30:0)});
      from=at+word.length;
    }
  }
  for(const hit of hits)hit.score+=hits.filter(other=>Math.abs(hit.at-other.at)<900).length;
  hits.sort((a,b)=>b.score-a.score);
  if(literal){
    const at=source.indexOf(literal);
    if(at>=0)hits.unshift({at});
  }
  const windows=[];
  for(const {at,end} of [...hits,{at:0},{at:source.length}]){
    if(windows.some(w=>at>=w.start&&at<w.start+w.content.length))continue;
    const start=Math.max(0,Math.min(at-(end?Math.min(500,Math.max(0,7000-(end-at))):3000),source.length-7000));
    windows.push({start,content:source.slice(start,start+7000)});
    if(windows.length===3)break;
  }
  return windows;
}
function buildContext(files,current,task,prior,requested=[],literal=""){
  const q=task.toLowerCase(),sent=new Set(),partial=new Map(),included=[];
  const terms=[...new Set(q.match(/[\p{L}\p{N}_$-]{3,}/gu)||[])]
    .filter(t=>!['the','and','this','that','file','current','change','update','add','fix','please','html','css','function','code'].includes(t))
    .sort((a,b)=>b.length-a.length).slice(0,12);
  const manifest=Object.keys(files).map(path=>({path,chars:files[path].length,omitted:sensitivePath(path)?'sensitive':'context limit'}));
  const rows=manifest.filter(row=>row.omitted!=='sensitive');
  const explicit=rows.filter(r=>requested.includes(r.path)||q.includes(r.path.toLowerCase()));
  // Traverse at most two dependency hops under a per-request parse budget.
  const related=new Set(),indexes=new Map(),queue=[...explicit.map(r=>r.path),current].map(path=>({path,depth:0}));
  let budget=1500000;
  while(queue.length&&indexes.size<24){
    const {path,depth}=queue.shift();
    if(!path||indexes.has(path)||sensitivePath(path)||!own(files,path)||files[path].length>budget)continue;
    const code=files[path];budget-=code.length;
    const index=syntaxIndex(code,path);indexes.set(path,index);
    if(depth===2)continue;
    const ids=index?.ids||moduleSpecifiers(code);
    if(/\.html?$/i.test(path))for(const m of code.matchAll(/(?:src|href)\s*=\s*["']([^"'?#\s]{1,180})["']/gi))ids.add(m[1]);
    for(const id of ids){
      if(!/^(?:\.{1,2}\/|\/|@\/)/.test(id)&&! /\.html?$/i.test(path))continue;
      const parts=id.startsWith("@/")?["src"]:id.startsWith("/")?[]:path.split("/").slice(0,-1);
      for(const part of id.replace(/^@\//,"").split("/"))if(part==="..")parts.pop();else if(part&&part!==".")parts.push(part);
      const base=parts.join("/");
      const target=["",".tsx",".ts",".jsx",".js",".mjs",".json","/index.tsx","/index.jsx","/index.ts","/index.js"].map(ext=>base+ext).find(p=>own(files,p));
      if(target&&!sensitivePath(target)&&!related.has(target)){related.add(target);queue.push({path:target,depth:depth+1});}
    }
  }
  const scores=new Map();
  for(const row of rows){
    const p=row.path,lower=p.toLowerCase(),text=files[p].toLowerCase();
    scores.set(row,(requested.includes(p)?20000:0)+(explicit.includes(row)?10000:0)+(p===current?5000:0)+
      (related.has(p)||related.has(p.replace(/\.[^.\/]+$/,''))?100:0)+
      terms.reduce((n,t)=>n+(lower.includes(t)?180:text.includes(t)?25:0),0)+
      (/(^|\/)(package\.json|index\.html?|readme\.md|tsconfig\.json)$/i.test(p)?20:0));
  }
  rows.sort((a,b)=>scores.get(b)-scores.get(a));
  const recent=prior.slice(-6);
  while(recent.length&&JSON.stringify(recent).length>5000)recent.shift();
  const body=()=>JSON.stringify({manifest,files:included,previousConversation:JSON.stringify(recent),currentFile:current,userTask:task});
  // Conservative byte budget also bounds escaped JSON and multibyte sources.
  const encoder=new TextEncoder(),bytes=text=>encoder.encode(text).length;
  const limit=80000;
  // Track JSON length incrementally, including commas and the manifest flag.
  let used=bytes(body());
  function include(row,item,length){
    used+=length+(included.length?1:0)+4-JSON.stringify(row.omitted).length;
    included.push(item);row.omitted=null;sent.add(row.path);
  }
  if(used>limit)throw Error('Project manifest too large. Shorten the task or reduce file names.');
  // Reserve space for later named paths before accepting a large full file.
  const named=new Set(explicit);
  let outstanding=named.size;
  for(const row of rows){
    const path=row.path,content=files[path];
    const share=named.has(row)?Math.floor((limit-used)/outstanding--):limit-used;
    const remaining=share;
    if(limit-used<60)break;
    const full={path,content};
    const length=content.length<=remaining?bytes(JSON.stringify(full)):Infinity;
    if(length+1<=remaining){
      include(row,full,length);continue;
    }
    if(remaining<220)continue;
    const item={path,partial:true,excerpts:[]};
    for(const w of sourceWindows(content,terms,indexes.get(path)?.symbols,requested.includes(path)?literal:"")){
      item.excerpts.push(w);
      if(bytes(JSON.stringify(item))+1>remaining){
        item.excerpts.pop();
        if(!item.excerpts.length&&named.has(row)){
          const focus=Math.min(3000,Math.floor(w.content.length/2));
          for(let n=Math.min(w.content.length,remaining-120);n>=64;n=Math.floor(n/2)){
            const offset=Math.max(0,Math.min(w.content.length-n,focus-Math.floor(n/2)));
            item.excerpts=[{start:w.start+offset,content:w.content.slice(offset,offset+n)}];
            if(bytes(JSON.stringify(item))+1<=remaining)break;
            item.excerpts=[];
          }
        }
      }
    }
    if(item.excerpts.length){
      include(row,item,bytes(JSON.stringify(item)));partial.set(path,item.excerpts);
    }
  }
  const text=body();
  return {text,sent,manifest,partial,estimatedTokens:Math.ceil(bytes(text)/3)};
}

// Search only files eligible for the existing follow-up read. No regex or shell.
function studioSearchPaths(files,manifest,query){
  if(typeof query!=='string'||query.trim().length<3||query.length>80||/[\x00-\x1f]/.test(query))
    throw Error('Invalid code search. No files changed.');
  const paths=[];
  let remaining=1500000;
  for(const {path,omitted} of manifest){
    if(omitted!=='context limit'||sensitivePath(path)||!own(files,path))continue;
    const source=files[path].slice(0,remaining);
    remaining-=source.length;
    if(source.includes(query))paths.push(path);
    if(!remaining||paths.length===4)break;
  }
  if(!paths.length)throw Error('No match in the bounded search of omitted files. Name the target file and retry. No files changed.');
  return paths;
}

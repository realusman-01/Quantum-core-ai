function frameworkEntry(files,html){
  if(html){
    if(!/<script\b/i.test(html))return null;
    const template=document.createElement("template");template.innerHTML=html;
    for(const script of template.content.querySelectorAll("script[src]")){
      const entry=resolvePreviewPath(script.getAttribute("src"));
      if(!entry||!own(files,entry))continue;
      if(/\.(jsx|tsx|ts)$/.test(entry)||(script.type==="module"&&/['"]react(?:-dom)?(?:\/[^'"]+)?['"]/.test(files[entry])))return {entry,component:false};
    }
    return null;
  }
  for(const dir of ["src/",""])for(const name of ["main","index","App","app"])for(const ext of ["tsx","jsx","ts","js"]){
    const entry=dir+name+"."+ext;
    if(own(files,entry)&&(ext!=="js"||/['"]react(?:-dom)?[/'"]/.test(files[entry])))
      return {entry,component:name.toLowerCase()==="app"};
  }
  return null;
}
function frameworkGraph(files,entry){
  const modules=Object.create(null);
  function visit(path){
    if(own(modules,path)||sensitivePath(path)||!safeProjectPath(path))return;
    const code=files[path],links=Object.create(null);
    modules[path]={code,links};
    if(/\.(css|json)$/.test(path))return;
    for(const id of moduleSpecifiers(code,path)){
      if(!/^(?:\.{1,2}\/|\/|@\/)/.test(id))continue;
      const parts=id.startsWith("@/")?["src"]:id.startsWith("/")?[]:path.split("/").slice(0,-1);
      let valid=true;
      for(const piece of id.replace(/^@\//,"").split("/")){
        if(piece===".."){if(!parts.length){valid=false;break}parts.pop();}
        else if(piece&&piece!==".")parts.push(piece);
      }
      if(!valid)continue;
      const base=parts.join("/");
      const target=["",".tsx",".ts",".jsx",".js",".mjs",".json","/index.tsx","/index.jsx","/index.ts","/index.js"].map(ext=>base+ext).find(p=>own(files,p));
      if(!target||!safeProjectPath(target)||sensitivePath(target)||! /\.(?:[jt]sx?|[cm]js|css|json)$/.test(target))continue;
      links[id]=target;visit(target);
    }
  }
  visit(entry);return modules;
}

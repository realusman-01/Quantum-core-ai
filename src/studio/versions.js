// The newest checkpoint is self-contained. Older rows store only differences
// against the next newer row. Legacy full snapshots remain readable.
function versionRows(target){
  const rows=[];
  let base=null;
  for(const row of target.versions||[]){
    if(row.files)base=row.files;
    else{
      if(!base||!row.delta)throw Error("Incomplete local version history.");
      base={...base,...row.delta};
      for(const path of row.removed)delete base[path];
    }
    rows.push({label:row.label,time:row.time,files:base});
  }
  return rows;
}
function savedVersions(target,label){
  const files={...target.files},out=[{label,files,time:Date.now()}];
  const size=map=>Object.values(map).reduce((n,text)=>n+text.length,0);
  let used=size(files),base=files;
  for(const row of versionRows(target)){
    if(out.length>=5)break;
    if(sameFiles(files,row.files))continue;
    const delta=Object.fromEntries(Object.entries(row.files).filter(([path,text])=>!own(base,path)||base[path]!==text));
    const removed=Object.keys(base).filter(path=>!own(row.files,path));
    used+=size(delta);
    if(used>12000000)break;
    out.push({label:row.label,time:row.time,delta,removed});
    base=row.files;
  }
  return out;
}

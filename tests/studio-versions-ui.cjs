const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
 for(const width of [360,1280]){
  const p=await b.newPage({viewport:{width,height:800}});p.setDefaultTimeout(12000);
  const key='qc_studio_projects_v1',head='1'.repeat(40);
  await p.addInitScript(({key,head})=>{
   if(top!==window)return;
   window.quantumStudioSupabase={auth:{getSession:async()=>({data:{session:{access_token:'mock'}}})}};
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify([
    {id:'a',name:'First',files:{'index.html':''},github:{snapshot:{repo:'example/demo',branch:'main',head,manifest:[{path:'index.html',sha:'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'}]}}},
    {id:'b',name:'Second',files:{'index.html':'Other'}}]));
  },{key,head});
  let calls=0;
  p.on('dialog',d=>d.accept());
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(['/studio.html','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname==='/api/github'){
    assert.equal(r.request().postDataJSON().action,'deployments');
    return r.fulfill({json:{current:++calls===1,head,publicDefault:true,deployments:[{environment:'Preview',state:'success'}]}});
   }
   return r.abort();
  });
  const open=async()=>{
   await p.waitForFunction(()=>!document.querySelector('.app').inert);
   if(width<800)await p.locator('[data-tab=files]').click();
   await p.locator('#versionsOpen').click();
   await p.waitForFunction(()=>!document.querySelector('#versionPanel').inert);
  };
  const close=()=>p.locator('#versionsDialog form > button').click();
  const wait=msg=>p.waitForFunction(msg=>document.querySelector('#versionStatus').textContent.includes(msg),msg);
  await p.goto('https://qa.invalid/studio.html');await open();
  await p.locator('#checkpoint').click();await wait('Checkpoint saved');
  await p.locator('#deploymentCheck').click();await wait('Preview · success');
  assert.match(await p.locator('#versionLinks a').last().getAttribute('href'),/^https:\/\/vercel.com\/new\/clone/);
  await p.locator('#deploymentCheck').click();await wait('Branch changed');
  assert.equal(await p.locator('#versionLinks a').count(),0);await close();
  if(width<800)await p.locator('[data-tab=code]').click();
  await p.locator('#code').fill('Edited');await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k))[0].files['index.html']==='Edited',key);
  await p.reload();await open();await p.locator('#deploymentCheck').click();await wait('Local files differ');
  assert.equal(calls,2);
  for(const expected of ['','Edited']){
   await p.locator('#versionList summary').first().click();
   await p.locator('#versionList button').first().click();await wait('Restored locally');
   const rows=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
   assert.equal(rows[0].files['index.html'],expected);assert.equal(rows[1].files['index.html'],'Other');
   assert.equal(rows[0].github.snapshot.head,head);
  }
  assert.equal(calls,2);
  // A pending remote operation blocks in-place restoration, but must not
  // make saved versions inaccessible for isolated local recovery.
  await close();
  await p.evaluate(k=>{const rows=JSON.parse(localStorage.getItem(k));rows[0].github.pending={operationId:'synthetic-pending-id'};rows[0].github.autoCommit=true;localStorage.setItem(k,JSON.stringify(rows));localStorage.setItem('qc_studio_active_v1','b')},key);
  await p.reload();await p.waitForFunction(()=>!document.querySelector('.app').inert);
  await p.locator('#projectSelect').selectOption('a');await open();
  await p.locator('#versionList summary').first().click();
  assert(await p.getByRole('button',{name:'Restore locally',exact:true}).first().isDisabled());
  await p.getByRole('button',{name:'Restore as local copy',exact:true}).first().click();
  await wait('Local copy saved');
  const copied=await p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  assert.equal(copied.length,3);
  assert.equal(copied[0].files['index.html'],'Edited');
  assert.equal(copied[0].github.pending.operationId,'synthetic-pending-id');
  assert.equal(copied[2].files['index.html'],'');
  assert.equal(copied[2].github,undefined);
  assert.equal(copied[2].versions,undefined);
  assert.equal(copied[2].buildMemory,undefined);
  await close();
  await p.locator('#projectSelect').selectOption(copied[2].id);
  await p.reload();await p.waitForFunction(()=>!document.querySelector('.app').inert);
  assert.equal(await p.locator('#projectSelect').inputValue(),copied[2].id);
  assert.equal(await p.locator('#code').inputValue(),'');
  assert.equal(calls,2);
  console.log(width,'checkpoint, restore, recovery, deployment guard, pending commit independent copy PASS');
  if(width===360){
    const files={'index.html':'<h1>Version A</h1>'};
    for(let i=0;i<7;i++)files[i+'.txt']=String(i).repeat(900000);
    await p.locator('#fileImport').setInputFiles({name:'large.qstudio.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'quantum-studio-project',name:'Big history',files}))});
    await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).studioStorage===2&&document.querySelector('#save').textContent.includes('Saved locally'),key);
    await open();await p.locator('#checkpoint').click();await wait('Checkpoint saved');await close();
    await p.locator('[data-tab=code]').click();await p.locator('#code').fill('<h1>Version B</h1>');
    await p.waitForFunction(()=>document.querySelector('#save').textContent.includes('Saved locally'));
    await open();await p.locator('#checkpoint').click();await wait('Checkpoint saved');await close();
    await p.reload();await open();
    await p.locator('#versionList summary').nth(1).click();
    await p.getByRole('button',{name:'Restore as local copy',exact:true}).first().click();await wait('Local copy saved');
    const readDisk=()=>p.evaluate(async k=>{
      const ptr=JSON.parse(localStorage.getItem(k));
      return new Promise((resolve,reject)=>{const req=indexedDB.open('qc-studio-local-v2',1);req.onsuccess=()=>{const db=req.result,tx=db.transaction('snapshots','readonly'),get=tx.objectStore('snapshots').get(ptr.key);get.onsuccess=()=>{const rows=JSON.parse(get.result);resolve(rows.map(x=>({id:x.id,name:x.name,html:x.files['index.html'],count:Object.keys(x.files).length,versions:x.versions?.length,github:!!x.github})));db.close()};get.onerror=()=>reject(get.error)};req.onerror=()=>reject(req.error)});
    },key);
    const large=await readDisk();
    assert.equal(large.find(x=>x.name==='Big history').html,'<h1>Version B</h1>');
    const oldCopy=large.find(x=>x.name==='Big history (Version copy)');
    assert.equal(oldCopy.html,'<h1>Version A</h1>');assert.equal(oldCopy.count,8);assert.equal(oldCopy.github,false);
    await close();await p.locator('#projectSelect').selectOption(oldCopy.id);await p.reload();
    await p.waitForFunction(()=>!document.querySelector('.app').inert);
    assert.equal(await p.locator('#code').inputValue(),'<h1>Version A</h1>');
    console.log('6.3MB history copy and reload PASS');
    await p.locator('#projectSelect').selectOption(large.find(x=>x.name==='Big history').id);
    await open();await p.locator('#versionList summary').first().click();
    const before=await p.evaluate(k=>localStorage.getItem(k),key);
    await p.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw Error('synthetic quota failure')}});
    await p.getByRole('button',{name:'Restore as local copy',exact:true}).first().click();
    await p.locator('#workspaceLockDialog').waitFor({state:'visible'});
    assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),before);
    assert(!/Local copy saved/.test(await p.locator('#versionStatus').textContent()));
    console.log('Failed copy preserves last durable workspace PASS');
  }
  await p.close();
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

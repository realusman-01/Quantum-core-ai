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
  assert.equal(calls,2);console.log(width,'checkpoint, restore, recovery, deployment guard PASS');await p.close();
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

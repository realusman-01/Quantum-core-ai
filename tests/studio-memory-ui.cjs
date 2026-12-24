const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  const p=await browser.newPage({viewport:{width:360,height:800}});
  p.setDefaultTimeout(15000);
  const key='qc_studio_projects_v1',requests=[];
  await p.addInitScript(k=>{
    if(window===top&&!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(['one','two'].map(id=>({id,name:id,files:{'index.html':'<h1>'+id+'</h1>'}}))));
  },key);
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(['/studio.html','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))
    return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/chat')return r.abort();
   const req=r.request().postDataJSON();
   requests.push(JSON.parse(req.contents[0].parts[0].text));
   const patch={summary:'Changed title '+requests.length,operations:[{type:'write',path:'index.html',content:'<h1>New '+requests.length+'</h1>'}]};
   return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
  });
  const ready=()=>p.waitForFunction(()=>!document.querySelector('.app').inert);
  const reload=async()=>{await p.reload();await ready()};
  const select=id=>p.locator('#projectSelect').evaluate((e,id)=>{e.value=id;e.dispatchEvent(new Event('change'))},id);
  const build=async()=>{
   await p.locator('[data-tab=ai]').click();
   await p.locator('#prompt').fill('Update the heading in index.html to show New');
   await p.locator('#ask').click();
   await p.locator('.agent-activity').last().locator('[data-stage=preview_refreshed]').waitFor({state:'attached'});
  };
  await p.goto('https://qa.invalid/studio.html');await ready();
  await build();await reload();
  await p.locator('[data-tab=ai]').click();await p.locator('#memoryAI').click();
  assert.match(await p.locator('#log').innerText(),/Changed title 1/);
  await build();assert.match(requests[1].previousConversation,/Changed title 1/);
  await p.locator('#undoChanges').evaluate(e=>e.click());
  assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].buildMemory.length,key),2);
  await select('two');await build();assert.equal(requests[2].previousConversation,'[]');
  await select('one');await p.locator('[data-tab=ai]').click();await p.locator('#clearAI').click();
  await reload();await build();assert.equal(requests[3].previousConversation,'[]');
  console.log('Build memory reload, isolation, undo and clear PASS');
  const files={'start.txt':'Original'};
  for(let i=0;i<7;i++)files[i+'.txt']=String(i).repeat(900000);
  const backup={format:'quantum-studio-project',name:'Large',files};
  await p.locator('#fileImport').setInputFiles({name:'big.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).studioStorage===2,key);
  await reload();
  const editor=p.locator('#code');
  await p.locator('[data-tab=code]').click();
  assert.equal(await editor.inputValue(),'Original');
  await editor.fill('New local edit');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden});
  await p.waitForFunction(()=>document.querySelector('#save').textContent.includes('Saved locally'));
  await reload();assert.equal(await editor.inputValue(),'New local edit');
  await select('one');await p.locator('[data-tab=ai]').click();await p.locator('#memoryAI').click();
  assert.match(await p.locator('#log').innerText(),/Changed title 4/);
  const head=await p.evaluate(k=>localStorage.getItem(k),key);
  await p.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw Error('forced disk failure')}});
  await p.locator('[data-tab=code]').click();await editor.fill('Unsaved text');
  await p.locator('#workspaceLockDialog').waitFor({state:'visible'});
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),head);
  console.log('6.3 MB import, migration, edit, reload and failed write preservation PASS');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

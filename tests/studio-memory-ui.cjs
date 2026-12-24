const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  const p=await browser.newPage({viewport:{width:360,height:800}});
  p.setDefaultTimeout(15000);
  const key='qc_studio_projects_v1',requests=[],requestHeads=[];let failApply=false;
  await p.addInitScript(k=>{
    if(window===top&&!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(['one','two'].map(id=>({id,name:id,files:{'index.html':'<h1>'+id+'</h1>'}}))));
  },key);
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(['/studio.html','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))
    return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<h1>Local app home</h1>'});
   if(u.pathname!=='/api/chat')return r.abort();
   const req=r.request().postDataJSON();
   requests.push(JSON.parse(req.contents[0].parts[0].text));
   requestHeads.push(await p.evaluate(k=>localStorage.getItem(k),key));
   if(failApply)await p.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw Error('forced disk failure during apply')}});
   const patch={summary:'Changed title '+requests.length,operations:[{type:'write',path:'index.html',content:'<h1>New '+requests.length+'</h1>'}]};
   return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
  });
  const ready=()=>p.waitForFunction(()=>!document.querySelector('.app').inert);
  const reload=async()=>{await p.reload();await ready()};
  const select=id=>p.locator('#projectSelect').evaluate((e,id)=>{e.value=id;e.dispatchEvent(new Event('change'))},id);
  const build=async(task='Update the heading in index.html to show New')=>{
   await p.locator('[data-tab=ai]').click();
   await p.locator('#prompt').fill(task);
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
  // A slow IndexedDB transaction must not send an agent request until its
  // pending-build checkpoint is durable.
  await p.waitForFunction(()=>document.querySelector('#save').textContent.includes('Saved locally'));
  await p.evaluate(()=>{
    const desc=Object.getOwnPropertyDescriptor(IDBTransaction.prototype,'oncomplete');
    Object.defineProperty(IDBTransaction.prototype,'oncomplete',{...desc,set(fn){
      desc.set.call(this,this.mode==='readwrite'&&fn?function(event){setTimeout(()=>fn.call(this,event),300)}:fn);
    }});
  });
  const beforeCheckpoint=await p.evaluate(k=>localStorage.getItem(k),key);
  await build();
  assert.notEqual(requestHeads.at(-1),beforeCheckpoint,'Build request escaped before its checkpoint was committed');
  await p.waitForFunction(()=>document.querySelector('#save').textContent.includes('Saved locally'));
  console.log('Slow IndexedDB checkpoint persisted before Build request PASS');
  await build('Update the heading in index.html; test API key: SYNTHETICPRIVATEVALUE');
  await p.waitForFunction(()=>document.querySelector('#save').textContent.includes('Saved locally'));
  await p.locator('#memoryAI').click();
  assert.match(await p.locator('#log').innerText(),/Credential-related details omitted/);
  // Prompt text remains visible in the current chat by design, but the next
  // model request must not include that credential in persistent history.
  await build();
  assert(!requests.at(-1).previousConversation.includes('SYNTHETICPRIVATEVALUE'));
  console.log('Credential-like details omitted from future Build context PASS');
  const beforeCreate=await p.evaluate(k=>localStorage.getItem(k),key);
  await p.locator('[data-tab=files]').click();
  await p.locator('#newFile').click();
  await p.locator('#dialogInput').fill('durability.txt');
  await p.locator('#dialogSubmit').click();
  await p.locator('#workspaceDialog').waitFor({state:'hidden'});
  assert.notEqual(await p.evaluate(k=>localStorage.getItem(k),key),beforeCreate,'File dialog completed before durable write');
  await p.locator('[data-tab=ai]').click();
  console.log('Large workspace file dialog waits for save PASS');
  await p.locator('[data-tab=code]').click();
  await editor.fill('Saved before in-app navigation');
  await p.locator('#back').click();
  await p.waitForURL('https://qa.invalid/');
  await p.goto('https://qa.invalid/studio.html');await ready();
  await p.locator('[data-tab=files]').click();
  await p.locator('#tree').getByText('durability.txt',{exact:true}).click();
  assert.equal(await editor.inputValue(),'Saved before in-app navigation');
  await p.locator('[data-tab=ai]').click();
  console.log('In-app back waits for large workspace edit to save PASS');


  // Fail only AFTER the pending checkpoint is committed and the AI responds.
  // The last saved pointer must still be the checkpoint, not the failed patch.
  failApply=true;
  await p.locator('#prompt').fill('Update the heading in index.html to show Failure QA');
  await p.locator('#ask').click();
  await p.locator('#workspaceLockDialog').waitFor({state:'visible'});
  await p.locator('.agent-activity[data-state=failed]').last().waitFor({state:'attached'});
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),requestHeads.at(-1));
  const outcome=await p.locator('.agent-activity').last().innerText();
  assert.match(outcome,/Workspace save failed/);assert(!outcome.includes('Files were saved before'));
  console.log('Failed apply preserves checkpoint and reports unsaved changes PASS');

  console.log('6.3 MB import, migration, edit, reload and failed write preservation PASS');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
 for(const [width,height] of [[320,480],[740,375],[1280,800]]){
  const p=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
  p.setDefaultTimeout(10000);
  await p.addInitScript(()=>{
   if(top!==window)return;
   const files=Object.fromEntries(Array.from({length:300},(_,i)=>['src/views/Page'+i+'.jsx','page '+i]));
   localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'First',files},{id:'two',name:'Second',files:{'home.html':'other'.repeat(1500)+'END_MARKER'}},{id:'large',name:'Oversized QA',files:{'index.html':'<h1>QA</h1><script>console.error("QA_BIG_START"+"x".repeat(1100000)+"QA_BIG_END")</script>'}}]));
  });
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin==='https://qa.invalid'&&['/studio.html','/vendor/acorn.js','/vendor/studio-intent.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');
  await p.waitForFunction(()=>!document.querySelector('.app').inert);
  const input=p.locator('#fileFilter');
  await p.keyboard.press('Control+p');
  await input.waitFor();
  assert(await input.evaluate(e=>e===document.activeElement));
  assert.equal(await p.locator('#tree .file').count(),300);
  const first=await p.locator('#tree .file').first().elementHandle();
  await input.fill('PAGE299 views');
  assert.equal(await p.locator('#tree .file:visible').count(),1);
  await input.press('Enter');
  assert.equal(await p.locator('#code').inputValue(),'page 299');
  assert(await first.evaluate(el=>el.isConnected));
  await p.keyboard.press('Control+p');await input.fill('doesnotexist');
  await p.locator('#noFiles').waitFor();await input.press('Escape');
  assert.equal(await p.locator('#fileCount').textContent(),'300');
  await input.fill('Page1');
  await p.locator('#projectSelect').evaluate(e=>{e.value='two';e.dispatchEvent(new Event('change'))});
  assert.equal(await input.inputValue(),'');
  assert.equal(await p.locator('#tree .file').innerText(),'home.html');
  assert(await p.locator('#side').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await p.locator('#versionsOpen').click();
  await p.locator('#versionsDialog').waitFor();await p.keyboard.press('Escape');
  await p.evaluate(()=>{
   const input=document.querySelector('#consoleInput');
   for(let i=0;i<320;i++){
    input.value='sample'+i;
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
   }
  });
  const log=p.locator('#consoleLog');
  assert(await log.evaluate(el=>el.childNodes.length<=250));
  assert.match(await log.textContent(),/sample319/);
  assert.doesNotMatch(await log.textContent(),/sample0/);
  await p.locator('#consoleInput').evaluate(input=>{
   input.value='cat home.html';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  });
  assert.match(await log.textContent(),/END_MARKER$/);
  // A single oversized command or preview log must not defeat the total
  // console cap; and switching projects may not display the previous log.
  await p.locator('#projectSelect').evaluate(e=>{e.value='large';e.dispatchEvent(new Event('change'))});
  await p.locator('#run').evaluate(e=>e.click());
  await p.waitForFunction(()=>document.querySelector('#consoleLog').textContent.includes('QA_BIG_START'));
  assert((await log.evaluate(el=>el.textContent.length))<=1000000,'Console retained an oversized message');
  assert((await p.locator('#toast').textContent()).length<=400,'Toast retained oversized preview error');
  const preview=p.frames().find(f=>f.parentFrame());
  await preview.evaluate(()=>parent.postMessage({kind:'qc-preview',nonce:'stale-preview',type:'log',message:'QA_STALE_FRAME_LOG'},'*'));
  await p.waitForTimeout(100);
  assert.doesNotMatch(await log.textContent(),/QA_STALE_FRAME_LOG/);

  await p.locator('#consoleInput').evaluate(input=>{
   input.value='QA_PREVIOUS_PROJECT_LOG';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
  });
  await p.locator('#projectSelect').evaluate(e=>{e.value='one';e.dispatchEvent(new Event('change'))});
  assert.doesNotMatch(await log.textContent(),/QA_PREVIOUS_PROJECT_LOG/);
  await p.keyboard.press('Control+p');await input.fill('Page1');
  await input.press('ArrowDown');const visible=p.locator('#tree .file:visible');
  assert(await visible.first().evaluate(el=>el===document.activeElement));
  await visible.first().press('ArrowDown');
  assert(await visible.nth(1).evaluate(el=>el===document.activeElement),'Arrow navigation did not move between results');
  await visible.nth(1).press('Escape');assert(await input.evaluate(el=>el===document.activeElement));

  await p.close();console.log(width,'file search, DOM reuse, isolation and history access PASS');
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

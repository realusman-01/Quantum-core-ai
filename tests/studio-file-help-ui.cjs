const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const ids=['projectName','newFile','fileFilter','githubOpen','vercelOpen','integrationsOpen','versionsOpen','commandPaletteOpen','templatesOpen','professionalSettingsOpen','cloudOpen','collabOpen','teamOpen','liveCollabOpen','syntaxOpen','visualOpen','terminalOpen','rename','renameFile','deleteFile','delete'];
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const [width,height] of [[320,480],[390,760],[740,375],[1280,800]]){
  const p=await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900,reducedMotion:'reduce'});p.setDefaultTimeout(10000);let network=0,errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{if(top===window){localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'Help QA',files:{'index.html':'<h1>QA</h1>','script.js':'console.log(1)'}},{id:'two',name:'Other QA',files:{'index.html':'<p>Other</p>'}}]));localStorage.setItem('qc_studio_active_v1','one');}});
  await p.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin==='https://qa.invalid'&&['/studio.html','/vendor/acorn.js','/vendor/studio-intent.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});if(u.pathname.startsWith('/api/'))network++;return r.abort();});
  await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);if(width<=900)await p.locator('[data-tab=files]').click();
  const initial=await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));assert.equal(await p.locator('#side .file-help-icon').count(),ids.length);
  const help=p.locator('#fileHelpDialog');
  for(const [i,id] of ids.entries()){
   const b=p.locator(`[data-help-for="${id}"]`),action=p.locator('#'+id);
   assert.equal(await action.count(),1,id);assert.equal(await b.count(),1,id);
   assert.equal(await b.getAttribute('aria-haspopup'),'dialog');await b.scrollIntoViewIfNeeded();
   const bounds=await b.boundingBox();assert(bounds&&bounds.width>=24&&bounds.height>=32,`${width}/${id}: ${JSON.stringify(bounds)}`);
   assert(await b.evaluate(e=>{const r=e.getBoundingClientRect(),s=e.closest('#side').getBoundingClientRect();return r.left>=s.left-1&&r.right<=s.right+1;}),`${width}/${id} overflow`);
   if(i%2&&width===1280){await b.focus();await b.press('Enter');}else await b.click();
   await help.waitFor();assert.equal(await p.locator('dialog[open]').count(),1,`${id} opened another action`);
   assert((await help.locator('h2').textContent()).trim().length>=8);assert(await help.locator('ol li').count()>=2);assert((await help.locator('#fileHelpNote').innerText()).trim().length>10);
   assert(await help.evaluate(e=>e.scrollWidth<=e.clientWidth+1));const db=await help.boundingBox();assert(db&&db.x>=0&&db.x+db.width<=width+1&&db.height<=height+1);
   if(i%2===0)await help.getByRole('button',{name:'Got it'}).click();else await p.keyboard.press('Escape');await help.waitFor({state:'hidden'});
   assert(await b.evaluate(e=>document.activeElement===e),`focus not restored: ${id}`);
   assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),initial,`help changed workspace: ${id}`);
  }
  assert.equal(network,0,'help triggered an API request');assert.deepEqual(errors,[]);assert(await p.locator('#side').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  // Original create and destructive action buttons still open their own dialogs.
  await p.locator('#newFile').click();await p.locator('#workspaceDialog').waitFor();assert.match(await p.locator('#dialogTitle').innerText(),/Create file/);await p.keyboard.press('Escape');
  await p.locator('#deleteFile').click();await p.locator('#workspaceDialog').waitFor();assert.match(await p.locator('#dialogTitle').innerText(),/Delete file/);await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),initial);
  await p.close();console.log(`${width}x${height}: all ${ids.length} contextual guides, no original action/network/storage changes, keyboard/Escape/focus, compact layout and original controls PASS`);
 }}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

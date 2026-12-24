const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const [width,height] of [[320,480],[390,780],[740,375],[1440,900]]){
  const p=await b.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900,reducedMotion:'reduce'});p.setDefaultTimeout(10000);let errors=[],network=0;p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin==='https://qa.invalid'&&['/studio.html','/vendor/acorn.js','/vendor/studio-intent.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});if(u.pathname.startsWith('/api/'))network++;return r.abort()});
  await p.addInitScript(()=>{if(top===window){localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'qa',name:'Premium QA',files:{'index.html':'<h1>Premium QA</h1>','script.js':'let x=1;','style.css':'body{}'}}]));localStorage.setItem('qc_studio_active_v1','qa');}});
  await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);if(width<=900)await p.locator('[data-tab=files]').click();
  const before=await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));
  const foot=p.locator('#side .side-foot'),filter=p.locator('#studioToolFilter'),fold=p.locator('#studioToolsFold'),groups=p.locator('.studio-tool-group');
  assert.equal(await groups.count(),5);assert.equal(await p.locator('.studio-tool-group-body .file-tool-pair').count(),18);assert.equal(await p.locator('.file-help-icon').count(),21);
  assert.deepEqual(await groups.locator('summary span').allTextContents(),['Build & verify','Workspace','Connect & sync','Collaborate','Manage files']);
  assert(await foot.evaluate(e=>e.scrollWidth<=e.clientWidth+1),`${width}: tools overflow horizontally`);
  assert(await p.locator('#side .tree').evaluate(e=>e.clientHeight>=80),`${width}: no useful file list space`);
  assert(await p.locator('#side').evaluate(e=>e.scrollWidth<=e.clientWidth+1),`${width}: sidebar horizontal overflow`);
  // Expanded tools remain inside the independent scroll region, even past the fold.
  assert(await p.locator('.file-tool-pair').evaluateAll(rows=>rows.every(row=>{const r=row.getBoundingClientRect(),s=row.closest('.side-foot').getBoundingClientRect();return r.left>=s.left-1&&r.right<=s.right+1;})));
  await fold.click();assert.equal(await p.locator('.studio-tool-group[open]').count(),0);assert.equal(await fold.innerText(),'Expand all');
  await filter.fill('terminal');assert.equal(await groups.filter({visible:true}).count(),1);assert.equal(await p.locator('.file-tool-pair:visible').count(),1);assert(await p.locator('#terminalOpen').isVisible());assert(await fold.isDisabled());
  await p.locator('[data-help-for=terminalOpen]').click();await p.getByRole('dialog',{name:'Isolated terminal',exact:true}).waitFor();assert(await p.locator('#fileHelpDialog').isVisible());await p.getByRole('button',{name:'Got it',exact:true}).click();
  assert.equal(await p.locator('#terminalDialog').count(),1);assert(!await p.locator('#terminalDialog').isVisible());
  await filter.press('Escape');assert.equal(await filter.inputValue(),'');assert.equal(await p.locator('.studio-tool-group[open]').count(),0);assert.equal(await fold.innerText(),'Expand all');
  await fold.click();assert.equal(await p.locator('.studio-tool-group[open]').count(),5);assert.equal(await fold.innerText(),'Collapse all');
  await filter.fill('zzunknown');assert(await p.getByText('No matching workspace tools.').isVisible());await p.getByRole('button',{name:'Clear tool search'}).click();assert.equal(await p.locator('.studio-tool-group[open]').count(),5);
  // Original controls still work; actions are not triggered by the search or help.
  assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);assert.equal(network,0);
  await p.locator('#newFile').click();await p.locator('#workspaceDialog').waitFor();assert.match(await p.locator('#dialogTitle').innerText(),/Create file/);await p.keyboard.press('Escape');
  if(width>900){assert.equal(await p.locator("#codeTab").getAttribute("aria-pressed"),"true");await p.locator("#previewTab").click();assert.equal(await p.locator("#previewTab").getAttribute("aria-pressed"),"true");await p.locator("#codeTab").click();assert.equal(await p.locator("#codeTab").getAttribute("aria-pressed"),"true");}assert.deepEqual(errors,[]);await p.close();console.log(`${width}x${height} premium shell: 5 grouped sections, 18 tools, 21 info icons, collapse/filter restore, no overflow or data changes PASS`);
 }}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

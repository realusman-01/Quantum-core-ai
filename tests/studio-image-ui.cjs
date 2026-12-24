const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP7sAAAAASUVORK5CYII=';
const file={name:'design.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
const projects=[{id:'one',name:'One',files:{'index.html':'<h1>OLD</h1>'}},{id:'two',name:'Two',files:{'index.html':'<h1>Two</h1>'}}];
const url='https://qa.invalid/studio.html';
const stream=(...events)=>events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{
  for(const [width,height] of [[320,700],[390,700],[320,650],[320,480],[740,375]]){
   const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
   page.setDefaultTimeout(7000);const calls=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
   let fail=true;
   await page.route('**/*',async route=>{
    if(route.request().url()===url)return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8')});
    if(route.request().url().endsWith('/vendor/studio-intent.js')&&fs.existsSync(path.join(__dirname,'../vendor/studio-intent.js')))return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'../vendor/studio-intent.js'),'utf8')});
    if(route.request().url()===new URL('/api/chat',url).href){
      const payload=route.request().postDataJSON();calls.push(payload);
      if(fail){fail=false;return route.fulfill({status:503,contentType:'application/json',body:'{"error":"Retryable test error"}'});}
      return route.fulfill({contentType:'text/event-stream',body:stream({type:'chunk',text:JSON.stringify({summary:'Built',operations:[{type:'write',path:'index.html',content:'<h1>Built</h1>'}]})},{type:'done'})});
    }
    return route.abort();
   });
   await page.addInitScript(projects=>{if(top===window){localStorage.setItem('qc_studio_projects_v1',JSON.stringify(projects));localStorage.setItem('qc_studio_active_v1','one')}},projects);
   await page.goto(url);await page.locator('[data-tab=ai]').click();
   if(width===320&&height===700)await page.addStyleTag({content:'#right .intro>p{font-size:13px!important;line-height:1.7!important}'});
   const pick=page.locator('#studioImagePick'),input=page.locator('#studioImageFile'),chip=page.locator('#studioImageChip');
   const box=await pick.boundingBox();assert(box&&box.height>=44&&box.x>=0&&box.x+box.width<=width+1);
   await input.setInputFiles({name:'bad.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});assert(!await chip.isVisible());
   await input.setInputFiles({...file,buffer:Buffer.from('not an image')});await page.waitForTimeout(100);assert(!await chip.isVisible());
   await input.setInputFiles(file);await chip.waitFor({state:'visible'});
   assert.match(await page.locator('#studioImageName').textContent(),/design.png/);
   assert(await chip.evaluate(e=>e.scrollWidth<=e.clientWidth+1));const submitBox=await page.locator("#ask").boundingBox();assert(submitBox&&submitBox.y+submitBox.height<=height+1,JSON.stringify({width,height,submitBox}));
   const reviewBox=await page.locator("#reviewChoice").boundingBox();assert(reviewBox&&reviewBox.y>=0&&reviewBox.y+reviewBox.height<=height+1);
   assert(!await page.evaluate(png=>Object.values(localStorage).some(v=>v.includes(png)),png));
   await page.locator('#studioImageRemove').click();assert(!await chip.isVisible());
   await input.setInputFiles(file);await chip.waitFor({state:'visible'});
   await page.locator('#modeResearch').click();assert(!await chip.isVisible());assert(!await pick.isVisible());
   await page.locator('#modeBuild').click();assert(!await chip.isVisible());
   await input.setInputFiles(file);await chip.waitFor({state:'visible'});
   await page.locator('#prompt').fill('Build a page using my attached screenshot.');await page.locator('#ask').click();
   await page.waitForFunction(()=>!document.querySelector('#ask').disabled);
   assert.equal(calls.length,1);assert.deepEqual(calls[0].contents[0].parts[1].inlineData,{mimeType:'image/png',data:png});assert(await chip.isVisible());
   assert(!await page.evaluate(png=>Object.values(localStorage).some(v=>v.includes(png)),png));
   await page.locator('#ask').click();await page.waitForFunction(()=>!document.querySelector('#ask').disabled);
   assert.equal(calls.length,2);assert(!await chip.isVisible());assert(!await page.evaluate(png=>Object.values(localStorage).some(v=>v.includes(png)),png));
   await input.setInputFiles(file);await chip.waitFor({state:'visible'});
   await page.locator('#projectSelect').selectOption('two');assert(!await chip.isVisible());
   assert.equal(errors.length,0,errors.join('\n'));
   await page.close();
  }
 }finally{await browser.close()}
 console.log('Studio image UI PASS: 320/390 portrait and 320x480/740x375 compact picker, invalid image rejection, reference payload, removal, research isolation, recoverable failure retained, success/project-switch cleared, no browser persistence.');
})().catch(e=>{console.error(e);process.exitCode=1});

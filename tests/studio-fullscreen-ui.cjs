const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const [width,height,mode] of [[1280,800,'native'],[390,800,'denied'],[320,650,'unsupported'],[840,390,'unsupported']]){
   const p=await b.newPage({viewport:{width,height},hasTouch:width<=900});
   const initial={'index.html':'<button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>'};
   p.setDefaultTimeout(15000);
   await p.addInitScript(({mode,initial})=>{
    if(top!==window)return;
    localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'fullscreen',name:'Fullscreen QA',files:initial}]));
    if(mode==='denied'){Element.prototype.requestFullscreen=function(){return Promise.reject(new Error('denied'))};}
    if(mode==='unsupported'){Object.defineProperty(document,'fullscreenEnabled',{value:false});}
   },{mode,initial});
   await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/')))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    return r.abort();
   });
   await p.goto('https://qa.invalid/studio.html');
   const mobile=width<=900;
   await p.locator(mobile?'[data-tab=preview]':'#previewTab').click();
   const frame=p.frameLocator('#frame'),counter=frame.locator('#counter');
   await counter.click();
   assert.equal(await counter.textContent(),'1');
   const before=await p.locator('#frame').getAttribute('srcdoc');
   const enter=p.locator('#previewFullscreen'),exit=p.locator('#previewExitFullscreen');
   await enter.click();
   await exit.waitFor({state:'visible'});
   if(mode==='native')await p.waitForFunction(()=>document.fullscreenElement===document.querySelector('#preview'));
   await p.waitForFunction(()=>document.querySelector('#preview').classList.contains('preview-fullscreen'));
   let box=await p.locator('#frame').boundingBox();
   assert.ok(Math.abs(box.x)<2&&Math.abs(box.y)<2&&Math.abs(box.width-width)<2&&Math.abs(box.height-height)<2,JSON.stringify(box));
   assert.equal(await p.locator('#frame').getAttribute('sandbox'),'allow-scripts allow-forms');
   assert.equal(await p.locator('#frame').getAttribute('srcdoc'),before);
   assert.equal(await counter.textContent(),'1');
   await counter.click();
   assert.equal(await counter.textContent(),'2');
   assert.equal(await p.locator('.toolbar').evaluate(e=>e.inert),true);
   if(mode!=='native'){
    await p.setViewportSize({width:width+20,height});
    await p.waitForFunction(()=>document.querySelector('#preview').classList.contains('preview-fullscreen'));
    box=await p.locator('#frame').boundingBox();
    assert.ok(Math.abs(box.width-(width+20))<2&&Math.abs(box.height-height)<2);
   }
   await exit.click();
   await exit.waitFor({state:'hidden'});
   await p.waitForFunction(()=>!document.fullscreenElement&&!document.querySelector('.toolbar').inert);
   assert.equal(await counter.textContent(),'2');
   assert.equal(await p.locator('#frame').getAttribute('srcdoc'),before);
   assert.equal(await enter.getAttribute('aria-pressed'),'false');
   await enter.click();
   await exit.waitFor({state:'visible'});
   await exit.focus();await p.keyboard.press('Escape');
   await exit.waitFor({state:'hidden'});
   await p.waitForFunction(()=>!document.fullscreenElement);
   await p.locator(mobile?'[data-tab=code]':'#codeTab').click();
   await enter.waitFor({state:'hidden'});
   const files=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
   assert.deepEqual(files,initial);
   await p.close();
   console.log(width+'x'+height,mode,'full viewport, preserved iframe/data, exit/Escape, resize and sandbox PASS');
  }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

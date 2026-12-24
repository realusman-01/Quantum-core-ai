const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const entry of ['keyboard','palette'])for(const fail of [false,true]){
   const page=await browser.newPage();
   page.setDefaultTimeout(12000);
   await page.route('**/*',route=>route.request().url()==='https://qa.invalid/studio.html'
     ?route.fulfill({path:path.join(__dirname,'../studio.html')}):route.abort());
   await page.goto('https://qa.invalid/studio.html');
   await page.waitForSelector('#fileFilter');
   await page.evaluate(fail=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
     if(key==='qc_studio_editor_preferences_v1'||(key==='qc_studio_projects_v1'&&value.startsWith('[')))
      throw new DOMException('full','QuotaExceededError');
     return set.call(this,key,value);
    };
    const open=indexedDB.open.bind(indexedDB);
    indexedDB.open=(...args)=>{
     const proxy={};
     window.releaseSave=()=>{
      if(fail)return proxy.onerror();
      const request=open(...args);
      request.onupgradeneeded=()=>{proxy.result=request.result;proxy.onupgradeneeded();};
      request.onsuccess=()=>{proxy.result=request.result;proxy.onsuccess();};
      request.onerror=()=>proxy.onerror();
     };
     return proxy;
    };
    document.querySelector('#code').value='synthetic edit';
   },fail);
   if(entry==='keyboard')await page.keyboard.press('Control+s');
   else{
    await page.keyboard.press('Control+Shift+P');
    await page.fill('#paletteQuery','Save project locally');
    await page.keyboard.press('Enter');
   }
   await page.waitForFunction(()=>!!window.releaseSave);
   assert.equal(await page.textContent('#save'),'Saving…');
   assert.notEqual(await page.textContent('#toast'),'Workspace saved locally');
   await page.evaluate(()=>window.releaseSave());
   if(fail){
    await page.waitForSelector('#workspaceLockDialog[open]');
    assert.match(await page.textContent('#toast'),/Save failed/);
   }else{
    await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Workspace saved locally');
    await page.keyboard.press('Control+Shift+P');
    await page.fill('#paletteQuery','Editor preferences');
    await page.keyboard.press('Enter');
    await page.selectOption('#professionalFontSize','16');
    await page.getByRole('button',{name:'Apply preferences'}).click();
    assert.match(await page.textContent('#toast'),/session only/);
    await page.reload();
    await page.waitForSelector('#fileFilter');
    await page.waitForFunction(()=>document.querySelector('#code').value==='synthetic edit');
   }
   console.log(entry,fail?'failure':'success','PASS');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});

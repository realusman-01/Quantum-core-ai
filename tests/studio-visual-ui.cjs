const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const width of [320,1280]){
   const page=await browser.newPage({viewport:{width,height:720}});
   page.setDefaultTimeout(10000);
   const original='<script>window.visualLeak=true;const sample="<p>fake</p>"</script><!--<p>fake</p>--><h1>Same</h1><p style="margin:0">Same</p>';
   await page.addInitScript(source=>{
    if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'Site',files:{'index.html':source,'other.txt':'keep'}}]));
   },original);
   const writes=[];
   await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(r.request().method()!=='GET')writes.push(u.pathname);
    if(u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/')))
      return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    return r.abort();
   });
   await page.goto('https://qa.invalid/studio.html');
   const click=id=>page.locator('#'+id).click();
   const files=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
   await click('visualOpen');
   assert.equal(await page.locator('#visualCanvas button').count(),2);
   assert(await page.locator('#visualDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
   await page.fill('#visualText','Discard');
   await click('visualClose');
   assert.equal((await files())['index.html'],original);
   await click('visualOpen');
   await page.locator('#visualCanvas button').nth(1).click();
   await page.fill('#visualText','<img onerror=x> & More');
   await page.fill('#visualSize','110');
   assert(await page.isDisabled('#visualApply'));
   await page.fill('#visualSize','22');
   await page.selectOption('#visualAlign','center');
   await page.check('#visualTint');
   assert.equal(await page.locator('#visualDialog img').count(),0);
   await click('visualApply');
   await page.waitForSelector('#visualDialog',{state:'hidden'});
   const expected=original.replace('margin:0">Same','margin:0;font-size:22px;text-align:center;color:#6541cc;">&lt;img onerror=x&gt; &amp; More');
   assert.deepEqual(await files(),{'index.html':expected,'other.txt':'keep'});
   assert.equal(await page.evaluate(()=>window.visualLeak),undefined);
   assert.deepEqual(writes,[]);
   await click('undoChanges');
   assert.equal((await files())['index.html'],original);
   console.log(width,'visual edits, cancel, escaping, isolation, bounds and undo PASS');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

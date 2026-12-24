const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});
  try{
    const page=await browser.newPage({viewport:{width:320,height:650}});
    page.setDefaultTimeout(10000);
    const requests=[];
    await page.addInitScript(()=>{
      localStorage.setItem('qc_studio_projects_v1',JSON.stringify([
        {id:'one',name:'First',files:{'main.ts':'const value: number = 3;',
          'app.tsx':'const view = <div/>;\nconst bad: = 2;',
          'test.js':'throw Error("never execute");','.ssh/key.ts':'invalid : ='}},
        {id:'two',name:'Second',files:{'large.ts':'x'.repeat(200001)}}
      ]));
      const Original=window.Worker;
      window.Worker=class extends Original{
        postMessage(data){
          window.sentPaths=data.map(item=>item.path);
          if(!window.delayCheck)super.postMessage(data);
        }
        terminate(){window.ended=(window.ended||0)+1;super.terminate();}
      };
    });
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      requests.push(u.pathname);
      if(u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/')))
        return route.fulfill({path:path.join(__dirname,'..',u.pathname)});
      return route.abort();
    });
    await page.goto('https://qa.invalid/studio.html');
    const click=id=>page.locator('#'+id).click();
    const result=page.locator('#syntaxResult');
    const storage=()=>page.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));
    const before=await storage();
    await click('syntaxOpen');
    requests.length=0;
    await click('syntaxRun');
    await page.waitForFunction(()=>document.querySelector('#syntaxRun').disabled===false);
    assert.match(await result.textContent(),/3 checked · 1 skipped · 1 syntax errors\napp.tsx:2:\d+/);
    assert.deepEqual(await page.evaluate(()=>window.sentPaths),['main.ts','app.tsx','test.js']);
    assert.deepEqual(requests,['/vendor/studio-parser.js']);
    assert.equal(await storage(),before);
    await page.evaluate(()=>window.delayCheck=true);
    await click('syntaxRun');
    await page.waitForFunction(()=>window.ended===1&&document.querySelector('#syntaxStop').disabled===false);
    await click('syntaxStop');
    assert.match(await result.textContent(),/stopped/);
    await click('syntaxRun');
    await page.waitForFunction(()=>document.querySelector('#syntaxResult').textContent.includes('Timed out'));
    assert.equal(await storage(),before);
    await click('syntaxRun');
    await page.evaluate(()=>{
      const picker=document.querySelector('#projectSelect');
      picker.value='two';
      picker.dispatchEvent(new Event('change'));
    });
    assert.match(await result.textContent(),/stopped/);
    await click('syntaxRun');
    assert.match(await result.textContent(),/exceeds check limits/);
    await page.keyboard.press('Escape');
    await click('cloudOpen');
    assert.match(await page.locator('#cloudDialog').textContent(),/shared across logins in this browser profile/);
    console.log('Mobile worker, TSX location, protected files, stop, timeout, project switch, limits, local privacy PASS');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

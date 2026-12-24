const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
  try{
    const p=await browser.newPage({viewport:{width:390,height:820}});
    p.setDefaultTimeout(10000);
    const find='function paintBanner(){return "red"}',content=find.replace('red','blue');
    const source='// filler\n'.repeat(9000)+find+'\n'+'// end\n'.repeat(11000);
    const key='qc_studio_projects_v1';
    const moduleFind='export function paintModule(){return \"red\"}';
    const moduleSource='// module filler\n'.repeat(7500)+moduleFind;
    await p.addInitScript(({key,source,moduleSource})=>{
      if(window===top)localStorage.setItem(key,JSON.stringify([{id:'demo',name:'Demo',files:{'app.js':source,'module.mjs':moduleSource,'.env':'PRIVATE_TOKEN'}}]));
    },{key,source,moduleSource});
    let request,patch={summary:'Updated banner',operations:[{type:'replace',path:'app.js',find,content}]};
    await p.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(url.origin!=='https://qa.invalid')return r.abort();
      if(['/studio.html','/vendor/studio-intent.js','/vendor/acorn.js'].includes(url.pathname))
        return r.fulfill({path:path.join(__dirname,'..',url.pathname)});
      if(url.pathname!=='/api/chat')return r.abort();
      request=r.request().postDataJSON();
      return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
    });
    await p.goto('https://qa.invalid/studio.html');
    await p.locator('[data-tab=ai]').click();
    await p.locator('#prompt').fill('Update paintBanner in app.js to return blue');
    await p.locator('#ask').click();
    await p.locator('.agent-activity[data-state=success]').waitFor();
    assert.equal(request.studioExcerpts,true);
    const text=request.contents[0].parts[0].text;
    assert(text.length<=80000&&!text.includes('PRIVATE_TOKEN'));
    assert(JSON.parse(text).files[0].excerpts.some(w=>w.content.includes(find)));
    const saved=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files['app.js'],key);
    assert.equal(await saved(),source.replace(find,content));
    await p.locator('#undoChanges').evaluate(el=>el.click());
    assert.equal(await saved(),source);
    console.log('Mobile excerpt build, save and undo PASS');
    await p.locator('[data-tab=ai]').click();
    patch={summary:'Invalid replacement',operations:[{type:'write',path:'note.txt',content:'New file'},{type:'replace',path:'module.mjs',find:moduleFind,content:'export function paintModule(){return ('}]};
    await p.locator('#prompt').fill('Update paintModule in module.mjs');
    await p.locator('#ask').click();
    await p.locator('.agent-activity[data-state=failed]').waitFor();
    const allFiles=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,key);
    assert.equal((await allFiles())['module.mjs'],moduleSource);
    assert(!Object.hasOwn(await allFiles(),'note.txt'));
    patch={summary:'Valid module',operations:[{type:'replace',path:'module.mjs',find:moduleFind,content:moduleFind.replace('red','blue')}]};
    await p.locator('#prompt').fill('Update paintModule in module.mjs to return blue');
    await p.locator('#ask').click();
    await p.locator('.agent-activity[data-state=success]').last().waitFor();
    assert.equal((await allFiles())['module.mjs'],moduleSource.replace('return "red"','return "blue"'));
    console.log('Mobile module replacement rejected invalid patch atomically; valid module saved.');

  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

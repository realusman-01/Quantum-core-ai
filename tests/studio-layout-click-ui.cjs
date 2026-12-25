const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 const store='qc_studio_projects_v1';
 const block='<h1>One</h1>\n<p>Two</p>',tail='<p>Three</p>',base='<main>'+block+'\n'+tail+'<!-- keep --><p>Four</p></main>';
 const click='<button type="button" id="add">Add</button><p id="count">0</p><script src="script.js"></script>';
 const corrected='document.getElementById("add").onclick=()=>document.getElementById("count").textContent="1";';
 try{
 for(const width of [320,1200]){
  const p=await browser.newPage({viewport:{width,height:710}});p.setDefaultTimeout(10000);const errors=[],requests=[];
  p.on('pageerror',e=>errors.push(e.message));
  const files={'index.html':width===320?click:base,'script.js':'// test'};
  await p.addInitScript(({files,store})=>{if(top===window)localStorage.setItem(store,JSON.stringify([{id:'one',name:'One',files}]))},{files,store});
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html')return r.fulfill({contentType:'text/html',body:require('node:fs').readFileSync(path.join(__dirname,'../studio.html'),'utf8').replace('// @studio-end diagnostics','window.qaRunPreview=runStudioDebugPreview;')});
   if(u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/chat')return r.abort();
   const body=JSON.parse(r.request().postDataJSON().contents[0].parts[0].text);
   requests.push(body);
   const text=JSON.stringify({summary:'Update',operations:[{type:'write',path:'script.js',content:body.runtimeRepair?corrected:'// wrong result'}]});
   return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
  });
  await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);
  const stored=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,store);
  if(width===320){
   await p.click('[data-tab=ai]');await p.click('#debugClickOpen');
   await p.fill('#debugButton','add');await p.fill('#debugOutput','count');await p.fill('#debugExpected','1');await p.click('#debugClickForm [type=submit]');
   await p.fill('#prompt','Fix script.js to increment the counter on click');await p.click('#ask');
   await p.locator('#runtimeReviewDialog[open]').waitFor();
   assert.deepEqual(await stored(),files);assert.equal(requests.length,2);
   const repair=requests[1].runtimeRepair;
   assert.deepEqual(repair.observed,[{kind:'assertion',previewLine:0,previewColumn:0}]);
   assert.equal(requests[1].files.length,1);assert(!JSON.stringify(repair).includes('expected'));
   await p.click('#runtimeReviewApply');await p.waitForFunction(k=>JSON.parse(localStorage.getItem(k))[0].files['script.js'].includes('onclick'),store);
   assert.equal((await stored())['script.js'],corrected);
   assert.equal(await p.inputValue('#debugExpected'),'');
   assert.equal(await p.locator('[data-runtime-debug]').count(),0);
   const trial=await p.evaluate(async()=>{
    const run=async html=>window.qaRunPreview({'index.html':html},new AbortController().signal,{button:'test',output:'out',expected:'1'});
    const old='<p id="out">1</p><button id="test" type="button">Test</button>';
    return [(await run(old)).diagnostics[0].code,(await run('<form>'+old+'</form>')).diagnostics[0].code,(await run(old+old)).diagnostics[0].code];
   });
   assert.deepEqual(trial,['assertion','button','button']);
  }else{
   await p.click('#visualOpen');assert.equal(await p.locator('#visualRange option').count(),3);
   await p.selectOption('#visualRange','2');assert.equal(await p.locator('#visualCanvas .qc-range').count(),2);
   const to=p.locator('#visualCanvas button').nth(2),size=await to.boundingBox();
   await p.locator('#visualCanvas button').first().dragTo(to,{targetPosition:{x:30,y:Math.floor(size.height*.8)}});
   assert.equal(await p.textContent('#visualAfter'),tail+'\n'+block);assert.deepEqual(await stored(),files);await p.click('#visualDiscard');
   await p.selectOption('#visualRange','2');await p.click('#visualStack');assert.match(await p.textContent('#visualAfter'),/flex-direction:column/);await p.click('#visualDiscard');
   await p.selectOption('#visualRange','2');await p.click('#visualGrid');const after=await p.textContent('#visualAfter');assert.match(after,/auto-fit/);
   await p.click('#visualApply');await p.locator('#visualDialog').waitFor({state:'hidden'});
   assert.equal((await stored())['index.html'],base.replace(block,after));assert.equal(requests.length,0);
  }
  assert.deepEqual(errors,[]);await p.close();
 }
 console.log('Opt-in click assertion, constrained repair, recheck, exact review, ambiguous/form buttons, multi-block drag and responsive rows PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

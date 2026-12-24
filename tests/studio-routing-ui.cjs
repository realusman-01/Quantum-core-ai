const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:720}});p.setDefaultTimeout(10000);
  await p.addInitScript(()=>{if(top===window&&!localStorage.getItem('qc_studio_projects_v1'))localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'routing',name:'QA',files:{'index.html':'<h1>Original</h1>'}}]));});
  let seen,release;const wait=new Promise(r=>release=r);
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/chat')return r.abort();
   seen=r.request().postDataJSON();await wait;
   return r.fulfill({contentType:'text/event-stream',body:[{type:'status',stage:'routing_profile',status:'Routing: Detailed answer',detail:'Full eligible coding route.'},{type:'status',stage:'routing_summary',status:'Validated response ready',detail:'1 generation attempt(s). No file changes.'},{type:'chunk',text:JSON.stringify({summary:'Four.',operations:[]})},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
  });
  await p.goto('https://qa.invalid/studio.html');if(width<=900)await p.locator('[data-tab=ai]').click();
  await p.locator('#routingThorough').click();assert.equal(await p.locator('#routingThorough').getAttribute('aria-pressed'),'true');
  await p.reload();if(width<=900)await p.locator('[data-tab=ai]').click().catch(()=>{});
  assert.equal(await p.locator('#routingThorough').getAttribute('aria-pressed'),'true');
  await p.locator('#modeAsk').click();await p.locator('#prompt').fill('What is 2+2?');await p.locator('#ask').click();
  await p.waitForFunction(()=>document.querySelector('#routingThorough').disabled);
  assert.equal(await p.locator('#routingAuto').isDisabled(),true);
  await p.waitForFunction(()=>document.querySelector('.agent-activity').textContent.includes('Sending')); 
  // The browser request is intercepted before the mock response is released.
  for(let i=0;i<30&&!seen;i++)await new Promise(r=>setTimeout(r,50));
  assert.equal(seen.studioRouting,'thorough');assert.equal(seen.studioReadOnly,true);
  release();
  await p.locator('.agent-activity[data-state=success]').waitFor({state:'attached'});
  assert.match(await p.locator('.agent-activity').textContent(),/Validated response ready/);
  await p.locator('#modeResearch').click();assert.equal(await p.locator('#routingChoice').isVisible(),false);
  await p.locator('#modeBuild').click();assert.equal(await p.locator('#routingChoice').isVisible(),true);
  assert(await p.locator('#right').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
  await p.close();console.log(width,'persistent routing preference, read-only payload, busy lock, observed status and mobile fit PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

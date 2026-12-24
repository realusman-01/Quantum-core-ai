const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  const page=await browser.newPage({viewport:{width:360,height:800}});
  page.setDefaultTimeout(15000);
  const key='qc_studio_projects_v1',find='export function paintBanner(){return "red"}';
  const source='// padding\n'.repeat(5500)+'// UNSEEN_TEXT\n'+'// filler\n'.repeat(5000)+find+'\n'+'// end\n'.repeat(9500);
  const files={'banner.mjs':source,'note.txt':'old','.env':'PRIVATE_TOKEN'};
  await page.addInitScript(({key,files})=>{
   if(top!==window)return;
   const row={id:'one',name:'One',files};
   if(location.search==='?links'){
    row.files={'index.html':''};
    row.github={autoCommit:true,snapshot:{repo:'example/demo',branch:'main',writable:true,manifest:[{path:'index.html',sha:'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'}]}};
   }
   localStorage.setItem(key,JSON.stringify([row]));
  },{key,files});
  const broken={type:'replace',path:'banner.mjs',find,content:'export function paintBanner( {'};
  const fixed={...broken,content:find.replace('red','blue')};
  const note={type:'write',path:'note.txt',content:'updated'};
  let mode='success',requests=[],release,githubCalls=0;
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(['/studio.html','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))
     return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname==='/api/github')githubCalls++;
   if(u.pathname!=='/api/chat')return r.abort();
   const body=r.request().postDataJSON(),data=JSON.parse(body.contents[0].parts[0].text);
   requests.push(data);
   let operations=[note,broken];
   if(mode==='links')operations=[{type:'write',path:'index.html',content:'<script src="./absent.js"></script><link rel="stylesheet" href="style.css"><script src="https://example.com/external.js"></script><script type="module">import("./lazy-inline.js");import React from "react";</script>'}];
   if(mode==='unsafe')operations.push({type:'delete',path:'.env'});
   if(data.syntaxRepair){
    if(mode==='cancel'||mode==='manual')await new Promise(resolve=>{release=resolve});
    operations=mode==='scope'?[fixed,note]:mode==='invalid'?[{...fixed,content:'export const = ;'}]:
      mode==='anchor'?[{...fixed,find:'red'}]:[fixed];
   }
   const patch={summary:'Updated banner',operations};
   await r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')}).catch(()=>{});
  });
  const saved=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k))[0],key);
  for(mode of ['links','success','scope','anchor','invalid','unsafe','cancel','manual']){
   requests=[];release=null;
   await page.goto('https://qa.invalid/studio.html'+(mode==='links'?'?links':''));
   await page.locator('[data-tab=ai]').click();
   await page.locator('#prompt').fill('Fix the paintBanner bug in banner.mjs and update note.txt');
   await page.locator('#ask').click();
   const card=page.locator('.agent-activity').last();
   await card.locator('[data-stage=build_plan]').waitFor({state:'attached'});
   assert.match(await card.locator('[data-stage=build_plan]').textContent(),/Trace the reported failure/);
   if(mode==='cancel'||mode==='manual'){
    await card.locator('[data-stage=local_repair]').waitFor({state:'attached'});
    for(let i=0;!release&&i<100;i++)await page.waitForTimeout(20);
    assert(release);
    assert.deepEqual((await saved()).files,files);
    if(mode==='cancel')await card.locator('.agent-activity-stop').click();
    else await page.locator('#code').evaluate(el=>{el.value='manual';el.dispatchEvent(new Event('input'))});
    release();
   }
   await page.waitForFunction(()=>document.querySelector('.agent-activity')?.dataset.state!=='running');
   const state=await card.getAttribute('data-state');
   if(mode==='links'){
    assert.equal(state,'success');
    const message=await card.locator('[data-stage=link_warning]').textContent();
    assert.match(message,/absent.js/);assert.match(message,/style.css/);assert.match(message,/lazy-inline.js/);assert(!message.includes('external.js'));assert(!message.includes('react'));
    assert.equal(requests.length,1);
    assert.equal(githubCalls,0);assert.match(await card.textContent(),/Auto-commit paused/);
    console.log('HTML linked assets and auto-commit pause PASS');continue;
   }
   assert.equal(state,mode==='success' ?'success':mode==='cancel'?'stopped':'failed',mode+' '+(await card.textContent()).slice(-280));
   assert.equal(requests.length,mode==='unsafe'?1:2);
   assert(!/UNSEEN_TEXT|PRIVATE_TOKEN/.test(JSON.stringify(requests)));
   if(requests[1])assert.deepEqual(requests[1].syntaxRepair.operation,broken);
   const stored=await saved();
   if(mode==='success'){
    assert.deepEqual(stored.files,{...files,'banner.mjs':source.replace(find,fixed.content),'note.txt':'updated'});
    assert.equal(stored.buildMemory.length,2);
    await page.locator('#undoChanges').evaluate(e=>e.click());
    assert.deepEqual((await saved()).files,files);
   }else assert.deepEqual(stored.files,mode==='manual'?{...files,'banner.mjs':'manual'}:files);
   console.log(mode,'PASS');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(String(e).slice(0,650));process.exitCode=1});

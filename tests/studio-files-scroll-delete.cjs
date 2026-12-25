const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});try{
 for(const [width,height,count] of [[320,480,3],[360,640,3],[390,780,3],[430,850,3],[740,375,3],[390,780,300],[1280,540,3],[1440,900,3]]){
  const mobile=width<=900,p=await b.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile});p.setDefaultTimeout(8000);let calls=0,errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>{const u=r.request().url();if(u==='https://qa.invalid/studio.html')return r.fulfill({path:path.join(__dirname,'../studio.html')});if(u.includes('/api/'))calls++;return r.abort();});
  await p.addInitScript(n=>{if(top===window){const files={'index.html':'<h1>Test</h1>','script.js':'let x=1;','style.css':'body{}'};for(let i=3;i<n;i++)files['file'+i+'.txt']='synthetic';localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'target',name:'Exact QA Project',files},{id:'keep',name:'Keep This Project',files:{'index.html':'Safe'}}]));localStorage.setItem('qc_studio_active_v1','target');}},count);
  await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);if(mobile)await p.locator('[data-tab=files]').click();
  const geometry=()=>p.evaluate(()=>{const side=document.querySelector('#side'),foot=side.querySelector('.side-foot');const bounds=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:r.width,h:r.height}};const r=bounds(side);const visible=id=>{const e=document.getElementById(id),x=bounds(e);return x.top>=r.top-1&&x.bottom<=Math.min(r.bottom,innerHeight)+1&&x.left>=r.left&&x.right<=r.right+1&&document.elementFromPoint(x.x+x.w/2,x.y+x.h/2)?.closest('button')===e;};return {side:r,foot:bounds(foot),scroll:side.scrollTop,max:side.scrollHeight-side.clientHeight,footScroll:foot.scrollTop,footMax:foot.scrollHeight-foot.clientHeight,deleteVisible:visible('delete'),fileVisible:visible('deleteFile')};});
  if(mobile){
   const cdp=await p.context().newCDPSession(p);
   async function swipe(from,to,x){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:from}]});for(let i=1;i<=9;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:Math.round(from+(to-from)*i/9)}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(100);}
   // Actual touch gestures in the mobile Files pane; never programmatically
   // set the scroll position or click a hidden element to pass this check.
   for(let i=0;i<18;i++){
    const g=await geometry();if(g.deleteVisible&&g.fileVisible)break;
    const x=Math.round(g.side.right-14),to=Math.round(g.side.top+15);
    let from=Math.round(Math.min(g.side.bottom-16,innerHeightFallback(height)-16));
    // When the large file tree dominates the initial viewport, start just
    // inside the header so the first gesture moves the outer pane directly.
    if(i===0&&count===300)from=Math.round(Math.min(g.side.bottom-12,g.side.top+82));
    assert(from>to,JSON.stringify(g));await swipe(from,to,x);
   }
  }else{
   const scroller=p.locator(height<=620?'#side':'#side .side-foot');await scroller.hover();await p.mouse.wheel(0,5000);await p.waitForTimeout(200);
  }
  const g=await geometry();assert(g.deleteVisible&&g.fileVisible,`${width}x${height}, ${count} files: bottom buttons not fully reachable ${JSON.stringify(g)}`);
  if(mobile||height<=620)assert.equal(g.footMax,0,'compact tools must not trap scroll in a second pane');
  // Wrong case, whitespace and keyboard submit cannot remove even a synthetic project.
  const before=await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));
  await p.locator('#delete').click();const dialog=p.locator('#workspaceDialog'),input=p.locator('#dialogInput'),submit=p.locator('#dialogSubmit');
  assert(await dialog.isVisible());assert.equal(await input.inputValue(),'');assert(await submit.isDisabled());
  for(const bad of ['exact QA Project','Exact QA Project ','Keep This Project']){
   await input.fill(bad);assert(await submit.isDisabled());await input.press('Enter');assert(await dialog.isVisible());assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);
  }
  // Even a forced form submit must validate the actual text, not trust only
  // the disabled button.
  await p.locator('#workspaceDialogForm').evaluate(form=>form.dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true})));
  assert.match(await p.locator('#dialogError').innerText(),/exact project name/i);assert(await submit.isDisabled());
  assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);
  await input.fill('Exact QA Project');assert(await submit.isEnabled());await input.fill('Exact QA');assert(await submit.isDisabled());await p.keyboard.press('Escape');assert(!await dialog.isVisible());
  assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);
  // Delete only the disposable target with exact typed verification.
  await p.locator('#delete').click();assert.equal(await input.inputValue(),'');assert(await submit.isDisabled());await input.fill('Exact QA Project');await submit.click();await dialog.waitFor({state:'hidden'});
  const remaining=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.deepEqual(remaining.map(x=>x.id),['keep']);assert.equal(remaining[0].files['index.html'],'Safe');
  assert.equal(calls,0);assert.deepEqual(errors,[]);console.log(width,height,count,'actual scroll reach + exact case-sensitive verified deletion PASS');await p.close();
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
function innerHeightFallback(height){return height;}

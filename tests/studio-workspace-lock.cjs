const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8');
const vendor=fs.readFileSync(path.join(__dirname,'../vendor/jszip.min.js'),'utf8');
const key='qc_studio_projects_v1';
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
try{
 for(const width of [390,1200]){
  const c=await browser.newContext({viewport:{width,height:850},acceptDownloads:true});let modelCalls=0;
  await c.route('**/*',r=>{const u=r.request().url();if(u==='https://qa.invalid/studio.html')return r.fulfill({contentType:'text/html',body:html});if(u==='https://qa.invalid/vendor/jszip.min.js')return r.fulfill({contentType:'text/javascript',body:vendor});if(u.includes('/api/'))modelCalls++;return r.abort();});
  const a=await c.newPage(),b=await c.newPage(),errors=[];for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
  const stored=()=>a.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  await a.goto('https://qa.invalid/studio.html');await a.waitForFunction(()=>!document.querySelector('.app').inert);
  if(width===390&&await a.locator('#side').evaluate(e=>e.classList.contains('open')))await a.locator('#closeFiles').click();await a.locator('#code').waitFor({state:'visible'});
  await a.locator('#code').fill('first saved value');await a.waitForFunction(k=>JSON.parse(localStorage.getItem(k))?.[0].files['index.html']==='first saved value',key);
  await b.goto('https://qa.invalid/studio.html');await b.locator('#workspaceLockDialog').waitFor({state:'visible'});
  assert.match(await b.locator('#workspaceLockMessage').innerText(),/already open in another tab/);
  await a.locator('#code').fill('latest saved value');await a.waitForFunction(k=>JSON.parse(localStorage.getItem(k))?.[0].files['index.html']==='latest saved value',key);
  await b.close({runBeforeUnload:true});assert.equal((await stored())[0].files['index.html'],'latest saved value');
  const b2=await c.newPage();await b2.goto('https://qa.invalid/studio.html');await b2.locator('#workspaceLockDialog').waitFor({state:'visible'});
  await a.close();await b2.locator('#workspaceReload').click();await b2.locator('#workspaceLockDialog').waitFor({state:'hidden'});await b2.waitForFunction(()=>!document.querySelector('.app').inert);
  if(width===390&&await b2.locator('#side').evaluate(e=>e.classList.contains('open')))await b2.locator('#closeFiles').click();
  assert.equal(await b2.locator('#code').inputValue(),'latest saved value');
  // Simulate an older version of Studio not respecting the Web Lock.
  const legacy=await c.newPage();
  // A real shared storage writer from the same origin, using an inert fixture.
  await c.unroute('https://qa.invalid/legacy.html').catch(()=>{});await c.route('https://qa.invalid/legacy.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Legacy tab</title>'}));await legacy.goto('https://qa.invalid/legacy.html');
  await b2.locator('#code').fill('unsaved draft to recover');
  await legacy.evaluate(k=>{const p=JSON.parse(localStorage.getItem(k));p[0].files['index.html']='newer legacy saved value';localStorage.setItem(k,JSON.stringify(p));},key);
  await b2.locator('#workspaceLockDialog').waitFor({state:'visible'});assert.match(await b2.locator('#workspaceLockMessage').innerText(),/changed the saved workspace/);
  await b2.waitForTimeout(450);assert.equal(await legacy.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files['index.html'],key),'newer legacy saved value');
  const dialogPromise=b2.waitForEvent('dialog');const reloadClick=b2.locator('#workspaceReload').click();const confirmation=await dialogPromise;assert.match(confirmation.message(),/unsaved edits/);await confirmation.dismiss();await reloadClick;assert.equal(await b2.locator('#code').inputValue(),'unsaved draft to recover');
  const dPromise=b2.waitForEvent('download');await b2.locator('#workspaceRecovery').click();const d=await dPromise;const saved=JSON.parse(fs.readFileSync(await d.path(),'utf8'));assert.equal(saved.format,'quantum-studio-project');assert.equal(saved.files['index.html'],'unsaved draft to recover');
  assert.equal(modelCalls,0);assert.equal(errors.length,0,errors.join('\n'));await c.close();
 }
 // Browsers without Web Locks are read-only, not unsafe writers.
 const noLocks=await browser.newContext();await noLocks.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
 await noLocks.route('**/*',r=>r.request().url()==='https://qa.invalid/studio.html'?r.fulfill({contentType:'text/html',body:html}):r.abort());
 const p=await noLocks.newPage();await p.goto('https://qa.invalid/studio.html');await p.locator('#workspaceLockDialog').waitFor({state:'visible'});assert.match(await p.locator('#workspaceLockMessage').innerText(),/does not support safe workspace locking/);assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);await noLocks.close();
 console.log('Studio workspace lock PASS: two real tabs, owner close/reload, stale legacy write blocked, unsaved draft download verified, no model call, unsupported browser fail-closed, 390/1200px.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});

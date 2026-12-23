// Optional browser regression: npm install --no-save playwright; npx playwright install chromium; node tests/studio-storage-regression.cjs
const {chromium}=require('playwright'),fs=require('fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH}:{}),args:process.env.STUDIO_CHROMIUM_PATH?['--no-sandbox']:[]});
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>r.request().url()==='https://qa.invalid/studio.html'?r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8')}):r.abort());
 await p.addInitScript(()=>{
   if(window.top!==window)return;
   const page='<button id="toggle">Toggle</button><output id="theme"></output><script>function draw(){document.querySelector("#theme").textContent=localStorage.getItem("theme")||"light"};document.querySelector("#toggle").onclick=()=>{localStorage.setItem("theme",localStorage.getItem("theme")==="dark"?"light":"dark");draw()};draw()</script>';
   localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'One',files:{'index.html':page}},{id:'two',name:'Two',files:{'index.html':page}}]));
   localStorage.setItem('qc_studio_active_v1','one');localStorage.setItem('host-secret','never-expose');document.cookie='host_secret=never-expose';
 });
 await p.goto('https://qa.invalid/studio.html');
 await p.locator('#closeFiles').click();await p.locator('#run').click();
 let f=p.frameLocator('#frame');
 await f.locator('#toggle').click();assert.equal(await f.locator('#theme').textContent(),'dark');
 const frame=()=>p.frame({url:'about:srcdoc'});
 const settle=()=>p.waitForTimeout(150);
 const nonce=()=>frame().evaluate(()=>Array.from(document.scripts).map(s=>s.textContent.match(/\)\("([a-f0-9]{32})",/)).find(Boolean)?.[1]);
 await settle();
 const nonce1=await nonce();
 const value='</script><script>window.scriptInjected=true</script> \u2028 \u2029';
 assert.equal(await frame().evaluate(value=>{localStorage.setItem('__proto__',value);localStorage.setItem('constructor','normal');return localStorage.length},value),3);
 await settle();
 assert.equal(await frame().evaluate(()=>localStorage.getItem('host-secret')),null);
 assert.equal(await frame().evaluate(()=>{try{return parent.localStorage.getItem('host-secret')}catch(e){return e.name}}),'SecurityError');
 assert.equal(await frame().evaluate(()=>{try{return document.cookie}catch(e){return e.name}}),'SecurityError');
 assert.equal(await frame().evaluate(()=>{try{localStorage.setItem('x','a'.repeat(40000));return 'NOT BLOCKED'}catch(e){return e.name}}),'QuotaExceededError');
 await p.locator('#run').click();
 await f.locator('#theme').waitFor();
 assert.equal(await f.locator('#theme').textContent(),'dark');
 assert.equal(await frame().evaluate(()=>localStorage.getItem('__proto__')),value);
 assert.equal(await frame().evaluate(()=>localStorage.key(1)),'__proto__');
 assert.equal(await frame().evaluate(()=>window.scriptInjected),undefined);
 const nonce2=await nonce();assert.notEqual(nonce1,nonce2);
 // Current iframe source but stale nonce must not overwrite.
 await frame().evaluate(nonce=>parent.postMessage({kind:'qc-preview-storage',nonce,entries:[['theme','forged']]},'*'),nonce1);
 // Correct nonce but wrong message source, origin or schema must not update.
 await p.evaluate(nonce=>window.postMessage({kind:'qc-preview-storage',nonce,entries:[['theme','forged']]},'*'),nonce2);
 await frame().evaluate(nonce=>parent.postMessage({kind:'qc-preview-storage',nonce,entries:[['theme','bad'],['theme','duplicate']]},'*'),nonce2);
 await frame().evaluate(nonce=>parent.postMessage({kind:'qc-preview-storage',nonce,entries:[['x','z'.repeat(40000)]]},'*'),nonce2);
 await settle();await p.locator('#run').click();await f.locator('#theme').waitFor();assert.equal(await f.locator('#theme').textContent(),'dark');
 await p.locator('#projectSelect').selectOption('two');
 assert.equal(await f.locator('#theme').textContent(),'light');
 assert.equal(await frame().evaluate(()=>localStorage.length),0);
 await frame().evaluate(nonce=>parent.postMessage({kind:'qc-preview-storage',nonce,entries:[['theme','forged']]},'*'),nonce2);
 await settle();await p.locator('#run').click();await f.locator('#theme').waitFor();assert.equal(await frame().evaluate(()=>localStorage.length),0);
 await frame().evaluate(()=>localStorage.setItem('theme','blue'));
 await settle();
 await p.locator('#projectSelect').selectOption('one');
 assert.equal(await f.locator('#theme').textContent(),'dark');
 assert.equal(await frame().evaluate(()=>{localStorage.removeItem('constructor');return localStorage.getItem('constructor')}),null);
 await frame().evaluate(()=>localStorage.clear());await settle();assert.equal(await frame().evaluate(()=>localStorage.length),0);await p.locator('#run').click();await f.locator('#theme').waitFor();assert.equal(await f.locator('#theme').textContent(),'light');
 await p.locator('#projectSelect').selectOption('two');assert.equal(await f.locator('#theme').textContent(),'blue');
 assert.equal(await p.evaluate(()=>localStorage.getItem('host-secret')),'never-expose');
 assert.deepEqual(errors,[]);
 await p.reload(); // Tab-local state intentionally discarded on Studio reload.
 await f.locator('#theme').waitFor();assert.equal(await f.locator('#theme').textContent(),'light');
 console.log('PASS: theme runtime, reload persistence, all storage APIs, quota, hostile strings, no host storage/cookie access, stale nonce and wrong source rejection, cross-project isolation, Studio reload clears temporary storage.');
 await b.close();
})().catch(e=>{console.error(e);process.exit(1)});

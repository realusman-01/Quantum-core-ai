const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8'),key='qc_studio_projects_v1';
const url='https://qa.invalid/studio.html',fixture='https://qa.invalid/fixture.html';
const boot=p=>p.waitForFunction(()=>!document.querySelector('.app').inert);
const read=p=>p.locator('#code').inputValue();
const edit=(p,value)=>p.evaluate(value=>{const el=document.querySelector('#code');el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},value);
async function seed(p,large){
 await p.goto(fixture);
 await p.evaluate(async ({k,large})=>{
   const raw=JSON.stringify([{id:'qa-large',name:'Synthetic',files:{'index.html':'OLD','large.txt':large?'x'.repeat(4000000):'small'},updated:1}]);
   if(!large){localStorage.setItem(k,raw);return;}
   const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('qc-studio-local-v2',1);req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');req.onsuccess=()=>resolve(req.result);req.onerror=reject;});
   await new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').put(raw,'qa-base');tx.oncomplete=resolve;tx.onabort=reject;});
   db.close();localStorage.setItem(k,JSON.stringify({studioStorage:2,key:'qa-base'}));
 },{k:key,large});
 await p.goto(url);await boot(p);await p.waitForFunction(()=>document.querySelector('#code').value==='OLD');
}
async function delayedEdit(p,value){
 // Delay the JS completion callback after a real IndexedDB transaction commits.
 await p.evaluate(()=>{
   const d=Object.getOwnPropertyDescriptor(IDBTransaction.prototype,'oncomplete');
   Object.defineProperty(IDBTransaction.prototype,'oncomplete',{...d,set(fn){
     if(this.mode==='readwrite'&&window.delayCommit&&typeof fn==='function')return d.set.call(this,function(event){window.committed=true;window.releaseCommit=()=>fn.call(this,event);});
     return d.set.call(this,fn);
   }});
   window.delayCommit=true;
 });
 await edit(p,value);await p.waitForFunction(()=>window.committed===true);
 assert.equal(await p.locator('#save').innerText(),'Saving…');
}
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
try{
 for(const route of ['reload','back','competing','legacy','legacy-large','transition','small','foreground','aborted']){
  const context=await browser.newContext({viewport:{width:route==='back'?320:390,height:780}});let calls=0;
  await context.route('**/*',r=>{const u=r.request().url();if(u===url)return r.fulfill({contentType:'text/html',body:html});if(u===fixture)return r.fulfill({contentType:'text/html',body:'<!doctype html><title>Fixture</title>'});if(u.includes('/api/'))calls++;return r.abort();});
  const p=await context.newPage();await seed(p,!['transition','small'].includes(route));
  const newest=route==='transition'?'NEWEST DRAFT'+'y'.repeat(4000000):'NEWEST DRAFT';
  if(route==='small'){
   await edit(p,newest);await p.reload();await boot(p);assert.equal(await read(p),newest);
  }else if(route==='aborted'){
   // Abort the actual transaction after the snapshot put, before commit.
   await p.evaluate(()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const req=put.apply(this,args);if(this.name==='snapshots'&&typeof args[0]==='string')req.addEventListener('success',()=>this.transaction.abort());return req;};});
   await edit(p,newest);await p.locator('#workspaceLockDialog').waitFor({state:'visible'});await p.reload();await boot(p);assert.equal(await read(p),'OLD');
  }else{
   const base=await p.evaluate(k=>localStorage.getItem(k),key);
   await delayedEdit(p,newest);
   assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),base);
   if(route==='foreground'){
    await p.evaluate(()=>window.releaseCommit());await p.waitForFunction(()=>document.querySelector('#save').textContent==='● Saved locally');await p.reload();await boot(p);assert.equal(await read(p),newest);
   }else if(route==='back'){
    await p.goBack();assert.equal(p.url(),fixture);await p.goto(url);await boot(p);assert.equal(await read(p),newest);
   }else if(route==='competing'){
    const b=await context.newPage();await b.goto(url);await b.locator('#workspaceLockDialog').waitFor({state:'visible'});assert.equal(await read(b),'OLD');
    // Release the first tab's lock via the exact pagehide handler while keeping
    // that synthetic page alive to exercise its later JS completion callback.
    await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await b.reload();await boot(b);assert.equal(await read(b),newest);
    await edit(b,'SECOND TAB NEWER');await b.waitForFunction(()=>document.querySelector('#save').textContent==='● Saved locally');
    await p.evaluate(()=>window.releaseCommit());await p.close();await b.reload();await boot(b);assert.equal(await read(b),'SECOND TAB NEWER');
   }else if(route==='legacy'||route==='legacy-large'){
    const b=await context.newPage();await b.goto(fixture);
    await b.evaluate(async ({k,large})=>{
      const raw=JSON.stringify([{id:'qa-large',name:'Legacy newer',files:{'index.html':'LEGACY NEWER','large.txt':large?'z'.repeat(4000000):'small'},updated:2}]);
      if(!large){localStorage.setItem(k,raw);return;}
      const db=await new Promise(resolve=>{const r=indexedDB.open('qc-studio-local-v2',1);r.onsuccess=()=>resolve(r.result);});
      await new Promise(resolve=>{const t=db.transaction('snapshots','readwrite');t.objectStore('snapshots').put(raw,'legacy-new');t.oncomplete=resolve;});
      db.close();localStorage.setItem(k,JSON.stringify({studioStorage:2,key:'legacy-new'}));
    },{k:key,large:route==='legacy-large'});
    await p.locator('#workspaceLockDialog').waitFor({state:'visible'});await p.reload();await boot(p);assert.equal(await read(p),'LEGACY NEWER');
   }else{
    await p.reload();await boot(p);
    assert.equal((await read(p)).length,newest.length);assert.equal((await read(p)).slice(0,12),'NEWEST DRAFT','Committed large snapshot should recover across reload before JS pointer callback');
   }
  }
  assert.equal(calls,0);await context.close();console.log(route,'PASS');
 }
 console.log('Large snapshot interrupted pointer callback recovery PASS');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});

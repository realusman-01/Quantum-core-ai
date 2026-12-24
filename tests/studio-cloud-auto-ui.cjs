const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const A='a1000000-0000-4000-8000-000000000010',B='b1000000-0000-4000-8000-000000000010',key='qc_studio_projects_v1';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}:{})});
 const context=await browser.newContext({viewport:{width:320,height:650},isMobile:true,hasTouch:true});
 try{
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({key,A,B})=>{
   if(top!==window)return;
   if(!localStorage.getItem(key)){
    // This crosses the IndexedDB threshold. Only the tiny eligible files
    // may leave the browser; the mock verifies the actual committed pointer.
    const base={id:'auto-local',name:'Auto site',files:{'index.html':'<h1>Initial</h1>','script.js':'console.log(1);','.env':'x'.repeat(4010000),'photo.png':'not-supported-binary','secret.txt':'Bearer '+'x'.repeat(40)},updated:1};
    localStorage.setItem(key,JSON.stringify([base,{id:'never-opted',name:'Local only',files:{'index.html':'Never uploaded'}}]));
    localStorage.setItem('qc_studio_active_v1',base.id);
   }
   let mock=JSON.parse(sessionStorage.getItem('qaCloudMock')||'null');
   if(!mock)mock={rows:[{user_id:B,slot:1,revision:'33333333-3333-4333-8333-333333333333',name:'Foreign',updated_at:new Date().toISOString(),payload:{files:{'index.html':'B secret'},buildMemory:[]}}],writes:0};
   const state={account:{id:A,email:'qa-a@example.invalid',is_anonymous:false},rows:mock.rows,writes:mock.writes,requests:[],listeners:[],mode:null,receiptChecks:[],persist(){sessionStorage.setItem('qaCloudMock',JSON.stringify({rows:this.rows,writes:this.writes}));}};
   window.qaCloud=state;
   state.change=user=>{state.account=user;for(const callback of state.listeners)callback(user?'SIGNED_IN':'SIGNED_OUT',user?{user}:null);};
   state.saved=async()=>{
    const value=JSON.parse(localStorage.getItem(key));if(Array.isArray(value))return value;
    const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('qc-studio-local-v2',1);request.onsuccess=()=>resolve(request.result);request.onerror=reject;});
    try{return JSON.parse(await new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readonly'),request=tx.objectStore('snapshots').get(value.key);tx.oncomplete=()=>resolve(request.result);tx.onabort=reject;}));}finally{db.close();}
   };
   class Query{
    constructor(){this.kind='select';this.filters=[];}
    select(columns){this.columns=columns;return this;}
    eq(k,v){this.filters.push([k,v]);return this;}
    order(){return this;}
    insert(row){this.kind='insert';this.row=row;return this;}
    update(row){this.kind='update';this.row=row;return this;}
    delete(){this.kind='delete';return this;}
    abortSignal(){return this;}
    then(resolve,reject){(async()=>{
      const user=state.account;state.requests.push({kind:this.kind,columns:this.columns,filters:this.filters,row:this.row});
      if(!user||user.is_anonymous)return {data:null,error:{code:'42501'}};
      const matching=state.rows.filter(r=>r.user_id===user.id&&this.filters.every(([k,v])=>r[k]===v));let rows=matching;
      if(this.kind==='insert'||this.kind==='update'){
       // Assert the write has a durable pending receipt and the uploaded content
       // was already saved locally, including when the workspace uses IndexedDB.
       const saved=await state.saved(),local=saved.find(p=>p.id==='auto-local');
       state.receiptChecks.push({pointer:!Array.isArray(JSON.parse(localStorage.getItem(key))),pending:local?.cloudSync?.pending?.revision,revision:this.row.revision,localValue:local?.files['index.html'],payload:this.row.payload.files['index.html']});
       if(this.kind==='insert'){
        if(this.row.user_id!==user.id||state.rows.some(r=>r.user_id===user.id&&r.slot===this.row.slot))return {data:null,error:{code:'23505'}};
        const row=JSON.parse(JSON.stringify(this.row));state.rows.push(row);rows=[row];
       }else for(const row of matching)Object.assign(row,JSON.parse(JSON.stringify(this.row)));
       state.writes++;state.persist();
       if(state.mode==='commitThenError'){state.mode=null;return {data:null,error:{code:'500'}};}
      }
      if(this.kind==='delete'){state.rows=state.rows.filter(r=>!matching.includes(r));state.persist();}
      return {data:rows.map(r=>Object.fromEntries(this.columns.split(',').map(c=>[c,JSON.parse(JSON.stringify(r[c]))]))),error:null};
     })().then(resolve,reject);}
   }
   window.supabase={createClient:()=>({auth:{getUser:async()=>({data:{user:state.account},error:null}),onAuthStateChange:fn=>{state.listeners.push(fn);return {data:{subscription:{unsubscribe(){}}}};}},from:table=>{if(table!=='studio_project_backups')throw Error('Unexpected table');return new Query();}})};
  },{key,A,B});
  await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin==='https://qa.invalid'&&u.pathname==='/studio.html')return route.fulfill({path:path.join(__dirname,'../studio.html'),contentType:'text/html'});if(u.origin==='https://qa.invalid'&&u.pathname.startsWith('/vendor/'))return route.fulfill({path:path.join(__dirname,'..',u.pathname)});return route.abort();});
  page.on('dialog',dialog=>dialog.accept());
  await page.clock.install();await page.goto('https://qa.invalid/studio.html');await page.locator('#cloudOpen').waitFor();
  const advance=async(ms=13000)=>{await page.clock.fastForward(ms);await page.waitForTimeout(80);};
  const expectText=async(selector,regex)=>page.waitForFunction(({selector,regex})=>new RegExp(regex,'i').test(document.querySelector(selector).textContent),{selector,regex:regex.source},{timeout:10000});
  const saved=()=>page.evaluate(()=>qaCloud.saved());
  const row=()=>page.evaluate(A=>qaCloud.rows.find(r=>r.user_id===A&&r.slot===1),A);
  const writes=()=>page.evaluate(()=>qaCloud.writes);
  const open=async()=>{await page.locator('[data-tab=files]').click();await page.locator('#cloudOpen').click();await expectText('#cloudStatus',/Signed in/);};
  const close=async()=>page.locator('#cloudClose').click();
  const edit=async text=>{await page.evaluate(text=>{const e=document.getElementById('code');e.value=text;e.dispatchEvent(new Event('input',{bubbles:true}));},text);await advance(2000);};
  const waitWrite=async(n)=>{for(let i=0;i<5&&await writes()<n;i++)await advance();await page.waitForFunction(n=>qaCloud.writes>=n,n);};
  const waitReceipt=async()=>{await page.waitForFunction(async()=>!(await qaCloud.saved()).find(p=>p.id==='auto-local').cloudSync?.pending);};
  await advance();assert.equal(await writes(),0);assert.equal(await page.evaluate(()=>qaCloud.requests.length),0);
  await open();assert(!await page.locator('#cloudList').textContent().then(v=>v.includes('Foreign')));
  await page.locator('#cloudPrepare').click();await page.locator('#cloudReview').waitFor();
  assert(await page.locator('#cloudSyncEnable').isDisabled());
  assert.match(await page.locator('#cloudReviewExcluded').textContent(),/photo\.png/);assert.match(await page.locator('#cloudReviewExcluded').textContent(),/\.env/);
  await page.locator('#cloudSyncSlot').selectOption('empty:1');assert(await page.locator('#cloudSyncEnable').isDisabled());
  assert.equal(await writes(),0);await page.locator('#cloudSyncConsent').check();await page.locator('#cloudSyncEnable').click();await expectText('#cloudSyncStatus',/Enabled|queued|Checking|Uploading|saved to cloud/);
  await waitWrite(1);await waitReceipt();assert.equal((await row()).payload.files['index.html'],'<h1>Initial</h1>');assert.deepEqual(Object.keys((await row()).payload.files).sort(),['index.html','script.js']);assert.equal((await saved())[0].cloudSync.owner,A);
  let checks=await page.evaluate(()=>qaCloud.receiptChecks);assert(checks[0].pointer);assert.equal(checks[0].pending,checks[0].revision);assert.equal(checks[0].localValue,checks[0].payload);
  assert.equal((await saved())[1].cloudSync,undefined);assert.equal((await saved())[0].files['.env'].length,4010000);
  await close();
  // Debounce multiple local changes; only the final durable snapshot syncs.
  const before=await writes();await edit('<h1>Intermediate</h1>');await edit('<h1>Debounced</h1>');await waitWrite(before+1);await waitReceipt();assert.equal((await row()).payload.files['index.html'],'<h1>Debounced</h1>');assert.equal(await writes(),before+1);
  // Offline local edits are saved before any network operation. Online event resumes.
  await context.setOffline(true);await edit('<h1>Offline local</h1>');let n=await writes();await advance(20000);assert.equal(await writes(),n);assert.equal((await saved())[0].files['index.html'],'<h1>Offline local</h1>');
  await context.setOffline(false);await waitWrite(n+1);await waitReceipt();assert.equal((await row()).payload.files['index.html'],'<h1>Offline local</h1>');
  // Simulated commit followed by lost server response. Persisted receipt is
  // recognized after reload; remote revision is not written a second time.
  await page.evaluate(()=>qaCloud.mode='commitThenError');n=await writes();await edit('<h1>Receipt recovery</h1>');await waitWrite(n+1);await page.waitForFunction(async()=>!!(await qaCloud.saved())[0].cloudSync.pending);const receipt=(await saved())[0].cloudSync.pending.revision;assert.equal((await row()).revision,receipt);
  await page.reload();await page.locator('#cloudOpen').waitFor();await advance();await waitReceipt();assert.equal((await saved())[0].cloudSync.revision,receipt);assert.equal(await writes(),n+1);
  // Change account before a new upload; same-device local saving still works.
  await page.evaluate(B=>qaCloud.change({id:B,email:'qa-b@example.invalid',is_anonymous:false}),B);await edit('<h1>Account switched</h1>');n=await writes();await advance(30000);assert.equal(await writes(),n);assert.equal((await saved())[0].files['index.html'],'<h1>Account switched</h1>');assert.equal(await page.evaluate(B=>qaCloud.rows.find(r=>r.user_id===B).payload.files['index.html'],B),'B secret');
  await page.evaluate(A=>qaCloud.change({id:A,email:'qa-a@example.invalid',is_anonymous:false}),A);await waitWrite(n+1);await waitReceipt();assert.equal((await row()).payload.files['index.html'],'<h1>Account switched</h1>');
  // An out-of-band cloud edit pauses automatic sync without touching either side.
  const conflict='55555555-5555-4555-8555-555555555555';await page.evaluate(({A,conflict})=>{const r=qaCloud.rows.find(r=>r.user_id===A);r.revision=conflict;r.payload.files['index.html']='Remote newer';qaCloud.persist();},{A,conflict});n=await writes();await edit('<h1>Local newer</h1>');await advance();await page.waitForFunction(async()=>((await qaCloud.saved())[0].cloudSync.paused==='conflict'));assert.equal(await writes(),n);assert.equal((await row()).payload.files['index.html'],'Remote newer');assert.equal((await saved())[0].files['index.html'],'<h1>Local newer</h1>');
  await open();await expectText('#cloudSyncStatus',/Cloud conflict/);await page.getByRole('button',{name:'Restore local copy'}).click();await expectText('#cloudStatus',/Local copy saved/);assert.equal((await saved()).at(-1).files['index.html'],'Remote newer');assert.equal((await saved()).at(-1).cloudSync,undefined);
  // Turn off locally without deleting the cloud backup; no later saves upload.
  await page.locator('#cloudSyncDisable').click();await expectText('#cloudStatus',/turned off locally/);assert.equal((await saved())[0].cloudSync,null);await close();await edit('<h1>After opt-out</h1>');await advance(30000);assert.equal(await writes(),n);assert.equal((await row()).revision,conflict);
  // A separate local project stays local even when auto-sync exists elsewhere.
  await open();await page.locator('#cloudPrepare').click();await page.locator('#cloudReview').waitFor();await page.locator('#cloudSyncSlot').selectOption('empty:2');await page.locator('#cloudSyncConsent').check();await page.locator('#cloudSyncEnable').click();await waitWrite(n+1);await waitReceipt();await close();n=await writes();
  await page.locator('#projectSelect').selectOption('never-opted');await edit('<h1>Still local only</h1>');await advance(30000);assert.equal(await writes(),n);assert.equal((await saved()).find(p=>p.id==='never-opted').files['index.html'],'<h1>Still local only</h1>');
  await page.locator('#projectSelect').selectOption('auto-local');
  // Local removal pauses the new slot instead of automatically deleting its cloud copy.
  await page.locator('[data-tab=files]').click();await page.locator('#tree .file[title="script.js"]').click();await page.locator('[data-tab=files]').click();await page.locator('#deleteFile').click();await page.locator('#dialogSubmit').click();await page.locator('#dialogSubmit').waitFor({state:'hidden'});await advance();
  await page.waitForFunction(async()=>((await qaCloud.saved())[0].cloudSync.paused==='review'));assert.equal(await writes(),n);assert.equal((await saved())[0].files['script.js'],undefined);assert.equal(await page.evaluate(A=>qaCloud.rows.find(r=>r.user_id===A&&r.slot===2).payload.files['script.js'],A),'console.log(1);');
  await open();await expectText('#cloudSyncStatus',/previously uploaded file/);await page.locator('#cloudSyncDisable').click();await expectText('#cloudStatus',/turned off locally/);await close();
  checks=await page.evaluate(()=>qaCloud.receiptChecks);for(const check of checks){assert(check.pointer);assert.equal(check.pending,check.revision);assert.equal(check.localValue,check.payload);}
  assert.deepEqual(errors,[]);console.log('Auto-sync UI: explicit consent, durable IndexedDB receipt, credential/binary exclusion, debounce, offline resume, ambiguous write reload recovery, account switch, CAS conflict, separate safe restore, per-project isolation, removal pause and opt-out PASS');
 }finally{await context.close();await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});

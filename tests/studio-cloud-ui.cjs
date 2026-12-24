const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const A='a1000000-0000-4000-8000-000000000010',B='b1000000-0000-4000-8000-000000000010';
const key='qc_studio_projects_v1',base={id:'local-source',name:'Local site',files:{'index.html':'<h1>Local data</h1>','.env':'NEVER_UPLOAD','key-note.txt':'rl_'+'x'.repeat(44),'research-key.txt':'tvly-'+'x'.repeat(48),'authorization.txt':'Bearer '+'x'.repeat(40),'script.js':'console.log("hi")'},buildMemory:[{role:'user',parts:[{text:'Create a page'}]},{role:'model',parts:[{text:'Created a page'}]}],pendingBuild:{task:'PRIVATE_PENDING'},versions:[],updated:1};
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:320,height:650},isMobile:true,hasTouch:true});
  await page.addInitScript(({key,base,A,B})=>{
   if(top!==window)return;
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify([base]));
   const state={account:{id:A,email:'qa-a@example.invalid',is_anonymous:false},rows:[{user_id:B,slot:1,revision:'33333333-3333-4333-8333-333333333333',name:'Other account',updated_at:new Date().toISOString(),payload:{files:{'index.html':'B data'},buildMemory:[]}}],requests:[],listeners:[],fail:false};
   window.qaCloud=state;
   state.change=user=>{state.account=user;for(const callback of state.listeners)callback(user?'SIGNED_IN':'SIGNED_OUT',user?{user}:null);};
   class Query{
    constructor(){this.kind='select';this.filters=[];}
    select(columns){this.columns=columns;return this;}
    eq(k,v){this.filters.push([k,v]);return this;}
    order(){return this;}
    insert(row){this.kind='insert';this.row=row;return this;}
    update(row){this.kind='update';this.row=row;return this;}
    delete(){this.kind='delete';return this;}
    abortSignal(){return this;}
    then(resolve,reject){
     Promise.resolve().then(()=>{
      state.requests.push({kind:this.kind,columns:this.columns,filters:this.filters,row:this.row});
      if(state.fail){state.fail=false;return {data:null,error:{code:'500'}};}
      const user=state.account;
      if(!user||user.is_anonymous)return {data:null,error:{code:'42501'}};
      const matching=state.rows.filter(r=>r.user_id===user.id&&this.filters.every(([k,v])=>r[k]===v));
      let rows=matching;
      if(this.kind==='insert'){
       if(this.row.user_id!==user.id||state.rows.some(r=>r.user_id===user.id&&r.slot===this.row.slot))return {data:null,error:{code:'23505'}};
       const row=JSON.parse(JSON.stringify(this.row));state.rows.push(row);rows=[row];
      }
      if(this.kind==='update')for(const row of matching)Object.assign(row,JSON.parse(JSON.stringify(this.row)));
      if(this.kind==='delete')state.rows=state.rows.filter(r=>!matching.includes(r));
      return {data:rows.map(r=>Object.fromEntries(this.columns.split(',').map(c=>[c,JSON.parse(JSON.stringify(r[c]))]))),error:null};
     }).then(resolve,reject);
    }
   }
   window.supabase={createClient:()=>({auth:{getUser:async()=>({data:{user:state.account},error:null}),onAuthStateChange:fn=>{state.listeners.push(fn);return {data:{subscription:{unsubscribe(){}}}};}},from:table=>{if(table!=='studio_project_backups')throw Error('Unexpected table');return new Query();}})};
  },{key,base,A,B});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin==='https://qa.invalid'&&u.pathname==='/studio.html')return route.fulfill({path:path.join(__dirname,'../studio.html'),contentType:'text/html'});
   if(u.origin==='https://qa.invalid'&&u.pathname.startsWith('/vendor/'))return route.fulfill({path:path.join(__dirname,'..',u.pathname)});
   return route.abort();
  });
  page.on('dialog',dialog=>dialog.accept());
  await page.goto('https://qa.invalid/studio.html');
  await page.locator('#cloudOpen').waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>qaCloud.requests.length),0);
  await page.locator('#cloudOpen').click();
  const status=page.locator('#cloudStatus');
  const expectStatus=async regex=>{await page.waitForFunction(r=>new RegExp(r).test(document.getElementById('cloudStatus').textContent),regex.source);};
  const saved=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  await expectStatus(/Signed in as qa-a/);
  assert(!await page.locator('#cloudList').textContent().then(t=>t.includes('Other account')));
  assert.equal(await page.evaluate(()=>qaCloud.requests[0].columns),'slot,revision,name,updated_at');
  let box=await page.locator('#cloudDialog').boundingBox();assert(box.x>=0&&box.x+box.width<=320&&box.height<=650);
  await page.locator('#cloudMemory').check();
  await page.locator('#cloudPrepare').click();await page.locator('#cloudReview').waitFor({state:'visible'});
  assert.match(await page.locator('#cloudReviewFiles').textContent(),/index.html/);
  assert.match(await page.locator('#cloudReviewExcluded').textContent(),/\.env/);
  for(const filename of ['key-note.txt','research-key.txt','authorization.txt'])assert((await page.locator('#cloudReviewExcluded').textContent()).includes(filename));
  assert.match(await page.locator('#cloudReviewMemory').textContent(),/Create a page/);
  assert.equal(await page.evaluate(()=>qaCloud.requests.length),1);
  await page.locator('#cloudSaveNew').click();await expectStatus(/Cloud backup saved/);
  const newRow=await page.evaluate(A=>qaCloud.rows.find(r=>r.user_id===A),A);
  assert.equal(newRow.slot,1);
  assert(!JSON.stringify(newRow).includes('NEVER_UPLOAD'));
  for(const filename of ['key-note.txt','research-key.txt','authorization.txt']){assert(!Object.hasOwn(newRow.payload.files,filename));assert.match(await page.locator('#cloudStatus').textContent(),/Cloud backup saved/);}
  assert(!JSON.stringify(newRow).includes('PRIVATE_PENDING'));
  assert.deepEqual(newRow.payload.buildMemory,base.buildMemory);
  assert.deepEqual((await saved())[0].files,base.files);
  const link=(await saved())[0].cloudBackup;assert.equal(link.revision,newRow.revision);
  // Successful revision replacement is conditional, preserves the slot and notes.
  await page.locator('#cloudPrepare').click();await page.locator('#cloudReview').waitFor({state:'visible'});
  await page.locator('#cloudSaveUpdate').click();await expectStatus(/Cloud backup saved/);
  const updated=await page.evaluate(A=>qaCloud.rows.find(r=>r.user_id===A),A);
  assert.equal(updated.slot,1);assert.notEqual(updated.revision,link.revision);
  assert.equal((await saved())[0].cloudBackup.revision,updated.revision);
  assert.deepEqual(updated.payload.buildMemory,base.buildMemory);
  // Simulate a newer remote write after the list and preview. CAS must fail.
  await page.locator('#cloudPrepare').click();await page.locator('#cloudReview').waitFor({state:'visible'});
  const remoteRevision='55555555-5555-4555-8555-555555555555';
  await page.evaluate(({A,remoteRevision})=>{let r=qaCloud.rows.find(r=>r.user_id===A);r.revision=remoteRevision;r.payload.files['index.html']='<h1>Remote changed</h1>';}, {A,remoteRevision});
  await page.locator('#cloudSaveUpdate').click();await expectStatus(/changed or could not be confirmed/);
  assert.deepEqual((await saved())[0].files,base.files);
  await page.locator('#cloudRefresh').click();await expectStatus(/Signed in as qa-a/);
  await page.locator('#cloudPrepare').click();await expectStatus(/Cloud conflict/);
  assert(await page.locator('#cloudSaveUpdate').isDisabled());
  await page.getByRole('button',{name:'Restore local copy'}).click();await expectStatus(/Local copy saved/);
  const copies=await saved();assert.equal(copies.length,2);assert.deepEqual(copies[0].files,base.files);
  assert.equal(copies[1].files['index.html'],'<h1>Remote changed</h1>');assert(!copies[1].github);assert(!copies[1].pendingBuild);
  assert.deepEqual(copies[1].buildMemory,base.buildMemory);
  // Account change hides existing metadata and previews.
  await page.evaluate(B=>qaCloud.change({id:B,email:'qa-b@example.invalid',is_anonymous:false}),B);
  await expectStatus(/Account changed/);assert.equal(await page.locator('#cloudList').textContent(),'');
  assert(!await page.locator('#cloudReview').isVisible());
  await page.locator('#cloudRefresh').click();await expectStatus(/Signed in as qa-b/);
  assert.match(await page.locator('#cloudList').textContent(),/Other account/);
  assert(!await page.locator('#cloudList').textContent().then(t=>t.includes('Local site')));
  assert(await page.locator('#cloudPrepare').isDisabled());
  assert(await page.locator('#cloudSaveUpdate').isDisabled());
  await page.getByRole('button',{name:'Delete cloud backup'}).click();await expectStatus(/Cloud backup deleted/);
  assert.equal((await saved()).length,2);assert(await page.evaluate(A=>qaCloud.rows.some(r=>r.user_id===A),A));
  await page.evaluate(B=>qaCloud.change({id:B,email:'anon@example.invalid',is_anonymous:true}),B);
  await page.locator('#cloudRefresh').click();await expectStatus(/Sign in to Quantum Core/);
  assert(await page.locator('#cloudPrepare').isDisabled());
  await page.evaluate(()=>qaCloud.change(null));await page.locator('#cloudRefresh').click();await expectStatus(/Sign in to Quantum Core/);
  assert(await page.locator('#cloudPrepare').isDisabled());
  await page.locator('#cloudClose').click();
  await page.evaluate(A=>{qaCloud.change({id:A,email:'qa-a@example.invalid',is_anonymous:false});qaCloud.fail=true;},A);
  await page.locator('#cloudOpen').click();await expectStatus(/Cloud request failed/);
  assert(await page.locator('#cloudPrepare').isDisabled());
  await page.locator('#cloudClose').click();
  assert.deepEqual((await saved())[0].files,base.files);
  console.log('Cloud UI: opt-in, content and notes review, private exclusions, isolated list, CAS conflict, independent local recovery, account switch, cloud-only delete, signed-out denial PASS');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});

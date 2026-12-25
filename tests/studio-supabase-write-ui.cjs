const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,390,1280]){
  const p=await b.newPage({viewport:{width,height:740},isMobile:width<500,hasTouch:width<500});p.setDefaultTimeout(12000);const requests=[],errors=[];let configured=false,connected=false,reviewNumber=0,outcome='unconfirmed',lastReview=null;const project='abcdefghijklmnopqrst';p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'write-test',name:'Write QA',files:{'index.html':'<h1>QA</h1>'}}]));});
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window._authCallbacks=[];window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic",user:{id:"qa-owner"}}}}),onAuthStateChange:fn=>window._authCallbacks.push(fn)}})};'});
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/github')return r.abort();const body=r.request().postDataJSON();requests.push(body);
   if(body.action==='integration_catalog')return r.fulfill({json:{providers:['supabase','sentry','figma','cloudflare'].map(id=>({id,configured:id==='supabase',connected:id==='supabase'}))}});
   if(body.action==='supabase_write_status')return r.fulfill({json:{configured,connected,project:connected?{ref:project}:null}});
   if(body.action==='supabase_write_draft'){assert(body.spec.table);assert.equal(body.spec.columns[0].type,'uuid');return r.fulfill({json:{draft:true,sql:'CREATE TABLE public.'+body.spec.table+' …; <img src=x onerror=alert(1)>'}});}
   if(body.action==='supabase_write_review'){
    assert.equal(connected,true);reviewNumber++;const op=String(reviewNumber).padStart(32,'0');lastReview={project:{ref:project,label:'Disposable QA'},table:'public.'+body.spec.table,operationId:op,sql:'DO … CREATE TABLE public.'+body.spec.table+' …;',plan:'opaque-review-'+reviewNumber,expiresAt:Date.now()+120000,confirmation:'CREATE '+body.spec.table};return r.fulfill({json:lastReview});
   }
   if(body.action==='supabase_write_verify'){assert.deepEqual(body,{action:'supabase_write_verify',plan:lastReview.plan});return r.fulfill({json:{operationId:lastReview.operationId,project,table:lastReview.table,status:'verified'}});}
   if(body.action==='supabase_write_execute'){assert.deepEqual(body,{action:'supabase_write_execute',plan:lastReview.plan,confirmation:lastReview.confirmation});return r.fulfill({status:outcome==='verified'?200:502,json:{operationId:lastReview.operationId,project,table:lastReview.table,status:outcome}});}
   if(body.action==='supabase_write_disconnect'){connected=false;return r.fulfill({json:{connected:false}});}
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');await p.locator('#integrationsOpen').click();await p.locator('#integrationStatus').getByText(/Connected for this browser session/).waitFor();
  assert(await p.locator('#integrationReadPanel').isVisible());assert(await p.locator('#sbWritePanel').isVisible());await p.locator('#sbWritePanel summary').click();await p.locator('#sbWriteRefresh').click();await p.locator('#sbWriteStatus').getByText(/SQL draft only/).waitFor();assert(!await p.locator('#sbWriteReview').isVisible());
  await p.locator('#sbWriteTable').fill('qa_items');await p.locator('#sbWriteDraft').click();await p.locator('#sbWritePreview').getByText(/CREATE TABLE/).waitFor();assert.equal(await p.locator('#sbWritePreview img').count(),0);assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,0);
  await p.locator('#sbWriteAdd').click();assert.equal(await p.locator('#sbWriteColumns .sb-write-row').count(),2);const column=p.locator('#sbWriteColumns .sb-write-row').nth(1);await column.locator('[data-field="name"]').fill('description');await column.locator('[data-field="type"]').selectOption('text');assert(!await p.locator('#sbWritePreview').isVisible());
  configured=true;connected=true;await p.locator('#sbWriteRefresh').click();await p.locator('#sbWriteReview').waitFor({state:'visible'});assert(await p.locator('#sbWriteDisconnect').isVisible());
  await p.locator('#sbWriteReview').click();await p.locator('#sbWriteConfirmPanel').waitFor({state:'visible'});assert.match(await p.locator('#sbWriteTarget').innerText(),new RegExp(project));assert(await p.locator('#sbWriteExecute').isDisabled());await p.locator('#sbWriteConfirmation').fill('wrong');assert(await p.locator('#sbWriteExecute').isDisabled());await p.locator('#sbWriteConfirmation').fill('CREATE qa_items');assert(!await p.locator('#sbWriteExecute').isDisabled());assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,0);
  await p.locator('#sbWriteTable').fill('qa_edited');assert(!await p.locator('#sbWriteConfirmPanel').isVisible());await p.locator('#sbWriteReview').click();await p.locator('#sbWriteConfirmPanel').waitFor({state:'visible'});await p.locator('#sbWriteConfirmation').fill('CREATE qa_edited');await p.locator('#sbWriteExecute').click();await p.locator('#sbWriteReceipt').getByText(/could not be confirmed/).waitFor();assert(!await p.locator('#sbWriteConfirmPanel').isVisible());assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,1);await p.waitForTimeout(150);assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,1);
  await p.click('#sbWriteVerify');await p.locator('#sbWriteReceipt').getByText(/Creation verified/).waitFor();
  assert.equal(requests.filter(x=>x.action==='supabase_write_verify').length,1);assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,1);
  assert(await p.locator('#sbWriteVerify').isHidden());
  // No auto-retry: explicitly review a different target and confirm it.
  outcome='verified';await p.locator('#sbWriteTable').fill('qa_second');await p.locator('#sbWriteReview').click();await p.locator('#sbWriteConfirmPanel').waitFor({state:'visible'});await p.locator('#sbWriteConfirmation').fill('CREATE qa_second');await p.locator('#sbWriteExecute').click();await p.locator('#sbWriteReceipt').getByText(/Creation verified/).waitFor();assert.match(await p.locator('#sbWriteReceipt').innerText(),/public.qa_second/);assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,2);
  assert(await p.locator('#integrationDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await p.locator('[data-provider="figma"]').click();assert(!await p.locator('#sbWritePanel').isVisible());await p.locator('[data-provider="supabase"]').click();await p.locator('#sbWritePanel summary').click();assert.equal(await p.locator('#sbWriteTable').inputValue(),'');assert(!await p.locator('#sbWriteReceipt').isVisible());
  await p.locator('#sbWriteRefresh').click();await p.locator('#sbWriteReview').waitFor({state:'visible'});await p.locator('#sbWriteTable').fill('qa_private');await p.locator('#sbWriteReview').click();await p.locator('#sbWriteConfirmPanel').waitFor({state:'visible'});
  await p.fill('#sbWriteConfirmation','CREATE qa_private');
  await p.locator('#sbWriteTable').evaluate(el=>el.value='changed_without_event');
  await p.click('#sbWriteExecute');await p.locator('#sbWriteStatus').getByText(/no longer matches/).waitFor();
  assert.equal(requests.filter(x=>x.action==='supabase_write_execute').length,2);
  await p.fill('#sbWriteTable','qa_private');await p.click('#sbWriteReview');await p.locator('#sbWriteConfirmPanel').waitFor({state:'visible'});
  await p.evaluate(()=>window._authCallbacks.forEach(fn=>fn('SIGNED_OUT',null)));assert(!await p.locator('#integrationDialog').isVisible());assert.equal(await p.locator('#sbWriteTable').inputValue(),'');assert(!await p.locator('#sbWriteConfirmPanel').isVisible());
  const files=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);assert.deepEqual(files,{'index.html':'<h1>QA</h1>'});assert.equal(errors.length,0,errors.join('\n'));assert(!requests.some(x=>x.action.startsWith('integration_write')));console.log(width,'safe Write draft, separate grant, typed confirmation, edit invalidation, no blind retry, receipt and signout PASS');await p.close();
 }
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});

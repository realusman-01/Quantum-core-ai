const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,390,1280]){
 const p=await b.newPage({viewport:{width,height:740},isMobile:width<500,hasTouch:width<500});p.setDefaultTimeout(10000);const initial={'index.html':'<h1>Integrations QA</h1>'},requests=[],ids=['supabase','sentry','figma','cloudflare'];let connected=true,sentryPaused=false,sentryConfigured=false;let pageErrors=[];p.on('pageerror',e=>pageErrors.push(e.message));
 await p.addInitScript(initial=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'test',name:'Integrations QA',files:initial}]));},initial);
 await p.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window._authCallbacks=[];window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic",user:{id:"qa-owner"}}}}),onAuthStateChange:fn=>window._authCallbacks.push(fn)}})};'});
  if(u.origin!=='https://qa.invalid')return r.abort();
  if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
  if(!['/api/github','/api/chat'].includes(u.pathname))return r.abort();
  const body=r.request().postDataJSON();requests.push(body);
  if(u.pathname==='/api/chat'){assert.equal(body.studioReadOnly,true);assert.match(body.studioTask,/Studio integration context: review only/);return r.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'chunk',text:JSON.stringify({summary:'Reviewed metadata safely.',operations:[]})})+'\n\ndata: {"type":"done"}\n\n'});}
  if(body.action==='integration_catalog')return r.fulfill({json:{providers:ids.map(id=>({id,configured:id!=='sentry'||sentryConfigured,connected:connected&&id==='figma',authorizationPaused:id==='sentry'&&sentryPaused,...(id==='figma'?{locatorLabel:'File URL',locatorRequired:true}:{})}))}});
  if(body.action==='integration_list'){assert.equal(body.provider,'figma');assert.equal(body.locator,'QAFileKey');return r.fulfill({json:{resources:[{ref:'opaque-file',label:'Chosen file'}]}});}
  if(body.action==='integration_inspect'){assert.equal(body.ref,'opaque-file');return r.fulfill({json:{title:'Design overview',lines:['Frame 320 x 740','<img src=x onerror=alert(1)>']}});}
  if(body.action==='integration_disconnect'){connected=false;return r.fulfill({json:{connected:false}});}
  return r.abort();
 });
 await p.goto('https://qa.invalid/studio.html');await p.locator('#integrationsOpen').click();await p.locator('#integrationStatus').getByText(/owner must register|approve the specific/).waitFor();
 assert.equal(await p.locator('#integrationProviders button').count(),4);
 await p.locator('[data-provider="sentry"]').click();assert.match(await p.locator('#integrationStatus').textContent(),/owner must register/);assert(!await p.locator('#integrationConnect').isVisible());
 sentryConfigured=true;sentryPaused=true;await p.locator('#integrationRefresh').click();
 await p.locator('#integrationStatus').getByText(/temporarily unavailable/).waitFor();assert.equal(await p.locator('[data-provider="sentry"] small').textContent(),'Temporarily unavailable');assert(!await p.locator('#integrationConnect').isVisible());
 await p.evaluate(()=>document.getElementById('integrationConnect').click());assert(!requests.some(x=>x.action==='integration_authorize'));
 assert.equal(await p.locator('[data-provider="supabase"] small').textContent(),'Ready to connect');
 sentryPaused=false;await p.locator('#integrationRefresh').click();await p.locator('#integrationConnect').waitFor({state:'visible'});assert.equal(await p.locator('[data-provider="sentry"] small').textContent(),'Ready to connect');
 await p.locator('[data-provider="figma"]').click();assert.equal(await p.locator('#integrationReadPanel').isVisible(),true);
 await p.locator('#integrationList').click();assert.match(await p.locator('#integrationStatus').textContent(),/chosen file link/);assert(!requests.some(x=>x.action==='integration_list'));
 await p.locator('#integrationLocator').fill('QAFileKey');await p.locator('#integrationList').click();await p.locator('#integrationResource option[value="opaque-file"]').waitFor({state:'attached'});
 await p.locator('#integrationInspect').click();await p.locator('#integrationResult').getByText(/Design overview/).waitFor();assert.equal(await p.locator('#integrationResult img').count(),0);assert(!requests.some(x=>x.studioAgent));
 assert(await p.locator('#integrationDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
 await p.locator('#integrationDraft').click();await p.locator('#prompt').waitFor({state:'visible'});assert.match(await p.locator('#prompt').inputValue(),/Design overview/);assert.equal(await p.locator('#modeAsk').getAttribute('aria-pressed'),'true');assert(!requests.some(x=>x.studioAgent));
 await p.locator('#ask').click();await p.locator('#log').getByText('Reviewed metadata safely.').waitFor();assert.equal(requests.filter(x=>x.studioAgent).length,1);
 await p.evaluate(()=>window._authCallbacks.forEach(fn=>fn('SIGNED_OUT',null)));assert(!((await p.locator('#log').innerText()).includes('Design overview')));
 if(width<500)await p.locator('[data-tab="files"]').click();await p.locator('#integrationsOpen').click();await p.locator('[data-provider="figma"]').click();await p.locator('#integrationDisconnect').click();await p.locator('#integrationConnect').waitFor({state:'visible'});assert(!await p.locator('#integrationResult').isVisible());
 const files=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);assert.deepEqual(files,initial);assert.equal(pageErrors.length,0,pageErrors.join('\n'));await p.close();console.log(width,'setup state, explicit resource read, text-only metadata, Ask opt-in, account change and local files PASS');
 }
 }finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:740}});p.setDefaultTimeout(10000);
  const snapshot={repo:'example/demo',branch:'main',baseBranch:'main',head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'a'.repeat(64),manifest:[]},initial={'index.html':'<h1>Vercel QA</h1>'};
  await p.addInitScript(({snapshot,initial})=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'test',name:'Vercel QA',files:initial,github:{snapshot,autoCommit:false,omitted:0,pending:null}}]));},{snapshot,initial});
  const requests=[];let connected=true;
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/github')return r.abort();
   const body=r.request().postDataJSON();requests.push(body);
   if(body.action==='vercel_connection')return r.fulfill({json:{configured:true,connected}});
   if(body.action==='vercel_projects')return r.fulfill({json:{projects:[{ref:'opaque-project',name:'Example',repo:'example/demo'}]}});
   if(body.action==='vercel_deployments'){assert.equal(body.ref,'opaque-project');assert.equal(body.snapshot.head,snapshot.head);return r.fulfill({json:{project:'Example',linkedRepo:'example/demo',exactCommit:snapshot.head,deployments:[{name:'Example',state:'READY',target:'production',commit:snapshot.head,logRef:'opaque-log'}]}});}
   if(body.action==='vercel_logs'){assert.equal(body.ref,'opaque-log');return r.fulfill({json:{lines:['Build completed','<img src=x>'],note:'Redacted build logs only'}});}
   if(body.action==='vercel_disconnect'){connected=false;return r.fulfill({json:{connected:false}});}
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');await p.locator('#vercelOpen').click();await p.locator('#vercelRefresh').click();
  await p.locator('#vercelProjects option[value="opaque-project"]').waitFor({state:'attached'});
  await p.selectOption('#vercelProjects','opaque-project');await p.locator('#vercelCheck').click();
  await p.getByText(/Example · production · READY/).waitFor();
  assert.match(await p.locator('#vercelStatus').textContent(),/exact GitHub commit/);
  assert.equal(requests.filter(x=>x.action==='vercel_logs').length,0);
  await p.getByRole('button',{name:'Show recent build logs'}).click();
  await p.locator('#vercelLogView').getByText(/Build completed/).waitFor();
  assert.equal(await p.locator('#vercelLogView img').count(),0);
  assert(await p.locator('#vercelDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await p.locator('#vercelDisconnect').click();await p.locator('#vercelConnect').waitFor({state:'visible'});assert(await p.locator('#vercelConnect').isEnabled());assert(!await p.locator('#vercelLogView').isVisible());
  const files=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);assert.deepEqual(files,initial);
  assert(requests.every(r=>r.action.startsWith('vercel_')));
  await p.close();console.log(width,'authorized projects, exact deployment, explicit text-only log view, disconnect and local files PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

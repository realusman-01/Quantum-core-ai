const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:740}});p.setDefaultTimeout(10000);
  const initial={'index.html':'<h1>Original live project</h1>'},s={repo:'example/demo',branch:'qc-studio/'+'1'.repeat(32),baseBranch:'main',head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'f'.repeat(64),manifest:[{path:'index.html',size:31,sha:'3'.repeat(40),mode:'100644'}]};
  p.on('pageerror',e=>console.error(e.message));
  await p.addInitScript(({initial,s})=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'test',name:'QA',files:initial,github:{snapshot:s,omitted:0,autoCommit:false,pending:null}}]));},{initial,s});
  let mode='valid',requests=[];
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/github')return r.abort();
   const body=r.request().postDataJSON();requests.push(body.action);
   if(body.action==='status')return r.fulfill({json:{configured:true,connected:true,login:'QA'}});
   if(body.action==='repositories')return r.fulfill({json:{repositories:[]}});
   if(body.action==='overview'){
    assert.deepEqual(body.snapshot,s);
    const late=mode==='late';if(late)await new Promise(resolve=>setTimeout(resolve,800));
    try{return await r.fulfill({json:{repo:s.repo,branch:s.branch,baseBranch:s.baseBranch,linkedHead:s.head,remoteHead:mode==='moved'?'8'.repeat(40):s.head,current:mode!=='moved',branches:[{name:'feature/mobile',head:'2'.repeat(40),protected:false},{name:'../unsafe',head:s.head}],commits:[{sha:s.head,message:'<img src=evil> safe text',url:'https://evil.invalid'}],pullRequests:mode==='moved'?[]:[{number:5,title:'Review',state:'open',url:'https://evil.invalid'}],unavailable:mode==='moved'?['pullRequests']:[]}});}catch{return;}
   }
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');await p.locator('#githubOpen').click();
  await p.locator('#githubOverviewRefresh').click();await p.locator('#githubOverviewResults').waitFor({state:'visible'});
  assert.match(await p.locator('#githubOverviewStatus').textContent(),/matches your recorded/);
  assert.equal(await p.locator('#githubOverviewCommits img').count(),0);
  assert.equal(await p.locator('#githubOverviewCommits a').getAttribute('href'),'https://github.com/example/demo/commit/'+s.head);
  assert.equal(await p.locator('#githubOverviewPulls a').getAttribute('href'),'https://github.com/example/demo/pull/5');
  assert.equal(await p.locator('#githubOverviewBranches option[value="../unsafe"]').count(),0);
  assert(await p.locator('#githubDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await p.selectOption('#githubOverviewBranches','feature/mobile');await p.locator('#githubOverviewImport').click();
  assert.equal(await p.locator('#githubRepo').inputValue(),'example/demo');assert.equal(await p.locator('#githubBranch').inputValue(),'feature/mobile');assert(!requests.includes('import'));
  mode='moved';await p.locator('#githubOverviewRefresh').click();await p.locator('#githubOverviewResults').waitFor({state:'visible'});
  assert.match(await p.locator('#githubOverviewStatus').textContent(),/Remote branch moved/);
  assert.match(await p.locator('#githubOverviewPulls').textContent(),/unavailable/);
  mode='late';await p.locator('#githubOverviewRefresh').click();await p.locator('#githubClose').click();await p.locator('#githubOpen').click();
  await p.waitForTimeout(950);assert.equal(await p.locator('#githubOverviewResults').isVisible(),false);
  const files=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
  assert.deepEqual(files,initial);assert(requests.every(a=>['status','repositories','overview'].includes(a)));
  await p.close();console.log(width,'repository overview, exact safe links, read only, branch import preparation, drift, permissions, stale close and local preservation PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

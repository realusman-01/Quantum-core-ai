const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
const hash=t=>crypto.createHash('sha1').update('blob '+Buffer.byteLength(t)+'\0').update(t).digest('hex');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:740}});p.setDefaultTimeout(15000);
  const old='<h1>Original</h1>',current='<h1>Ready to publish</h1>',initial={'index.html':current},snapshot={repo:'example/demo',branch:'main',baseBranch:'main',head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'a'.repeat(64),manifest:[{path:'index.html',size:old.length,sha:hash(old),mode:'100644'}]};
  const next={...snapshot,head:'3'.repeat(40),tree:'4'.repeat(40),signature:'b'.repeat(64),manifest:[{path:'index.html',size:current.length,sha:hash(current),mode:'100644'}]};
  await p.addInitScript(({initial,snapshot})=>{if(top===window&&!localStorage.getItem('qc_studio_projects_v1'))localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'test',name:'Publish QA',files:initial,github:{snapshot,autoCommit:false,omitted:0,pending:null}}]));},{initial,snapshot});
  const requests=[];let mode='protected';
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/github')return r.abort();
   const body=r.request().postDataJSON();requests.push(body);
   if(body.action==='status')return r.fulfill({json:{configured:true,connected:true,login:'QA'}});
   if(body.action==='repositories')return r.fulfill({json:{repositories:[]}});
   if(body.action==='publish_plan')return r.fulfill({json:{repo:snapshot.repo,sourceBranch:'main',sourceHead:snapshot.head,mainHead:snapshot.head,mainTree:snapshot.tree,paths:[{type:'update',path:'index.html'}],signature:'c'.repeat(64)}});
   if(body.action==='publish'){
    const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0]);
    assert.equal(saved.github.pending.kind,'publish');assert.equal(saved.github.pending.operationId,body.operationId);
    assert.equal(body.changes[0].content,current);
    return mode==='protected'?r.fulfill({status:403,json:{error:'Branch protection requires review'}}):r.fulfill({json:{snapshot:next,commitUrl:'https://github.com/example/demo/commit/'+next.head,compareUrl:null,published:true}});
   }
   if(body.action==='vercel_report'){assert.equal(body.snapshot.head,next.head);return r.fulfill({json:{head:next.head,reports:[{name:'Vercel project',state:'READY',source:'GitHub commit status'}],unavailable:[]}});}
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');await p.locator('#githubOpen').click();await p.locator('#githubPublishReview').click();await p.locator('#githubPublish').waitFor({state:'visible'});
  assert.equal(requests.filter(x=>x.action==='publish').length,0);assert.match(await p.locator('#githubPublishNotice').textContent(),/main.*may run/s);
  const publishButton=p.locator('#githubPublish');await publishButton.click();
  await p.locator('#githubResume').waitFor({state:'visible'});
  assert.match(await p.locator('#githubStatus').textContent(),/not confirmed/);
  const failed=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0]);
  assert.deepEqual(failed.files,initial);assert.equal(failed.github.pending.kind,'publish');
  mode='success';await p.locator('#githubResume').click();
  await p.waitForFunction(()=>document.querySelector('#githubDeploymentReport').textContent.includes('READY'));
  const done=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0]);
  assert.deepEqual(done.files,initial);assert.equal(done.github.snapshot.head,next.head);assert.equal(done.github.snapshot.branch,'main');assert.equal(done.github.pending,null);
  const publishes=requests.filter(x=>x.action==='publish');assert.equal(publishes.length,2);assert.equal(publishes[0].operationId,publishes[1].operationId);
  assert.equal(requests.filter(x=>x.action==='commit').length,0);
  await p.close();console.log(width,'explicit publication review, pending before write, same operation recovery, verified main and Vercel status PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});

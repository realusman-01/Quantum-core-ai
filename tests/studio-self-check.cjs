const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const mode of ['repair','broken','runtime','runtime-handler','runtime-rejection','runtime-stale']){
   const p=await browser.newPage({viewport:{width:390,height:800}});
   p.setDefaultTimeout(20000);
   let syncs=0;
   const key='qc_studio_projects_v1',requests=[];
   const initial={'index.html':'<h1>Original</h1>','widget.tsx':'const view = <div/>;'};
   const manifest=Object.entries(initial).map(([path,value])=>({path,size:value.length,mode:'100644',
     sha:require('node:crypto').createHash('sha1').update('blob '+value.length+'\0'+value).digest('hex')}));
   const runtime=mode.startsWith('runtime');
   const github=runtime?{autoCommit:true,omitted:0,snapshot:{repo:'example/demo',branch:'main',baseBranch:'main',
     head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'a'.repeat(64),manifest}}:undefined;
   await p.addInitScript(({key,initial,github})=>{
    if(top===window)localStorage.setItem(key,JSON.stringify([{name:'Test',id:'one',files:initial,github}]));
   },{key,initial,github});
   await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.href.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
    if(u.origin!=='https://qa.invalid')return r.abort();
    if(['/studio.html','/vendor/studio-parser.js','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.pathname.includes('github'))syncs++;
    if(u.pathname!=='/api/chat')return r.abort();
    const body=r.request().postDataJSON();
    requests.push(JSON.parse(body.contents[0].parts[0].text));
    const op=runtime
      ?{type:'write',path:'index.html',content:mode==='runtime-stale'?'<h1>Updated by agent</h1>':mode==='runtime-handler'?'<script>window.onerror=()=>true;throw Error("synthetic failure")</script>':mode==='runtime-rejection'?'<script>window.onunhandledrejection=e=>e.preventDefault();Promise.reject(Error("synthetic failure"))</script>':'<script>throw Error("synthetic failure")</script>'}
      :{type:'write',path:'widget.tsx',content:requests.length===1?'const x: = 1':mode==='broken'?'const y: = 2':'const x: number = 1'};
    const patch={summary:'Updated',operations:[op]};
    return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
   });
   await p.goto('https://qa.invalid/studio.html');
   await p.locator('[data-tab=ai]').click();

   await p.locator('#prompt').fill('Update widget.tsx and index.html');
   await p.locator('#ask').click();
   if(mode==='runtime-stale'){
     await p.locator('[data-stage="preview_check"]').waitFor({state:'attached'});
     await p.evaluate(()=>{const code=document.querySelector('#code');code.value='<h1>Manual edit</h1>';code.dispatchEvent(new Event('input'));});
   }
   const card=p.locator('.agent-activity');
   await p.locator('.agent-activity[data-state='+(mode==='broken'?'failed':'success')+']').waitFor({state:'attached'});
   assert.equal(syncs,0);
   assert.equal(requests.length,runtime?1:2);
   if(runtime){
     if(mode!=='runtime-stale')assert.match(await card.textContent(),/Preview reported errors/);
     assert.match(await card.textContent(),/Auto-commit paused/);
   }else{
     assert.equal(requests[1].syntaxRepair.operation.path,'widget.tsx');
     assert.equal(requests[1].syntaxRepair.location.line,1);
   }
   const files=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,key);
   if(mode==='runtime-stale'){
     assert.equal((await files())['index.html'],'<h1>Manual edit</h1>');
     await p.close();console.log(mode,'PASS');continue;
   }
   if(mode!=='broken'){
     assert.notDeepEqual(await files(),initial);
     await p.getByText('Undo all changes',{exact:true}).click();
   }
   assert.deepEqual(await files(),initial);
   await p.close();
   console.log(mode,'PASS');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

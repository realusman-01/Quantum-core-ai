const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const mode of ['success','sensitive','loop','search','quota','readQuota','decline','repair','invalid']){
   const p=await browser.newPage({viewport:{width:390,height:800}});
   p.setDefaultTimeout(20000);
   const success=['success','search','repair'].includes(mode);
   let syncs=0,review='';
   const key='qc_studio_projects_v1',requests=[];
   const initial={'main.txt':'a'.repeat(79500),'extra.txt':'b'.repeat(9994)+'Widget','.env':'PRIVATE_MARKER'};
   const manifest=Object.entries(initial).map(([path,value])=>({path,size:value.length,mode:'100644',
     sha:require('node:crypto').createHash('sha1').update('blob '+value.length+'\0'+value).digest('hex')}));
   const github=/quota/i.test(mode)?{autoCommit:true,omitted:0,snapshot:{repo:'example/demo',branch:'main',baseBranch:'main',
     head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'a'.repeat(64),manifest}}:undefined;
   await p.addInitScript(({key,initial,github})=>{
    if(top===window)localStorage.setItem(key,JSON.stringify([{name:'Test',id:'one',files:initial,github}]));
   },{key,initial,github});
   await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!=='https://qa.invalid')return r.abort();
    if(['/studio.html','/vendor/studio-parser.js','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.pathname.includes('github'))syncs++;
    if(u.pathname!=='/api/chat')return r.abort();
    const body=r.request().postDataJSON();
    requests.push(JSON.parse(body.contents[0].parts[0].text));
    if((requests.length===3&&mode==='quota')||(requests.length===2&&mode==='readQuota'))return r.fulfill({status:429,body:'blocked'});
    let patch=requests.length===1||mode==='loop'?{summary:'Read',operations:[],readPaths:[mode==='sensitive'?'.env':'extra.txt']}:{summary:'Updated',operations:[{type:'write',path:'extra.txt',content:'done'}]};
    if(mode==='search'&&requests.length===1)patch={summary:'Find',operations:[],searchCode:'Widget'};
    if(['quota','repair','invalid'].includes(mode)&&requests.length>=2)
      patch={summary:'Check',operations:[{type:'write',path:'new.js',content:requests.length===2?'const =':mode==='invalid'?'let =':'const ok=1;'}]};
    return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
   });
   await p.goto('https://qa.invalid/studio.html');
   await p.locator('[data-tab=ai]').click();
   await p.locator('#prompt').fill('Update main.txt and its related files');
   if(mode==='decline'){
    await p.locator('#reviewBuild').check();
    p.once('dialog',async d=>{review=d.message();await d.dismiss()});
   }
   await p.locator('#ask').click();
   await p.locator('.agent-activity[data-state='+(success?'success':'failed')+']').waitFor({state:'attached'});
   assert.equal(requests.length,mode==='sensitive'?1:['quota','repair','invalid'].includes(mode)?3:2);
   assert(!JSON.stringify(requests).includes('PRIVATE_MARKER'));
   if(requests.length>=2)assert(requests[1].files.some(f=>f.path==='extra.txt'));
   const files=await p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,key);
   assert.equal(files['extra.txt'],['success','search'].includes(mode)?'done':'b'.repeat(9994)+'Widget');
   assert.equal(files['new.js'],mode==='repair'?'const ok=1;':undefined);
   if(!success)assert.deepEqual(files,initial);
   assert.equal(syncs,0);
   if(mode==='decline'){assert.match(review,/update · extra.txt/);assert(review.includes("\n"));assert(!review.includes("\\n"));}
   if(mode==='quota'||mode==='readQuota'){
    assert.match(await p.locator('.agent-activity').innerText(),/quota or rate limit/);
    assert.equal(await p.locator('.agent-activity[data-state=success]').count(),0);
   }
   await p.close();console.log(mode,'PASS');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,700));process.exitCode=1});

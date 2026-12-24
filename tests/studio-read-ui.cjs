const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
  for(const mode of ['success','sensitive','loop']){
   const p=await browser.newPage({viewport:{width:390,height:800}});
   p.setDefaultTimeout(20000);
   const key='qc_studio_projects_v1',requests=[];
   await p.addInitScript(key=>{
    if(top===window)localStorage.setItem(key,JSON.stringify([{name:'Test',id:'one',files:{'main.txt':'a'.repeat(79500),'extra.txt':'b'.repeat(10000),'.env':'PRIVATE_MARKER'}}]));
   },key);
   await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!=='https://qa.invalid')return r.abort();
    if(['/studio.html','/vendor/studio-parser.js','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.pathname!=='/api/chat')return r.abort();
    const body=r.request().postDataJSON();
    requests.push(JSON.parse(body.contents[0].parts[0].text));
    const patch=requests.length===1||mode==='loop'?{summary:'Read',operations:[],readPaths:[mode==='sensitive'?'.env':'extra.txt']}:{summary:'Updated',operations:[{type:'write',path:'extra.txt',content:'done'}]};
    return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')});
   });
   await p.goto('https://qa.invalid/studio.html');
   await p.locator('[data-tab=ai]').click();
   await p.locator('#prompt').fill('Update main.txt and its related files');
   await p.locator('#ask').click();
   await p.locator('.agent-activity[data-state='+(mode==='success'?'success':'failed')+']').waitFor({state:'attached'});
   assert.equal(requests.length,mode==='sensitive'?1:2);
   assert(!JSON.stringify(requests).includes('PRIVATE_MARKER'));
   if(requests.length===2)assert(requests[1].files.some(f=>f.path==='extra.txt'));
   const files=await p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,key);
   assert.equal(files['extra.txt'],mode==='success'?'done':'b'.repeat(10000));
   await p.close();console.log(mode,'PASS');
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,480));process.exitCode=1});

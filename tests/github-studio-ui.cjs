const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const studio=fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8'),vendor=fs.readFileSync(path.join(__dirname,'../vendor/jszip.min.js'),'utf8');
const jsmod={exports:{}};new Function('module','exports','require',vendor)(jsmod,jsmod.exports,require);const JSZip=jsmod.exports;
const baseText='<!doctype html><h1>Repository original</h1>',editText='<!doctype html><h1>Locally edited</h1>',agentText='<!doctype html><h1>Agent edited</h1>',hash=t=>crypto.createHash('sha1').update('blob '+Buffer.byteLength(t)+'\0').update(t).digest('hex');
const snapshot={repo:'example/demo',branch:'main',baseBranch:'main',head:'1'.repeat(40),tree:'2'.repeat(40),writable:true,signature:'a'.repeat(64),manifest:[{path:'index.html',sha:hash(baseText),mode:'100644',size:Buffer.byteLength(baseText)}]};
(async()=>{
 const zip=new JSZip();zip.file('example-demo-123/index.html',baseText);zip.file('example-demo-123/.env','DO_NOT_IMPORT');zip.file('example-demo-123/logo.png',Uint8Array.from([0xff,0xdb]));
 const archiveBase64=await zip.generateAsync({type:'base64'});
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const width of [320,390,430]){
 const p=await b.newPage({viewport:{width,height:820},isMobile:true,hasTouch:true});p.setDefaultTimeout(7000);
 let calls=0,operations=[],badArchive=true,failCommit=true,errors=[],pauseAgent=false,vendorRequests=0,connected=true,repoRequests=0,failStatus=false,failList=false;
 p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async route=>{
   const u=route.request().url();
   if(u==='https://qa.invalid/vendor/studio-intent.js')return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(__dirname,'../vendor/studio-intent.js'),'utf8')});
   if(u==='https://qa.invalid/studio.html')return route.fulfill({contentType:'text/html',body:studio});
   if(u.includes('supabase-js'))return route.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"synthetic"}}})}})};'});
   // At 390px simulate the first ZIP script failing before Monaco starts.
   // The lazy retry must use the AMD loader, not an anonymous global script.
   if(u==='https://qa.invalid/vendor/jszip.min.js'){vendorRequests++;if(width===390&&vendorRequests===1)return route.abort();return route.fulfill({contentType:'text/javascript',body:vendor});}
   if(width===390&&u.includes('monaco-editor')&&u.includes('/loader.min.js'))return route.fulfill({contentType:'text/javascript',body:`window.define=function(deps,factory){window.__zipAMD=factory()};window.define.amd=true;window.require=function(deps,resolve,reject){if(deps[0]==='vs/editor/editor.main')return reject(new Error('Mock editor fallback'));const s=document.createElement('script');s.src=deps[0];s.onload=()=>resolve(window.__zipAMD);s.onerror=reject;document.head.appendChild(s)};window.require.config=()=>{};`});
   if(u==='https://qa.invalid/api/github'){
     const body=route.request().postDataJSON();assert.equal(route.request().headers().authorization,'Bearer synthetic');
     if(body.action==='status')return route.fulfill({status:failStatus?503:200,contentType:'application/json',body:JSON.stringify(failStatus?{error:'Status unavailable'}:{configured:true,connected,login:'QA',installUrl:'https://github.com/apps/test/installations/new'})});
     if(body.action==='repositories'){repoRequests++;return route.fulfill({status:failList?503:200,contentType:'application/json',body:JSON.stringify(failList?{error:'List unavailable'}:{repositories:[{repo:'example/demo',private:true,branch:'main'},{repo:'example/public',private:false,branch:'develop'}]})});}
     if(body.action==='disconnect'){connected=false;return route.fulfill({contentType:'application/json',body:'{"disconnected":true}'});}
     if(body.action==='import'){calls++;return route.fulfill({contentType:'application/json',body:JSON.stringify({snapshot:badArchive?{...snapshot,manifest:[{...snapshot.manifest[0],sha:'f'.repeat(40)}]}:snapshot,archiveBase64,omitted:2})});}
     if(body.action==='commit'){operations.push(body);if(failCommit)return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'Mock network response lost'})});
       const txt=body.changes[0].content,branch='qc-studio/'+body.operationId;
       const result={snapshot:{...snapshot,branch,head:(operations.length===2?'3':'4').repeat(40),tree:'5'.repeat(40),manifest:[{...snapshot.manifest[0],sha:hash(txt),size:Buffer.byteLength(txt)}]},commitUrl:'https://github.com/example/demo/commit/'+'3'.repeat(40),compareUrl:'https://github.com/example/demo/compare/main...'+branch};
       return route.fulfill({contentType:'application/json',body:JSON.stringify(result)});
     }
   }
   if(u==='https://qa.invalid/api/chat'&&pauseAgent){await new Promise(r=>setTimeout(r,1800));try{return await route.abort();}catch{return;}}
   if(u==='https://qa.invalid/api/chat')return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'chunk',text:JSON.stringify({summary:'Agent change',operations:[{type:'write',path:'index.html',content:agentText}]})})+'\n\ndata: {"type":"done"}\n\n'});
   return route.abort();
 });
 const openFiles=async()=>{if(!await p.locator('#side').evaluate(el=>el.classList.contains('open')))await p.locator('[data-tab=files]').click();};
 await p.goto('https://qa.invalid/studio.html');if(width===390)await p.waitForFunction(()=>typeof window.define==='function'&&window.define.amd);await openFiles();
 const initial=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')).length);
 await p.locator('#githubOpen').click();await p.locator('#githubRepoList').waitFor({state:'visible'});assert.equal(repoRequests,1);assert(!/Gemini|DeepSeek|OpenRouter|Routeway/.test(await p.locator('#githubDialog').innerText()));
 await p.locator('#githubRepoList').selectOption('example/demo');assert.equal(await p.locator('#githubRepo').inputValue(),'example/demo');assert.equal(await p.locator('#githubBranch').inputValue(),'main');
 await p.locator('#githubList').click();await p.waitForFunction(()=>!document.querySelector('#githubList').disabled);assert.equal(repoRequests,2);assert.equal(await p.locator('#githubRepoList').inputValue(),'example/demo');
 failList=true;await p.locator('#githubList').click();await p.getByText(/Could not load repositories/).waitFor();assert.equal(await p.locator('#githubRepoListLabel').isVisible(),false);assert.equal(await p.locator('#githubRepoList option').count(),1);
 failList=false;await p.locator('#githubList').click();await p.locator('#githubRepoList').waitFor({state:'visible'});await p.locator('#githubRepoList').selectOption('example/demo');
 await p.locator('#githubClose').click();failStatus=true;await p.locator('#githubOpen').click();await p.getByText('Status unavailable',{exact:true}).waitFor();assert.equal(await p.locator('#githubRepoListLabel').isVisible(),false);assert.equal(await p.locator('#githubRepoList option').count(),1);assert.equal(await p.locator('#githubDisconnect').isVisible(),false);
 await p.locator('#githubClose').click();failStatus=false;await p.locator('#githubOpen').click();await p.locator('#githubRepoList').waitFor({state:'visible'});await p.locator('#githubRepoList').selectOption('example/demo');await p.locator('#githubDisconnect').click();await p.getByText(/Connect GitHub and choose allowed repositories/).waitFor();assert.equal(await p.locator('#githubRepoListLabel').isVisible(),false);assert.equal(await p.locator('#githubRepoList option').count(),1);assert.equal(await p.locator('#githubRepo').inputValue(),'');
 connected=true;await p.locator('#githubClose').click();await p.locator('#githubOpen').click();await p.locator('#githubRepoList').waitFor({state:'visible'});await p.locator('#githubRepoList').selectOption('example/demo');await p.locator('#githubImport').click();
 await p.getByText(/Import not completed/).waitFor();assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')).length),initial);assert(await p.evaluate(()=>localStorage.getItem('qc_github_import_draft_v1')));
 badArchive=false;await p.locator('#githubImport').click();await p.getByText(/Imported 1 verified text files/).waitFor();
 let projects=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.equal(projects.length,initial+1);assert.deepEqual(Object.keys(projects[0].files),['index.html']);assert.equal(projects[0].files['index.html'],baseText);assert(!await p.evaluate(()=>localStorage.getItem('qc_github_import_draft_v1')));if(width===390){assert(vendorRequests>=2);assert(await p.evaluate(()=>window.JSZip===window.__zipAMD));}
 const dialog=await p.locator('#githubDialog').boundingBox();assert(dialog.x>=0&&dialog.x+dialog.width<=width+1);
 await p.locator('#githubClose').click();if(await p.locator('#side').evaluate(el=>el.classList.contains('open')))await p.locator('#closeFiles').click();else await p.locator('[data-tab=code]').click();await p.locator('#code').fill(editText);await p.waitForTimeout(500);
 await openFiles();await p.locator('#githubOpen').click();await p.locator('#githubReview').click();await p.getByText(/Review 1 file change/).waitFor();await p.locator('#githubCommit').click();await p.getByText(/GitHub sync remains pending/).waitFor();
 projects=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.equal(projects[0].files['index.html'],editText);assert(projects[0].github.pending?.operationId);const pendingId=projects[0].github.pending.operationId;
 failCommit=false;await p.reload();await p.locator('#githubDialog').waitFor({state:'visible'});await p.locator('#githubResume').click();await p.getByText(/Verified GitHub commit/).waitFor();
 projects=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.equal(projects[0].files['index.html'],editText);assert.equal(projects[0].github.pending,null);assert.equal(operations[0].operationId,operations[1].operationId);assert.equal(operations[1].operationId,pendingId);
 await p.locator('#githubAuto').check();await p.locator('#githubClose').click();if(await p.locator('#side').evaluate(el=>el.classList.contains('open')))await p.locator('#closeFiles').click();await p.locator('[data-tab=ai]').click();await p.locator('#prompt').fill('Update this heading');await p.locator('#ask').click();
 await p.locator('.agent-activity-current').getByText(/Applied and committed 1 file change/).waitFor({timeout:15000});assert(await p.getByText(/GitHub commit verified/).count());projects=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.equal(projects[0].files['index.html'],agentText);assert.equal(projects[0].github.pending,null);assert.equal(operations.length,3);
 pauseAgent=true;await p.locator('#prompt').fill('Resume this interrupted build');await p.locator('#ask').click();await p.waitForFunction(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].pendingBuild?.task==='Resume this interrupted build');await p.reload();await p.locator('#prompt').waitFor({state:'visible'});assert.equal(await p.locator('#prompt').inputValue(),'Resume this interrupted build');projects=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));assert.equal(projects[0].files['index.html'],agentText);assert.equal(operations.length,3);assert.equal(errors.length,0,errors.join('\n'));await p.close();
 }console.log('GitHub Studio UI PASS: automatic account list and repository selection, refresh/status failure/disconnect clearing, no model names, invalid archive preserves projects, exact text-only import, local-first save, interrupted sync recovery, no duplicate operation ID, auto-commit activity at 320/390/430px.');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

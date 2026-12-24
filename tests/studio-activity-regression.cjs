// Optional browser regression: npm install --no-save playwright; npx playwright install chromium; node tests/studio-activity-regression.cjs
const {chromium}=require('playwright'),fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8');
const original='<h1>Original</h1>\n<p>Anchor</p>\n<p>Delete me</p>\n<button id="theme">Persist</button><output id="state"></output>';
const updated='<h1>Changed</h1>\n<p>Added content</p>\n<p>Anchor</p>\n<button id="theme">Persist</button><output id="state"></output>';
const storageScript='document.querySelector("#state").textContent=localStorage.getItem("theme")||"light";document.querySelector("#theme").onclick=()=>{localStorage.setItem("theme","dark");document.querySelector("#state").textContent="dark";};';
const longPrefix=Array.from({length:120},(_,i)=>'Unchanged line '+i+' '+('abc'.repeat(20))).join('\n')+'\n';
const starter={'index.html':original,'script.js':storageScript,'obsolete.txt':'Old file','long.txt':longPrefix+'Old late line\nKeep final line','.env':'secret_not_sent'};
const patch={summary:'Implementation complete',operations:[{type:'write',path:'index.html',content:updated},{type:'write',path:'script.js',content:storageScript+'console.log(2)'},{type:'write',path:'new.txt',content:'Extra file'},{type:'delete',path:'obsolete.txt'},{type:'write',path:'long.txt',content:longPrefix+'Changed late line\nExtra late line\nKeep final line'}]};
const event=(res,data)=>res.write('data: '+JSON.stringify(data)+'\n\n');
(async()=>{
 let requestCount=0,active=new Map();
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/vendor/studio-intent.js'){res.writeHead(200,{'Content-Type':'application/javascript'});res.end(fs.readFileSync(path.join(__dirname,'../vendor/studio-intent.js'),'utf8'));return;}
  if(req.url==='/studio.html'){res.writeHead(200,{'Content-Type':'text/html'});res.end(html);return;}
  if(req.url==='/api/chat'&&req.method==='POST'){
   const buffers=[];for await (const chunk of req)buffers.push(chunk);const request=JSON.parse(Buffer.concat(buffers));assert(!JSON.stringify(request).includes('secret_not_sent'));
   const id=++requestCount;res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.flushHeaders();
   event(res,{type:'status',stage:'accepted',status:'Project request accepted',detail:'Verified'});event(res,{type:'status',stage:'generation_request',status:'Generating implementation with Gemini',detail:'gemini-3.6-flash'});
   const timer=setTimeout(()=>{if(res.destroyed)return;if(request.studioTask.includes('failure')){event(res,{type:'error',message:'Synthetic provider failure'});res.end();return;}
    event(res,{type:'status',stage:'provider_fallback',status:'Continuing with Routeway',detail:'gemma-4-26b-a4b-it-chimerax:free'});event(res,{type:'status',stage:'proposal_received',status:'Structured proposal received',detail:'2 proposed operations'});
    event(res,{type:'status',stage:'syntax_check',status:'Checking JavaScript and JSON syntax'});
    event(res,{type:'status',stage:'patch_ready',status:'Proposal ready for workspace checks'});
    event(res,{type:'chunk',text:JSON.stringify(request.studioTask.includes('no-op')?{summary:'No edits',operations:[]}:request.studioTask.includes('delete entry')?{summary:'Remove HTML',operations:[{type:'write',path:'readme.md',content:'New docs'},{type:'delete',path:'index.html'}]}:patch)});event(res,{type:'done'});res.end();},1800);active.set(id,timer);res.on('close',()=>{clearTimeout(timer);active.delete(id)});return;
  }
  res.writeHead(404);res.end();
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH}:{}),args:process.env.STUDIO_CHROMIUM_PATH?['--no-sandbox']:[]});
 try{
 const p=await browser.newPage({viewport:{width:320,height:760},isMobile:true,hasTouch:true});p.setDefaultTimeout(6000);const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
 await p.addInitScript(files=>{if(window.top!==window)return;localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'One',files},{id:'two',name:'Two',files:{'index.html':'<h1>Unchanged</h1>'}}]));localStorage.setItem('qc_studio_active_v1','one')},starter);
 await p.goto(origin+'/studio.html');await p.locator('[data-tab=code]').click();await p.locator('#run').click();
 const frame=p.frameLocator('#frame');await frame.locator('#theme').click();assert.equal(await frame.locator('#state').textContent(),'dark');await p.waitForTimeout(120);await p.locator('[data-tab=ai]').click();
 p.on('dialog',d=>d.accept());
 const srcdoc=()=>p.locator('#frame').getAttribute('srcdoc');const oldDoc=await srcdoc();
 const files=async id=>p.evaluate(id=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')).find(x=>x.id===id).files,id);
 const ask=async task=>{await p.locator('#prompt').fill(task);await p.locator('#ask').click();const card=p.locator('.agent-activity').last();await card.locator('[data-stage=generation_request]').waitFor();return card;};
 const c=await ask('Update project');assert.equal(await c.getAttribute('data-state'),'running');assert.equal(await c.locator('.agent-activity-current').innerText(),'Generating implementation');assert(!/Gemini|gemini-3/.test(await c.innerText()));assert.equal(await c.locator('.agent-activity-current').getAttribute('aria-live'),'polite');assert.deepEqual(await files('one'),starter);assert.equal(await c.locator('[data-stage=workspace_staged]').count(),0);
 assert.equal(await c.locator('[data-stage=context_ready] li').count(),4);assert(!(await c.innerText()).includes('secret_not_sent'));
 const bounds=await c.boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=321);assert.equal(await c.locator('.agent-activity-stop').isVisible(),true);
 await p.waitForFunction(()=>document.querySelector('.agent-activity').dataset.state==='success');assert.equal((await files('one'))['index.html'],updated);assert.equal(await c.locator('.agent-activity-current').innerText(),'Applied 5 file change(s).');assert.equal(await c.locator('[data-stage=workspace_staged] li').count(),5);assert.equal(await c.locator('[data-stage=applying]').count(),1);await c.locator('.agent-activity-log > summary').click();assert(!/Routeway|gemma-4|Gemini|gemini-3/.test(await c.innerText()));assert.match(await c.locator('[data-stage=provider_fallback]').innerText(),/Continuing with backup model/);assert.equal(await c.locator('.agent-activity-stop').isVisible(),false);
 assert.equal(await c.locator('[data-stage=preview_refreshed]').count(),1);assert.notEqual(await srcdoc(),oldDoc);
 assert.equal(await p.locator('[data-tab=ai]').getAttribute('aria-pressed'),'true');
 const details=p.locator('.agent-file-diff').filter({hasText:'index.html'});await details.locator('summary').click();await details.locator('pre').last().waitFor();
 const after=details.locator('pre').last(),before=details.locator('pre').first();
 assert.match(await after.locator('[data-change=modified]').innerText(),/Changed/);assert.match(await after.locator('[data-change=added]').innerText(),/Added content/);assert.match(await before.locator('[data-change=removed]').last().innerText(),/Delete me/);
 assert.equal(await after.locator('[data-change=modified]').evaluate(el=>getComputedStyle(el).color),'rgb(183, 219, 255)');
 assert.equal(await after.locator('[data-change=added]').evaluate(el=>getComputedStyle(el).color),'rgb(179, 245, 204)');
 const created=p.locator('.agent-file-diff').filter({hasText:'new.txt'});await created.locator('summary').click();assert.match(await created.locator('pre').last().locator('[data-change=added]').innerText(),/Extra file/);
 const deleted=p.locator('.agent-file-diff').filter({hasText:'obsolete.txt'});await deleted.locator('summary').click();assert.match(await deleted.locator('pre').first().locator('[data-change=removed]').innerText(),/Old file/);assert.equal(await deleted.locator('pre').last().innerText(),'(File absent)');
 const long=p.locator('.agent-file-diff').filter({hasText:'long.txt'});await long.locator('summary').click();
 assert.match(await long.locator('pre').last().locator('[data-change=modified]').innerText(),/Changed late line/);assert.match(await long.locator('pre').last().locator('[data-change=added]').innerText(),/Extra late line/);assert.match(await long.locator('pre').last().innerText(),/Lines 1–118 omitted/);
 const refreshed=await srcdoc();await p.locator('[data-tab=preview]').click();await frame.locator('h1').waitFor();assert.equal(await frame.locator('h1').textContent(),'Changed');assert.equal(await frame.locator('#state').textContent(),'dark');
 await p.locator('[data-tab=ai]').click();assert.equal(await srcdoc(),refreshed);
 const previous=await files('one');const failed=await ask('Fix project failure');await p.waitForFunction(()=>Array.from(document.querySelectorAll('.agent-activity')).at(-1).dataset.state==='failed');assert.match(await failed.locator('.agent-activity-current').innerText(),/Synthetic provider failure/);assert.deepEqual(await files('one'),previous);assert.equal(await failed.locator('[data-stage=applying]').count(),0);assert.equal(await srcdoc(),refreshed);
 const stopped=await ask('Update project to test stop');await stopped.getByRole('button',{name:'Stop agent request'}).click();await p.waitForFunction(()=>Array.from(document.querySelectorAll('.agent-activity')).at(-1).dataset.state==='stopped');assert.deepEqual(await files('one'),previous);assert.equal(await stopped.locator('[data-stage=applying]').count(),0);assert.equal(await srcdoc(),refreshed);
 const noOp=await ask('Update project no-op');await p.waitForFunction(()=>Array.from(document.querySelectorAll('.agent-activity')).at(-1).dataset.state==='success');assert.equal(await noOp.locator('[data-stage=preview_refreshed]').count(),0);assert.equal(await srcdoc(),refreshed);
 await ask('Update project before switch');await p.locator('#projectSelect').selectOption('two');await p.waitForTimeout(2100);assert.deepEqual(await files('one'),previous);assert.equal((await files('two'))['index.html'],'<h1>Unchanged</h1>');assert.equal(await p.locator('.agent-activity').count(),0);assert.equal(await srcdoc(),null);
 await p.locator('[data-tab=preview]').click();assert.equal(await frame.locator('h1').textContent(),'Unchanged');await p.locator('[data-tab=ai]').click();const removed=await ask('delete entry file');await p.waitForFunction(()=>document.querySelector('.agent-activity').dataset.state==='success');assert.equal(await srcdoc(),null);assert.match(await removed.locator('[data-stage=preview_refreshed]').textContent(),/Browser preview unavailable/);assert.deepEqual(await files('two'),{'readme.md':'New docs'});
 await p.locator('.agent-result button').click();assert.equal((await files('two'))['index.html'],'<h1>Unchanged</h1>');await p.locator('[data-tab=preview]').click();assert.equal(await frame.locator('h1').textContent(),'Unchanged');assert.deepEqual(errors,[]);
 console.log('PASS: real streamed activity before patch, mobile fit, context filenames, actual staged files/apply, blue changes and green insertions, red removals, automatic preview with state preserved, failure/stop/no-op no refresh, project switch isolation, no entry point clears preview, Undo restores preview.');
 }finally{await browser.close();for(const t of active.values())clearTimeout(t);await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exit(1)});

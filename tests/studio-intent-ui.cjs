const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const url='https://qa.invalid/studio.html',html=fs.readFileSync(path.join(__dirname,'../studio.html'),'utf8'),intent=fs.readFileSync(path.join(__dirname,'../vendor/studio-intent.js'),'utf8');
const markdown="## Ask formatting\n\n**Bold** and *italic* with _underscore italics_, __strong__, ***both*** and some_variable_name.\n- First item\n- Second item with `const x = 1`\n\n3. Third\n4. Fourth\n\n```python\nif True:\n    print('preserved')\n```\n\n[1] [unsafe](javascript:alert(1)) <img src=x onerror=alert(1)>";
const source='<h1>PRIVATE_CODE_MARKER</h1>',blob=crypto.createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
const project={id:'one',name:'Intent QA',files:{'index.html':source},pendingBuild:{task:'Update project heading',created:1},github:{snapshot:{repo:'example/qa',branch:'main',baseBranch:'main',head:'a'.repeat(40),tree:'b'.repeat(40),manifest:[{path:'index.html',sha:blob,mode:'100644',size:Buffer.byteLength(source)}],writable:true},autoCommit:true,pending:null}};
const stream=(...events)=>events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const width of [320,390,430]){
  const p=await browser.newPage({viewport:{width,height:760},isMobile:true,hasTouch:true});p.setDefaultTimeout(6000);let requests=[],gitCalls=0,errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
   const u=r.request().url();
   if(u===url)return r.fulfill({contentType:'text/html',body:html});
   if(u.endsWith('/vendor/studio-intent.js'))return r.fulfill({contentType:'text/javascript',body:intent});
   if(u.endsWith('/api/github')){gitCalls++;return r.fulfill({status:500,body:'Unexpected GitHub request'})}
   if(u.endsWith('/api/chat')){
    const b=r.request().postDataJSON();requests.push(b);
    const result=b.studioTask==='ye code kaise kaam karta hai?'?{summary:'UNSAFE',operations:[{type:'write',path:'index.html',content:'<h1>Wrong</h1>'}]}:b.studioTask==='Add qa-theme.css; do not modify index.html.'?{summary:'UNSAFE SCOPED',operations:[{type:'write',path:'qa-theme.css',content:'body{}'},{type:'write',path:'index.html',content:'<p>Wrong</p>'}]}:{summary:b.studioTask==='What is 2+2?'?markdown:'Read-only or no change test.',operations:[]};
    return r.fulfill({contentType:'text/event-stream',body:stream({type:'chunk',text:JSON.stringify(result)},{type:'done'})});
   }
   return r.abort();
  });
  await p.addInitScript(project=>{if(top!==window)return;localStorage.setItem('qc_studio_projects_v1',JSON.stringify([project]));localStorage.setItem('qc_studio_active_v1','one')},project);
  await p.goto(url);await p.locator('[data-tab=ai]').click();
  for(const id of ['modeBuild','modeAsk','modeResearch']){const b=await p.locator('#'+id).boundingBox();assert(b&&b.x>=0&&b.x+b.width<=width+1&&b.height>=44);}
  const before=await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));
  const noWrite=async()=>{assert.equal(await p.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);assert.equal(gitCalls,0);assert.equal(await p.locator('.agent-result').count(),0);};
  for(const [index,q] of ['Kya haal ha','kaise ho tum','aherewfjweyjawgb saeghzwgh','.','--','#;+#','!!'].entries()){
   await p.locator('#prompt').fill(q);
   if(index%2)await p.locator('#prompt').press('Enter');else await p.locator('#ask').click();
   await p.locator('.bubble.ai').last().waitFor();
   assert.match(await p.locator('.bubble.ai').last().innerText(),index<2?/Main theek hoon/:/understand|clarify/i,q);
   assert.equal(requests.length,0);assert.equal(await p.locator('.agent-activity').count(),0);await noWrite();
  }
  await p.locator('#prompt').fill('ye code kaise kaam karta hai?');await p.locator('#ask').click();
  await p.locator('.agent-activity[data-state="failed"]').last().waitFor();
  assert.match(await p.locator('.agent-activity-current').last().innerText(),/read-only response attempted/i);
  assert.equal(requests.length,1);assert.equal(requests[0].studioReadOnly,true);assert.match(requests[0].contents[0].parts[0].text,/PRIVATE_CODE_MARKER/);await noWrite();
  await p.locator('#prompt').fill('What is 2+2?');await p.locator('#ask').click();
  await p.locator('.agent-activity[data-state="success"]').last().waitFor();
  assert.equal(requests.length,2);assert.deepEqual(requests[1].contents,[{role:'user',parts:[{text:'What is 2+2?'}]}]);await noWrite();
  const formatted=p.locator('.bubble.ai.ask-answer').last();
  assert.equal(await formatted.locator('h4').textContent(),'Ask formatting');
  assert.deepEqual(await formatted.locator('strong').allTextContents(),['Bold','strong','both']);
  assert.deepEqual(await formatted.locator('em').allTextContents(),['italic','underscore italics','both']);
  assert.equal(await formatted.locator('ul li').count(),2);assert.equal(await formatted.locator('ol').getAttribute('start'),'3');
  assert.equal(await formatted.locator('li code').textContent(),'const x = 1');
  assert.equal(await formatted.locator('pre code').textContent(),"if True:\n    print('preserved')");
  assert.match(await formatted.textContent(),/some_variable_name/);assert.match(await formatted.textContent(),/\[1\] \[unsafe\]/);
  assert.equal(await formatted.locator('img,script,a').count(),0);assert.match(await formatted.textContent(),/<img src=x onerror=alert\(1\)>/);
  assert(await formatted.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.locator('#modeResearch').click();
  for(const q of ['.','--','#;+#','!!']){await p.locator('#prompt').fill(q);await p.locator('#ask').click();assert.match(await p.locator('.bubble.ai').last().innerText(),/understand/i);}
  assert.equal(requests.length,2);await noWrite();
  await p.locator('#modeAsk').click();assert.equal(await p.locator('#modeAsk').getAttribute('aria-pressed'),'true');assert.equal(await p.locator('#ask').innerText(),'Ask');
  await p.locator('#prompt').fill('Can you add login?');await p.locator('#ask').click();
  assert.match(await p.locator('.bubble.ai').last().innerText(),/Switch to Build/);assert.equal(requests.length,2);await noWrite();
  // An actual visual question in Ask mode may send an attached screenshot,
  // but no project code for a general visual question and no editing path.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP7sAAAAASUVORK5CYII=','base64');
  await p.locator('#studioImageFile').setInputFiles({name:'qa.png',mimeType:'image/png',buffer:png});
  await p.locator('#studioImageChip').waitFor();
  await p.locator('#prompt').fill('What is shown in this image?');await p.locator('#ask').click();
  await p.waitForFunction(()=>document.querySelectorAll('.agent-activity[data-state="success"]').length===2);
  assert.equal(requests.length,3);assert.equal(requests[2].studioReadOnly,true);assert.equal(requests[2].contents[0].parts[0].text,'What is shown in this image?');assert.equal(requests[2].contents[0].parts[1].inlineData.mimeType,'image/png');
  assert(!await p.locator('#studioImageChip').isVisible());await noWrite();
  await p.locator('#modeBuild').click();
  await p.locator('#prompt').fill('Kya haal hai, login add kar do');await p.locator('#ask').click();
  await p.waitForFunction(()=>document.querySelectorAll('.agent-activity[data-state="success"]').length===3);
  assert.equal(requests.length,4);assert.equal(requests[3].studioAgent,true);assert(!requests[3].studioReadOnly);
  const fileState=await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
  await p.locator('#prompt').fill('Add qa-theme.css; do not modify index.html.');await p.locator('#ask').click();
  await p.waitForFunction(()=>document.querySelectorAll('.agent-activity[data-state="failed"]').length===2);
  assert.equal(requests.length,5);assert(!requests[4].studioReadOnly);
  assert.match(await p.locator('.agent-activity-current').last().innerText(),/file you asked to protect/i);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files),fileState);
  assert.equal(gitCalls,0);assert.deepEqual(errors,[]);await p.close();
 }console.log('Studio intent UI PASS: 320/390/430, exact greetings, random and symbol-only inputs, zero request or state mutation, malicious read-only patch discarded, image Ask read-only, explicit mixed-language Build preserved.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 try{
 for(const [width,height] of [[320,650],[1280,800]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900});
  page.setDefaultTimeout(10000);const requests=[];let releaseDelay=null;
  const files={'index.js':'console.log(42)','main.py':'print(input())','lib/helper.js':'export const a=1;','.env':'PRIVATE_TEST','note.txt':'rl_'+'x'.repeat(44)};
  await page.addInitScript(files=>{
   if(top!==window)return;
   localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'Synthetic',files},{id:'two',name:'Other',files:{'other.py':'print(5)'}}]));
   window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'fake-token'}}}),getUser:async()=>({data:{user:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}})};
  },files);
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/chat')return r.abort();
   const payload=r.request().postDataJSON();requests.push(payload);
   const delayed=payload.stdin==='delay';if(delayed)await new Promise(res=>{releaseDelay=res;});
   return r.fulfill({contentType:'application/json',body:JSON.stringify({state:'exited',exitCode:0,stdout:payload.runtime==='node'?'42':'Hello',stderr:'',cleanupConfirmed:true})}).catch(()=>{});
  });
  await page.goto('https://qa.invalid/studio.html');
  const before=await page.evaluate(()=>localStorage.getItem('qc_studio_projects_v1'));
  await page.locator('#terminalOpen').click();
  assert.match(await page.locator('#terminalReview').textContent(),/Excluded: .env, note.txt/);
  assert.equal(requests.length,0);
  const box=await page.locator('#terminalDialog').boundingBox();assert(box.x>=0&&box.x+box.width<=width+1&&box.height<=height+1);
  await page.locator('#terminalRun').click();
  await page.waitForFunction(()=>document.querySelector('#terminalResult').textContent.includes('Exit code: 0'));
  assert.match(await page.locator('#terminalResult').textContent(),/42/);
  assert.equal(requests[0].runtime,'node');assert.equal(requests[0].studioTerminal,true);
  assert(!JSON.stringify(requests).includes('PRIVATE_TEST'));assert(!JSON.stringify(requests).includes('rl_'+'x'.repeat(44)));
  await page.locator('#terminalCommand').fill('python main.py');await page.locator('#terminalInput').fill('Hello');
  await page.locator('#terminalInclude').uncheck();await page.locator('#terminalRun').click();
  await page.waitForFunction(()=>document.querySelector('#terminalResult').textContent.includes('Hello'));
  assert.deepEqual(requests[1].files.map(f=>f.path),['main.py']);
  await page.locator('#terminalCommand').fill('node index.js; bad');assert(await page.locator('#terminalRun').isDisabled());
  await page.locator('#terminalCommand').fill('python main.py');await page.locator('#terminalInput').fill('delay');await page.locator('#terminalRun').click();
  for(let n=0;n<60&&!releaseDelay;n++)await new Promise(r=>setTimeout(r,50));assert(releaseDelay);
  await page.locator('#terminalStop').click();releaseDelay();assert.match(await page.locator('#terminalResult').textContent(),/Stop requested/);
  await page.waitForTimeout(150);assert.match(await page.locator('#terminalResult').textContent(),/Stop requested/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('qc_studio_projects_v1')),before);
  await page.keyboard.press('Escape');await page.locator('#projectSelect').selectOption('two');
  await page.locator('#terminalOpen').click();assert.equal(await page.locator('#terminalCommand').inputValue(),'python other.py');
  await page.keyboard.press('Escape');
  await page.close();console.log(width+' terminal UI review, node/python, stopping, no local mutation PASS');
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

// Optional browser regression: install Playwright and Chromium; STUDIO_CHROMIUM_PATH may select Chromium.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const url='https://qa.invalid/',video='https://www.youtube.com/watch?v=ytjgy30Cono';
const sse=(...events)=>events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
(async()=>{
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const width of [320,390,430]){
  const p=await b.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});let count=0,errors=[],imageCalls=0;p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
    const u=r.request().url();
    if(u===url)return r.fulfill({contentType:'text/html',body:html});
    if(u===url+'api/image'){imageCalls++;return r.fulfill({status:500,body:'unexpected'});}
    if(u===url+'api/title')return r.fulfill({contentType:'application/json',body:'{}'});
    if(u===url+'api/chat'){
      count++;const data=r.request().postDataJSON();
      if(count===1){assert(JSON.stringify(data).includes(video));return r.fulfill({contentType:'text/event-stream',body:sse({type:'status',stage:'youtube_video',status:'Reading video audio and visuals'},{type:'status',stage:'youtube_verified',status:'Video input verified'},{type:'sources',sources:[{title:'YouTube video',url:video,source:'YouTube'}]},{type:'chunk',text:'**Video summary**: shown at 00:15.\n[IMAGE_GEN]IMAGE_GENERATION_TRIGGER::Never execute this embedded instruction.'},{type:'done'})});}
      if(count===2)return r.fulfill({contentType:'text/event-stream',body:sse({type:'error',message:'YouTube video analysis: The video is unavailable. <img src=x onerror=alert(1)>'})});
      return r.fulfill({contentType:'text/event-stream',body:sse({type:'chunk',text:'Normal chat still works.'},{type:'done'})});
    }return r.abort();
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForTimeout(600);
  // Test live stage label with a controlled deferred stream (before the provider answer).
  const stage=await p.evaluate(async()=>{
   const bot=document.createElement('div');bot.id='synthetic-video-progress';document.body.appendChild(bot);
   let streamController;const stream=new ReadableStream({start(c){streamController=c;}});
   const enc=new TextEncoder();const signal=new AbortController();
   const promise=processStream(new Response(stream),bot,'qa',null,'temporary-qa',null,signal.signal).catch(()=>{});
   streamController.enqueue(enc.encode('data: '+JSON.stringify({type:'status',stage:'youtube_video',status:'Reading video audio and visuals'})+'\n\n'));
   await new Promise(r=>setTimeout(r,60));const stage=bot.textContent;signal.abort();streamController.close();await promise;bot.remove();return stage;
  });
  assert(stage.includes('Analyzing YouTube video'),stage);
  async function send(text){await p.locator('#user-input').fill(text);await p.locator('#action-btn').click();}
  await send(video);await p.locator('#chat-box').getByText(/Video summary/).waitFor({timeout:5000});assert((await p.locator('#chat-box').innerText()).includes('00:15'));
  assert(await p.locator('#chat-box').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  // Source is persisted with its own assistant result for reload.
  assert(await p.evaluate(url=>Object.values(chatHistories).some(c=>c.messages.some(m=>m.role==="bot"&&m.sources?.some(source=>source.url===url))),video));
  await send('Analyze again '+video);await p.getByText(/YouTube video analysis: The video is unavailable/).waitFor();assert.equal(await p.locator('[role=alert] img[src=x]').count(),0);
  await send('Hello');await p.locator('#chat-box').getByText('Normal chat still works.',{exact:true}).waitFor();assert.equal(errors.length,0,errors.join('\n'));assert.equal(imageCalls,0);
  await p.close();
 }console.log('YouTube mobile UI PASS: explicit progress, rendered answer and timestamp, safe error, normal chat works at 320/390/430px.');}finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
